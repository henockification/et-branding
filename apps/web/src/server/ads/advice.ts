import { type AdSegmentInput, adviseAds } from "@et/agents";
import { AD_GOAL_LABELS, resolveAds } from "@et/core";
import {
	adAdvice,
	agentRun,
	and,
	asc,
	contentItem,
	desc,
	eq,
	getDb,
	gte,
	inArray,
	integration,
	isNull,
	or,
	sql,
} from "@et/db";
import { escapeHtml, truncateForTelegram } from "@et/telegram";
import { type AdSliceKind, sliceLabel } from "#/lib/ad-labels";
import { loadAdAccount } from "#/server/ads/accounts";
import {
	type AdsReport,
	buildAdsReport,
	type Segment,
} from "#/server/ads/report";
import { loadBrandKit } from "#/server/brand-kit-store";
import { hasModule } from "#/server/modules";
import { appOrigin } from "#/server/social/secrets";
import { getTelegram } from "#/server/telegram/client";
import { loadBrandContext } from "#/server/telegram/context";
import { approverChats } from "#/server/telegram/recipients";

/**
 * The weekly "where to spend next" plan: the last 30 days of results, read
 * by the advisor, saved with the figures it was based on, and sent to the
 * approvers on Telegram.
 */

const DAYS = 30;

/** A segment as it was when the advice was written, for showing next to it. */
export type AdviceSegment = {
	kind: AdSliceKind;
	/** Meta's key, e.g. `25-34|female`, `ET`; turns advice into a boost audience. */
	key?: string;
	label: string;
	spend: number;
	results: number;
	costPerResult: number | null;
	share: number;
};

/** What `ad_advice.advice` holds. */
export type StoredAdvice = Awaited<ReturnType<typeof adviseAds>>["advice"] & {
	currency: string;
	unit: string;
	segments: Record<string, AdviceSegment>;
};

const PREFIX: Record<AdSliceKind, string> = {
	audience: "A",
	country: "C",
	region: "R",
	placement: "P",
	device: "D",
	campaign: "K",
};

/** The segments worth comparing, each with a short id the advisor uses. */
function segmentsFor(
	report: AdsReport,
): (AdSegmentInput & { snapshot: AdviceSegment })[] {
	const groups: [AdSliceKind, readonly (Segment & { name?: string })[]][] = [
		["audience", report.audience],
		["country", report.countries],
		["region", report.regions],
		["placement", report.placements],
		["device", report.devices],
		["campaign", report.campaigns],
	];
	return groups.flatMap(([kind, segments]) =>
		segments
			.filter((s) => s.enoughData)
			.slice(0, 12)
			.map((s, index) => {
				const label = sliceLabel(kind, s.name ?? s.key);
				return {
					id: `${PREFIX[kind]}${index + 1}`,
					kind,
					label,
					spend: s.spend,
					results: s.results,
					costPerResult: s.costPerResult,
					share: s.share,
					snapshot: {
						kind,
						key: s.key,
						label,
						spend: s.spend,
						results: s.results,
						costPerResult: s.costPerResult,
						share: s.share,
					},
				};
			}),
	);
}

function mondayOf(date: Date): string {
	const day = new Date(
		Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
	);
	const offset = (day.getUTCDay() + 6) % 7;
	day.setUTCDate(day.getUTCDate() - offset);
	return day.toISOString().slice(0, 10);
}

export type AdviceOutcome =
	| { ok: true; adviceId: string }
	| { ok: false; reason: string };

/** Writes and saves a fresh plan for a workspace. */
export async function writeAdvice(
	orgId: string,
	options: { notify: boolean },
): Promise<AdviceOutcome> {
	const [account, kit] = await Promise.all([
		loadAdAccount(orgId),
		loadBrandKit(orgId),
	]);
	if (!account) return { ok: false, reason: "No ad account is connected." };

	const settings = resolveAds(kit.posting.ads);
	const goal = AD_GOAL_LABELS[settings.goal];
	const report = await buildAdsReport({
		orgId,
		goal: settings.goal,
		days: DAYS,
	});
	if (report.current.spend <= 0) {
		return {
			ok: false,
			reason:
				"No ad spend in the last 30 days, so there's nothing to judge yet.",
		};
	}
	const [loaded, upcoming] = await Promise.all([
		loadBrandContext(orgId),
		upcomingPosts(orgId),
	]);
	if (!loaded) return { ok: false, reason: "The brand profile is missing." };
	const segments = segmentsFor(report);

	const db = getDb();
	let result: Awaited<ReturnType<typeof adviseAds>>;
	try {
		result = await adviseAds({
			brand: loaded.brand,
			goal,
			currency: account.metadata.currency,
			monthlyBudget: settings.monthlyBudget,
			days: DAYS,
			totals: report.current,
			previous: report.previous,
			segments: segments.map(({ snapshot: _, ...s }) => s),
			upcomingPosts: upcoming,
		});
	} catch (error) {
		console.error(`ad advice ${orgId}: failed`, error);
		await db.insert(agentRun).values({
			orgId,
			agent: "ads_advisor",
			input: { days: DAYS, goal: settings.goal },
			status: "failed",
			error: (error instanceof Error ? error.message : String(error)).slice(
				0,
				500,
			),
			finishedAt: new Date(),
		});
		return {
			ok: false,
			reason: "The advisor couldn't finish. Try again later.",
		};
	}

	const stored: StoredAdvice = {
		...result.advice,
		currency: account.metadata.currency,
		unit: goal.unit,
		segments: Object.fromEntries(segments.map((s) => [s.id, s.snapshot])),
	};
	const [row] = await db
		.insert(adAdvice)
		.values({
			orgId,
			weekOf: mondayOf(new Date()),
			goal: settings.goal,
			advice: stored,
			modelId: result.modelId,
		})
		.returning({ id: adAdvice.id });
	await db.insert(agentRun).values({
		orgId,
		agent: "ads_advisor",
		input: { days: DAYS, goal: settings.goal, segments: segments.length },
		status: "succeeded",
		modelId: result.modelId,
		output: { headline: result.advice.headline },
		inputTokens: result.cost.inputTokens,
		outputTokens: result.cost.outputTokens,
		usd: result.cost.usd.toFixed(6),
		finishedAt: new Date(),
	});
	if (!row) return { ok: false, reason: "Couldn't save the advice." };

	if (options.notify) {
		await sendAdvice(orgId, stored).catch((error) => {
			console.error(`ad advice ${orgId}: telegram failed`, error);
		});
		await db
			.update(adAdvice)
			.set({ sentAt: new Date() })
			.where(eq(adAdvice.id, row.id));
	}
	return { ok: true, adviceId: row.id };
}

/** A few lines on what's coming up, so the creative angle can use it. */
async function upcomingPosts(orgId: string): Promise<string[]> {
	const today = new Date().toISOString().slice(0, 10);
	const rows = await getDb()
		.select({ body: contentItem.body })
		.from(contentItem)
		.where(
			and(
				eq(contentItem.orgId, orgId),
				inArray(contentItem.status, ["draft", "approved"]),
				gte(contentItem.plannedFor, today),
				or(
					isNull(contentItem.groupId),
					eq(contentItem.groupId, contentItem.id),
				),
			),
		)
		.orderBy(asc(contentItem.plannedFor))
		.limit(5);
	return rows.map((row) => row.body.replace(/\s+/g, " ").slice(0, 160));
}

const MOVE_WORDS: Record<string, string> = {
	more: "⬆️ More on",
	keep: "➡️ Keep",
	less: "⬇️ Less on",
	stop: "⛔ Stop",
	test: "🧪 Test",
};

function cost(value: number | null, currency: string): string {
	return value === null
		? "no results"
		: `${value.toLocaleString("en", { maximumFractionDigits: 2 })} ${currency}`;
}

async function sendAdvice(orgId: string, advice: StoredAdvice): Promise<void> {
	const chats = await approverChats(orgId);
	if (chats.length === 0) return;
	const moves = advice.moves.slice(0, 4).map((m) => {
		const s = advice.segments[m.segmentId];
		if (!s) return "";
		return `${MOVE_WORDS[m.move] ?? m.move} <b>${escapeHtml(s.label)}</b> (${cost(s.costPerResult, advice.currency)} per ${escapeHtml(advice.unit)})\n<i>${escapeHtml(m.why)}</i>`;
	});
	const text = truncateForTelegram(
		[
			"📊 <b>Your ads this week</b>",
			escapeHtml(advice.headline),
			"",
			...moves.filter(Boolean),
			advice.creativeAngle
				? `\n💡 Next ad: ${escapeHtml(advice.creativeAngle)}`
				: "",
			"",
			`Full plan: ${appOrigin()}/ads/${orgId}`,
		]
			.filter((line, i, all) => line !== "" || all[i - 1] !== "")
			.join("\n"),
	);
	const telegram = getTelegram();
	for (const chatId of chats) {
		await telegram.sendMessage({ chatId, text }).catch(() => {});
	}
}

/**
 * The daily run's share of advice: one workspace whose ad results were read
 * but which hasn't had a plan for a week. Spread over days on purpose.
 */
export async function adviseNextWorkspace(): Promise<void> {
	const db = getDb();
	const candidates = await db
		.select({ orgId: integration.orgId })
		.from(integration)
		.where(
			and(
				eq(integration.provider, "meta"),
				eq(integration.status, "connected"),
				sql`${integration.metadata}->>'kind' = 'ad_account'`,
				sql`${integration.metadata}->>'syncedAt' is not null`,
				sql`not exists (select 1 from ${adAdvice} where ${adAdvice.orgId} = ${integration.orgId} and ${adAdvice.createdAt} > now() - interval '6 days 12 hours')`,
			),
		)
		.orderBy(desc(sql`${integration.metadata}->>'syncedAt'`))
		.limit(3);
	// One plan a run; a workspace with nothing to judge yet is skipped cheaply.
	for (const { orgId } of candidates) {
		if (!(await hasModule(orgId, "ads"))) continue;
		const outcome = await writeAdvice(orgId, { notify: true });
		if (outcome.ok) return;
		console.warn(`ad advice ${orgId}: ${outcome.reason}`);
	}
}
