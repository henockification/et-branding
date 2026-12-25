import type { AdGoal } from "@et/core";
import {
	adInsight,
	and,
	eq,
	getDb,
	gte,
	inArray,
	lte,
	type SQL,
	sql,
} from "@et/db";

const between = (column: typeof adInsight.day, from: string, to: string) =>
	and(gte(column, from), lte(column, to));

/**
 * Ad results summed over a window, sliced the ways the Ads page and the
 * advisor look at them. All sums happen in the database; the page gets a few
 * dozen rows, never the daily detail.
 *
 * "Results" are counted for the workspace's goal from Meta's action counts,
 * so changing the goal changes every number without reading Meta again.
 */

const num = (key: string) =>
	sql`coalesce((${adInsight.actions}->>${key})::float8, 0)`;

/**
 * What results are counted as: a workspace's ad goal, or "engagement" for a
 * boost that asks for likes, comments and shares.
 */
export type ReportGoal = AdGoal | "engagement";

/** How many results one row holds, for a goal. */
function resultsExpr(goal: ReportGoal): SQL {
	switch (goal) {
		case "engagement":
			return num("post_engagement");
		case "reach":
			// Per thousand impressions: "cost per result" reads as CPM.
			return sql`${adInsight.impressions}::float8 / 1000`;
		case "clicks":
			return sql`${adInsight.clicks}::float8`;
		case "leads":
			return sql`greatest(${num("lead")}, ${num("onsite_conversion.lead_grouped")}, ${num("offsite_conversion.fb_pixel_lead")})`;
		case "messages":
			return num("onsite_conversion.messaging_conversation_started_7d");
		case "registrations":
			return sql`greatest(${num("complete_registration")}, ${num("omni_complete_registration")}, ${num("offsite_conversion.fb_pixel_complete_registration")})`;
	}
}

export type Totals = {
	spend: number;
	impressions: number;
	clicks: number;
	results: number;
	/** Spend ÷ results; null when there are no results. */
	costPerResult: number | null;
};

export type Segment = Totals & {
	key: string;
	/** Share of the window's spend, 0–1. */
	share: number;
	/** Enough spend and impressions to compare fairly. */
	enoughData: boolean;
};

export type AdsReport<G extends ReportGoal = AdGoal> = {
	since: string;
	until: string;
	goal: G;
	current: Totals;
	previous: Totals;
	audience: Segment[];
	countries: Segment[];
	regions: Segment[];
	placements: Segment[];
	devices: Segment[];
	campaigns: (Segment & { name: string })[];
	daily: { day: string; spend: number; results: number }[];
	/** How much the numbers stand on. */
	coverage: { months: number; campaigns: number };
};

/** Below this, a segment is shown but never ranked or recommended. */
const MIN_IMPRESSIONS = 1000;
const MIN_SHARE = 0.03;

function totals(row: {
	spend: number | null;
	impressions: number | null;
	clicks: number | null;
	results: number | null;
}): Totals {
	const spend = Number(row.spend ?? 0);
	const results = Number(row.results ?? 0);
	return {
		spend,
		impressions: Number(row.impressions ?? 0),
		clicks: Number(row.clicks ?? 0),
		results,
		costPerResult: results > 0 ? spend / results : null,
	};
}

function isoDay(date: Date): string {
	return date.toISOString().slice(0, 10);
}

export async function buildAdsReport<G extends ReportGoal>(input: {
	orgId: string;
	goal: G;
	days: number;
	/**
	 * Also count the monthly history read when the account connected. Off for
	 * the Ads page, whose windows and trend are day by day.
	 */
	withHistory?: boolean;
	/** Only campaigns with one of these objectives (Meta's names). */
	objectives?: readonly string[];
}): Promise<AdsReport<G>> {
	const db = getDb();
	const until = new Date();
	const since = new Date(until.getTime() - (input.days - 1) * 86_400_000);
	const prevUntil = new Date(since.getTime() - 86_400_000);
	const prevSince = new Date(
		prevUntil.getTime() - (input.days - 1) * 86_400_000,
	);
	const window = between(adInsight.day, isoDay(since), isoDay(until));
	const results = resultsExpr(input.goal);
	const sums = {
		spend: sql<number>`sum(${adInsight.spend})`,
		impressions: sql<number>`sum(${adInsight.impressions})::float8`,
		clicks: sql<number>`sum(${adInsight.clicks})::float8`,
		results: sql<number>`sum(${results})`,
	};
	const org = and(
		eq(adInsight.orgId, input.orgId),
		input.withHistory ? undefined : eq(adInsight.period, "day"),
		input.objectives
			? inArray(adInsight.objective, [...input.objectives])
			: undefined,
	);

	const [slices, [previous], campaigns, daily, [coverage]] = await Promise.all([
		db
			.select({ breakdown: adInsight.breakdown, key: adInsight.key, ...sums })
			.from(adInsight)
			.where(and(org, window))
			.groupBy(adInsight.breakdown, adInsight.key),
		db
			.select(sums)
			.from(adInsight)
			.where(
				and(
					org,
					eq(adInsight.breakdown, "total"),
					between(adInsight.day, isoDay(prevSince), isoDay(prevUntil)),
				),
			),
		db
			.select({
				key: adInsight.campaignId,
				name: sql<string>`max(${adInsight.campaignName})`,
				...sums,
			})
			.from(adInsight)
			.where(and(org, window, eq(adInsight.breakdown, "total")))
			.groupBy(adInsight.campaignId),
		db
			.select({
				day: adInsight.day,
				spend: sums.spend,
				results: sums.results,
			})
			.from(adInsight)
			.where(and(org, window, eq(adInsight.breakdown, "total")))
			.groupBy(adInsight.day)
			.orderBy(adInsight.day),
		db
			.select({
				months: sql<number>`count(distinct date_trunc('month', ${adInsight.day}))::int`,
				campaigns: sql<number>`count(distinct ${adInsight.campaignId})::int`,
			})
			.from(adInsight)
			.where(
				and(
					org,
					window,
					eq(adInsight.breakdown, "total"),
					sql`${adInsight.spend} > 0`,
				),
			),
	]);

	const totalRow = slices.find((row) => row.breakdown === "total");
	const current = totals(totalRow ?? sums_zero);
	const segment = (
		row: (typeof slices)[number] | (typeof campaigns)[number],
	) => {
		const t = totals(row);
		const share = current.spend > 0 ? t.spend / current.spend : 0;
		return {
			...t,
			key: row.key,
			share,
			enoughData: t.impressions >= MIN_IMPRESSIONS && share >= MIN_SHARE,
		};
	};
	const of = (breakdown: string) =>
		slices
			.filter((row) => row.breakdown === breakdown)
			.map(segment)
			.sort((a, b) => b.spend - a.spend);

	return {
		since: isoDay(since),
		until: isoDay(until),
		goal: input.goal,
		current,
		previous: totals(previous ?? sums_zero),
		audience: of("age_gender"),
		countries: of("country").slice(0, 10),
		regions: of("region").slice(0, 10),
		placements: of("placement"),
		devices: of("device"),
		campaigns: campaigns
			.map((row) => ({ ...segment(row), name: row.name || row.key }))
			.sort((a, b) => b.spend - a.spend),
		daily: daily.map((row) => ({
			day: row.day,
			spend: Number(row.spend ?? 0),
			results: Number(row.results ?? 0),
		})),
		coverage: {
			months: Number(coverage?.months ?? 0),
			campaigns: Number(coverage?.campaigns ?? 0),
		},
	};
}

const sums_zero = { spend: 0, impressions: 0, clicks: 0, results: 0 };

/** Whether the workspace has any ad results at all. */
export async function hasAdData(orgId: string): Promise<boolean> {
	const [row] = await getDb()
		.select({ one: sql<number>`1` })
		.from(adInsight)
		.where(eq(adInsight.orgId, orgId))
		.limit(1);
	return Boolean(row);
}
