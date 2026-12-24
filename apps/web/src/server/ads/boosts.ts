import { resolveAds } from "@et/core";
import { adBoost, and, desc, eq, getDb, gte, inArray, lte, sql } from "@et/db";
import { escapeHtml, truncateForTelegram } from "@et/telegram";
import { sliceLabel } from "#/lib/ad-labels";
import type { BoostAudience } from "#/lib/boost";
import { loadAdAccount } from "#/server/ads/accounts";
import type { StoredAdvice } from "#/server/ads/advice";
import { loadBrandKit } from "#/server/brand-kit-store";
import { loadMetaChannel } from "#/server/social/channels";
import {
	createMetaBoost,
	MetaError,
	readMetaBoost,
	setMetaCampaignStatus,
} from "#/server/social/meta";
import { appOrigin } from "#/server/social/secrets";
import { getTelegram } from "#/server/telegram/client";
import { ownerChats } from "#/server/telegram/recipients";

/**
 * Boosting published posts with the workspace's own ad account.
 *
 * Money rules, all enforced here rather than in the page:
 * - only an owner launches; anyone who can edit may propose;
 * - every boost has an end date, so the most it can cost is known up front;
 * - launched boosts in a calendar month never add up past the owner's cap;
 * - a boost is created paused on Meta and switched on only once every part
 *   of it exists, so a half-made boost never spends.
 */

/** Statuses that have spent, or may still spend, this month's cap. */
const COUNTED = ["launching", "active", "paused", "finished"] as const;

function monthStart(now = new Date()): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** The most this month's launched boosts can cost, together. */
export async function boostCommittedThisMonth(orgId: string): Promise<number> {
	const [row] = await getDb()
		.select({ total: sql<number>`coalesce(sum(${adBoost.maxSpend}), 0)` })
		.from(adBoost)
		.where(
			and(
				eq(adBoost.orgId, orgId),
				inArray(adBoost.status, [...COUNTED]),
				gte(adBoost.launchedAt, monthStart()),
			),
		);
	return Number(row?.total ?? 0);
}

/**
 * A starting audience for a boost, from the latest "where to spend next"
 * plan: its next audience and placements. Falls back to adults in the
 * account's top country, with Meta free to widen it.
 */
export function suggestAudience(input: {
	advice: StoredAdvice | null;
	topCountries: string[];
	postTarget: "facebook" | "instagram";
	instagramLinked: boolean;
}): BoostAudience & { from: "plan" | "default" } {
	const fallbackPlatforms: BoostAudience["platforms"] =
		input.postTarget === "instagram"
			? ["instagram"]
			: input.instagramLinked
				? ["facebook", "instagram"]
				: ["facebook"];
	const base: BoostAudience & { from: "plan" | "default" } = {
		countries: input.topCountries.slice(0, 3),
		regions: [],
		ageMin: 18,
		ageMax: 65,
		genders: "all",
		platforms: fallbackPlatforms,
		advantage: true,
		from: "default",
	};
	const advice = input.advice;
	if (!advice) return base;

	const picked = advice.nextAudience.segmentIds
		.map((id) => advice.segments[id])
		.filter((s) => s?.key);
	const audiences = picked.filter((s) => s?.kind === "audience");
	const countries = picked
		.filter((s) => s?.kind === "country")
		.map((s) => (s?.key ?? "").toUpperCase())
		.filter((code) => /^[A-Z]{2}$/.test(code));

	const ages = audiences
		.map((s) => (s?.key ?? "").split("|")[0] ?? "")
		.map((range) => range.match(/^(\d+)-(\d+)$|^(\d+)\+$/))
		.filter((m): m is RegExpMatchArray => Boolean(m))
		.map((m) => ({
			min: Number(m[1] ?? m[3]),
			max: m[2] ? Number(m[2]) : 65,
		}));
	const genders = new Set(
		audiences.map((s) => (s?.key ?? "").split("|")[1] ?? "unknown"),
	);

	const used = advice.placements.use
		.map((id) => advice.segments[id]?.key?.split("|")[0])
		.filter(
			(p): p is "facebook" | "instagram" =>
				p === "facebook" || p === "instagram",
		);
	// A Facebook post can run on Instagram only with a linked account; an
	// Instagram post stays on Instagram.
	const platforms = [...new Set(used)].filter((p) =>
		input.postTarget === "instagram"
			? p === "instagram"
			: p === "facebook" || input.instagramLinked,
	);

	const regions = picked
		.filter((s) => s?.kind === "region")
		.map((s) => s?.key ?? "")
		.filter((key) => key && key !== "unknown")
		.slice(0, 3);

	return {
		countries: countries.length > 0 ? countries : base.countries,
		regions,
		ageMin:
			ages.length > 0 ? Math.max(18, Math.min(...ages.map((a) => a.min))) : 18,
		ageMax:
			ages.length > 0 ? Math.min(65, Math.max(...ages.map((a) => a.max))) : 65,
		genders:
			genders.size === 1 && genders.has("female")
				? "female"
				: genders.size === 1 && genders.has("male")
					? "male"
					: "all",
		platforms: platforms.length > 0 ? platforms : fallbackPlatforms,
		advantage: true,
		from: picked.length > 0 ? "plan" : "default",
	};
}

export type LaunchOutcome = { ok: true } | { ok: false; error: string };

/** Creates the boost on Meta and switches it on. Owners only (checked by caller). */
export async function launchBoost(
	orgId: string,
	boostId: string,
	memberId: string,
): Promise<LaunchOutcome> {
	const db = getDb();
	const [boost] = await db
		.select()
		.from(adBoost)
		.where(and(eq(adBoost.id, boostId), eq(adBoost.orgId, orgId)))
		.limit(1);
	if (!boost) return { ok: false, error: "That boost doesn't exist." };
	if (boost.status !== "proposed" && boost.status !== "failed") {
		return { ok: false, error: "That boost was already launched." };
	}

	const [account, channel, kit, committed] = await Promise.all([
		loadAdAccount(orgId),
		loadMetaChannel(orgId),
		loadBrandKit(orgId),
		boostCommittedThisMonth(orgId),
	]);
	if (!account) return { ok: false, error: "Connect an ad account first." };
	if (account.accountId !== boost.accountId) {
		return {
			ok: false,
			error:
				"The ad account changed since this was prepared. Prepare it again.",
		};
	}
	if (!channel) return { ok: false, error: "Facebook isn't connected." };
	const { boostCap } = resolveAds(kit.posting.ads);
	if (!boostCap) {
		return { ok: false, error: "Set a monthly boost limit first." };
	}
	if (committed + boost.maxSpend > boostCap) {
		const left = Math.max(0, boostCap - committed);
		return {
			ok: false,
			error: `That would go over this month's boost limit: ${left.toLocaleString("en")} ${boost.currency} is left. Lower the budget or the days, or raise the limit.`,
		};
	}
	const startsAt = new Date(Math.max(Date.now(), boost.startsAt.getTime()));
	if (boost.endsAt.getTime() <= startsAt.getTime() + 60 * 60 * 1000) {
		return { ok: false, error: "Its end date has passed. Prepare it again." };
	}

	await db
		.update(adBoost)
		.set({
			status: "launching",
			launchedBy: memberId,
			launchedAt: new Date(),
			error: null,
			updatedAt: new Date(),
		})
		.where(eq(adBoost.id, boost.id));

	try {
		const created = await createMetaBoost({
			accountId: account.accountId,
			userToken: account.userToken,
			name: `Post Brain boost · ${new Date().toISOString().slice(0, 10)}`,
			objective: boost.objective,
			postTarget: boost.postTarget as "facebook" | "instagram",
			postExternalId: boost.postExternalId,
			pageId: channel.pageId,
			instagramId: channel.instagram?.id ?? null,
			dailyBudget: boost.dailyBudget,
			currency: boost.currency,
			startsAt,
			endsAt: boost.endsAt,
			audience: boost.audience as BoostAudience,
			onCreated: async (ids) => {
				// Saved as each part appears, so a failure can be cleaned up.
				await db
					.update(adBoost)
					.set({ ...ids, updatedAt: new Date() })
					.where(eq(adBoost.id, boost.id));
			},
		});
		const { droppedInstagram, droppedRegions, ...ids } = created;
		// Not errors: the boost runs, just a little differently from planned.
		const notes = [
			droppedInstagram
				? "Meta doesn't allow this post on Instagram, so it runs on Facebook only."
				: "",
			droppedRegions.length > 0
				? `Meta couldn't find ${droppedRegions.join(", ")}, so it runs in the whole country there.`
				: "",
		].filter(Boolean);
		await db
			.update(adBoost)
			.set({
				...ids,
				status: "active",
				startsAt,
				platformStatus: "IN_PROCESS",
				error: notes.length > 0 ? notes.join(" ") : null,
				updatedAt: new Date(),
			})
			.where(eq(adBoost.id, boost.id));
		return { ok: true };
	} catch (error) {
		const message =
			error instanceof Error ? error.message : "Meta refused the boost.";
		console.error(`boost ${boost.id}: launch failed`, error);
		await db
			.update(adBoost)
			.set({
				status: "failed",
				error: message.slice(0, 500),
				updatedAt: new Date(),
			})
			.where(eq(adBoost.id, boost.id));
		return {
			ok: false,
			error:
				error instanceof MetaError && error.tokenInvalid
					? "Facebook needs reconnecting, with permission to manage ads."
					: message,
		};
	}
}

/** Pauses or resumes a launched boost. */
export async function setBoostRunning(
	orgId: string,
	boostId: string,
	running: boolean,
): Promise<LaunchOutcome> {
	const db = getDb();
	const [boost] = await db
		.select()
		.from(adBoost)
		.where(and(eq(adBoost.id, boostId), eq(adBoost.orgId, orgId)))
		.limit(1);
	if (!boost?.campaignId)
		return { ok: false, error: "That boost isn't running." };
	if (running && boost.endsAt.getTime() < Date.now()) {
		return { ok: false, error: "It has already ended." };
	}
	if (running ? boost.status !== "paused" : boost.status !== "active") {
		return {
			ok: false,
			error: running ? "It isn't paused." : "It isn't running.",
		};
	}
	const account = await loadAdAccount(orgId);
	if (!account) return { ok: false, error: "Connect an ad account first." };
	try {
		await setMetaCampaignStatus({
			campaignId: boost.campaignId,
			userToken: account.userToken,
			status: running ? "ACTIVE" : "PAUSED",
		});
	} catch (error) {
		return {
			ok: false,
			error: error instanceof Error ? error.message : "Meta refused.",
		};
	}
	await db
		.update(adBoost)
		.set({ status: running ? "active" : "paused", updatedAt: new Date() })
		.where(eq(adBoost.id, boost.id));
	return { ok: true };
}

/**
 * Brings running boosts up to date: Meta's review and delivery status, and
 * "finished" once the end date passes. A few at a time.
 */
export async function refreshBoosts(orgId: string): Promise<void> {
	const db = getDb();
	await db
		.update(adBoost)
		.set({ status: "finished", updatedAt: new Date() })
		.where(
			and(
				eq(adBoost.orgId, orgId),
				inArray(adBoost.status, ["active", "paused"]),
				lte(adBoost.endsAt, new Date()),
			),
		);
	const running = await db
		.select({ id: adBoost.id, adId: adBoost.adId })
		.from(adBoost)
		.where(and(eq(adBoost.orgId, orgId), eq(adBoost.status, "active")))
		.orderBy(desc(adBoost.launchedAt))
		.limit(4);
	if (running.length === 0) return;
	const account = await loadAdAccount(orgId);
	if (!account) return;
	for (const boost of running) {
		if (!boost.adId) continue;
		const state = await readMetaBoost({
			adId: boost.adId,
			userToken: account.userToken,
		}).catch(() => null);
		if (!state) continue;
		await db
			.update(adBoost)
			.set({
				platformStatus: state.status,
				error: state.problem,
				updatedAt: new Date(),
			})
			.where(eq(adBoost.id, boost.id));
	}
}

/** Tells the owners an approver prepared a boost for them to launch. */
export async function notifyProposal(input: {
	orgId: string;
	by: string;
	postText: string;
	dailyBudget: number;
	days: number;
	maxSpend: number;
	currency: string;
	audience: BoostAudience;
}): Promise<void> {
	const chats = await ownerChats(input.orgId);
	if (chats.length === 0) return;
	const who =
		input.audience.genders === "all"
			? "Everyone"
			: input.audience.genders === "female"
				? "Women"
				: "Men";
	const text = truncateForTelegram(
		[
			"🚀 <b>A boost is waiting for you to launch</b>",
			`${escapeHtml(input.by)} prepared it:`,
			`“${escapeHtml(input.postText.slice(0, 200))}”`,
			"",
			`${input.dailyBudget.toLocaleString("en")} ${input.currency} a day for ${input.days} days, at most ${input.maxSpend.toLocaleString("en")} ${input.currency}.`,
			`${who} ${input.audience.ageMin}–${input.audience.ageMax} in ${[...(input.audience.regions ?? []), ...input.audience.countries.map((c) => sliceLabel("country", c))].join(", ")}.`,
			"",
			`Launch or discard it: ${appOrigin()}/ads/${input.orgId}`,
		].join("\n"),
	);
	const telegram = getTelegram();
	for (const chatId of chats) {
		await telegram.sendMessage({ chatId, text }).catch(() => {});
	}
}
