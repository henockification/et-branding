import { resolveAds } from "@et/core";
import {
	adAdvice,
	adBoost,
	adInsight,
	and,
	contentItem,
	desc,
	eq,
	getDb,
	inArray,
	orgMember,
	postPublication,
	sql,
} from "@et/db";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
	BOOST_MAX_DAYS,
	BOOST_MIN_DAYS,
	type BoostAudience,
	boostAudienceSchema,
	boostMaxSpend,
} from "#/lib/boost";
import { requireAccess } from "#/server/access";
import { loadAdAccount } from "#/server/ads/accounts";
import type { StoredAdvice } from "#/server/ads/advice";
import {
	boostCommittedThisMonth,
	launchBoost,
	notifyProposal,
	refreshBoosts,
	setBoostRunning,
	suggestAudience,
} from "#/server/ads/boosts";
import { smartAudience } from "#/server/ads/smart-audience";
import { loadBrandKit } from "#/server/brand-kit-store";
import { fail } from "#/server/errors";
import { requireModule } from "#/server/modules";
import { loadMetaChannel } from "#/server/social/channels";
import { metaBoostEnabled } from "#/server/social/meta";

/** Server functions for boosting posts from the Ads page. */

const orgSchema = z.object({ orgId: z.string().uuid() });

/** Everything the boost form needs: posts to pick, a suggested audience, the cap. */
export const fetchBoostForm = createServerFn({ method: "GET" })
	.validator(orgSchema)
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "ads", "edit");
		const db = getDb();
		const [account, channel, kit, committed, posts, [latest], countries] =
			await Promise.all([
				loadAdAccount(data.orgId),
				loadMetaChannel(data.orgId),
				loadBrandKit(data.orgId),
				boostCommittedThisMonth(data.orgId),
				db
					.select({
						contentItemId: postPublication.contentItemId,
						target: postPublication.target,
						externalId: postPublication.externalId,
						permalink: postPublication.permalink,
						publishedAt: postPublication.publishedAt,
						body: contentItem.body,
					})
					.from(postPublication)
					.innerJoin(
						contentItem,
						eq(contentItem.id, postPublication.contentItemId),
					)
					.where(
						and(
							eq(postPublication.orgId, data.orgId),
							eq(postPublication.status, "published"),
							inArray(postPublication.target, ["facebook", "instagram"]),
						),
					)
					.orderBy(desc(postPublication.publishedAt))
					.limit(30),
				db
					.select({ advice: adAdvice.advice })
					.from(adAdvice)
					.where(eq(adAdvice.orgId, data.orgId))
					.orderBy(desc(adAdvice.createdAt))
					.limit(1),
				db
					.select({ key: adInsight.key })
					.from(adInsight)
					.where(
						and(
							eq(adInsight.orgId, data.orgId),
							eq(adInsight.breakdown, "country"),
						),
					)
					.groupBy(adInsight.key)
					.orderBy(desc(sql`sum(${adInsight.spend})`))
					.limit(5),
			]);
		const settings = resolveAds(kit.posting.ads);
		const topCountries = countries
			.map((c) => c.key.toUpperCase())
			.filter((code) => /^[A-Z]{2}$/.test(code));
		const advice = (latest?.advice as StoredAdvice | undefined) ?? null;
		const suggest = (postTarget: "facebook" | "instagram") =>
			suggestAudience({
				advice,
				topCountries,
				postTarget,
				instagramLinked: Boolean(channel?.instagram),
			});

		return {
			enabled: metaBoostEnabled(),
			canLaunch: access.role === "owner",
			account: account
				? { name: account.name, currency: account.metadata.currency }
				: null,
			instagramLinked: Boolean(channel?.instagram),
			cap: settings.boostCap,
			committed,
			posts: posts
				.filter((post) => post.externalId)
				.map((post) => ({
					contentItemId: post.contentItemId,
					target: post.target as "facebook" | "instagram",
					permalink: post.permalink,
					publishedAt: post.publishedAt?.toISOString() ?? null,
					text: post.body.replace(/\s+/g, " ").slice(0, 160),
				})),
			suggested: {
				facebook: suggest("facebook"),
				instagram: suggest("instagram"),
			},
		};
	});

/**
 * Smart audience: who this post should go to for this goal, why, and the
 * past costs the form re-checks edits against.
 */
export const suggestBoostAudience = createServerFn({ method: "GET" })
	.validator(
		orgSchema.extend({
			contentItemId: z.string().uuid(),
			postTarget: z.enum(["facebook", "instagram"]),
			objective: z.enum(["reach", "engagement"]),
		}),
	)
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "ads", "edit");
		const suggestion = await smartAudience(data);
		if (!suggestion) fail("That post or the ad account is missing.", 404);
		return suggestion;
	});

/**
 * Prepares a boost. An owner launches it straight away; anyone else leaves
 * it for an owner, who is told on Telegram.
 */
export const createBoost = createServerFn({ method: "POST" })
	.validator(
		orgSchema.extend({
			contentItemId: z.string().uuid(),
			postTarget: z.enum(["facebook", "instagram"]),
			objective: z.enum(["reach", "engagement"]),
			dailyBudget: z.number().positive().max(10_000_000),
			days: z.number().int().min(BOOST_MIN_DAYS).max(BOOST_MAX_DAYS),
			audience: boostAudienceSchema,
		}),
	)
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "ads", "edit");
		if (!metaBoostEnabled()) fail("Boosting isn't switched on yet.", 409);
		const db = getDb();
		const [account, [post], [member]] = await Promise.all([
			loadAdAccount(data.orgId),
			db
				.select({
					externalId: postPublication.externalId,
					body: contentItem.body,
				})
				.from(postPublication)
				.innerJoin(
					contentItem,
					eq(contentItem.id, postPublication.contentItemId),
				)
				.where(
					and(
						eq(postPublication.orgId, data.orgId),
						eq(postPublication.contentItemId, data.contentItemId),
						eq(postPublication.target, data.postTarget),
						eq(postPublication.status, "published"),
					),
				)
				.limit(1),
			db
				.select({ name: orgMember.displayName })
				.from(orgMember)
				.where(eq(orgMember.id, access.memberId))
				.limit(1),
		]);
		if (!account) fail("Connect an ad account first.", 409);
		if (!post?.externalId) fail("That post isn't published there.", 404);
		if (
			data.postTarget === "instagram" &&
			data.audience.platforms.includes("facebook")
		) {
			fail("An Instagram post can only be boosted on Instagram.", 400);
		}

		const startsAt = new Date();
		const endsAt = new Date(startsAt.getTime() + data.days * 86_400_000);
		const maxSpend = boostMaxSpend(data.dailyBudget, data.days);
		const [boost] = await db
			.insert(adBoost)
			.values({
				orgId: data.orgId,
				platform: "meta",
				accountId: account.accountId,
				contentItemId: data.contentItemId,
				postTarget: data.postTarget,
				postExternalId: post.externalId,
				objective: data.objective,
				dailyBudget: data.dailyBudget,
				currency: account.metadata.currency,
				startsAt,
				endsAt,
				maxSpend,
				audience: data.audience,
				status: "proposed",
				proposedBy: access.memberId,
			})
			.returning({ id: adBoost.id });
		if (!boost) fail("Couldn't save the boost.", 500);

		if (access.role !== "owner") {
			await notifyProposal({
				orgId: data.orgId,
				by: member?.name ?? "A teammate",
				postText: post.body,
				dailyBudget: data.dailyBudget,
				days: data.days,
				maxSpend,
				currency: account.metadata.currency,
				audience: data.audience,
			}).catch(() => {});
			return { id: boost.id, launched: false, error: null };
		}
		const outcome = await launchBoost(data.orgId, boost.id, access.memberId);
		return {
			id: boost.id,
			launched: outcome.ok,
			error: outcome.ok ? null : outcome.error,
		};
	});

const boostSchema = orgSchema.extend({ boostId: z.string().uuid() });

/** Launches a proposed (or failed) boost. Owners only. */
export const launchProposedBoost = createServerFn({ method: "POST" })
	.validator(boostSchema)
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "ads", "read");
		const access = await requireAccess(data.orgId, "manage");
		const outcome = await launchBoost(
			data.orgId,
			data.boostId,
			access.memberId,
		);
		if (!outcome.ok) fail(outcome.error, 409);
		return { launched: true };
	});

/** Drops a proposal. Owners only. */
export const discardBoost = createServerFn({ method: "POST" })
	.validator(boostSchema)
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "ads", "read");
		await requireAccess(data.orgId, "manage");
		await getDb()
			.update(adBoost)
			.set({ status: "discarded", updatedAt: new Date() })
			.where(
				and(
					eq(adBoost.id, data.boostId),
					eq(adBoost.orgId, data.orgId),
					inArray(adBoost.status, ["proposed", "failed"]),
				),
			);
		return { discarded: true };
	});

/** Pausing saves money, so anyone who can edit may; resuming is the owner's. */
export const pauseBoost = createServerFn({ method: "POST" })
	.validator(boostSchema.extend({ running: z.boolean() }))
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "ads", "edit");
		if (data.running) await requireAccess(data.orgId, "manage");
		const outcome = await setBoostRunning(
			data.orgId,
			data.boostId,
			data.running,
		);
		if (!outcome.ok) fail(outcome.error, 409);
		return { running: data.running };
	});

/** The workspace's boosts, newest first, with what each has spent so far. */
export const fetchBoosts = createServerFn({ method: "GET" })
	.validator(orgSchema)
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "ads", "read");
		await refreshBoosts(data.orgId).catch((error) => {
			console.error("boosts refresh failed", error);
		});
		const db = getDb();
		const boosts = await db
			.select({
				id: adBoost.id,
				status: adBoost.status,
				platformStatus: adBoost.platformStatus,
				postTarget: adBoost.postTarget,
				objective: adBoost.objective,
				dailyBudget: adBoost.dailyBudget,
				maxSpend: adBoost.maxSpend,
				currency: adBoost.currency,
				startsAt: adBoost.startsAt,
				endsAt: adBoost.endsAt,
				campaignId: adBoost.campaignId,
				error: adBoost.error,
				audience: adBoost.audience,
				body: contentItem.body,
			})
			.from(adBoost)
			.leftJoin(contentItem, eq(contentItem.id, adBoost.contentItemId))
			.where(
				and(
					eq(adBoost.orgId, data.orgId),
					sql`${adBoost.status} <> 'discarded'`,
				),
			)
			.orderBy(desc(adBoost.createdAt))
			.limit(20);
		const campaignIds = boosts
			.map((b) => b.campaignId)
			.filter((id): id is string => Boolean(id));
		const spent =
			campaignIds.length > 0
				? await db
						.select({
							campaignId: adInsight.campaignId,
							spend: sql<number>`sum(${adInsight.spend})`,
							impressions: sql<number>`sum(${adInsight.impressions})::float8`,
							clicks: sql<number>`sum(${adInsight.clicks})::float8`,
						})
						.from(adInsight)
						.where(
							and(
								eq(adInsight.orgId, data.orgId),
								eq(adInsight.breakdown, "total"),
								eq(adInsight.period, "day"),
								inArray(adInsight.campaignId, campaignIds),
							),
						)
						.groupBy(adInsight.campaignId)
				: [];
		return {
			canEdit: access.canEdit,
			canLaunch: access.role === "owner",
			boosts: boosts.map((b) => {
				const s = spent.find((row) => row.campaignId === b.campaignId);
				return {
					id: b.id,
					status: b.status,
					platformStatus: b.platformStatus,
					postTarget: b.postTarget,
					objective: b.objective,
					dailyBudget: b.dailyBudget,
					maxSpend: b.maxSpend,
					currency: b.currency,
					startsAt: b.startsAt.toISOString(),
					endsAt: b.endsAt.toISOString(),
					error: b.error,
					audience: b.audience as BoostAudience,
					text: (b.body ?? "").replace(/\s+/g, " ").slice(0, 140),
					spent: Number(s?.spend ?? 0),
					impressions: Number(s?.impressions ?? 0),
					clicks: Number(s?.clicks ?? 0),
				};
			}),
		};
	});
