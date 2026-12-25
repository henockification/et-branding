import { type AdSegmentInput, chooseBoostAudience } from "@et/agents";
import {
	adAdvice,
	agentRun,
	and,
	contentItem,
	desc,
	eq,
	getDb,
	postPublication,
} from "@et/db";
import { type AdSliceKind, sliceLabel } from "#/lib/ad-labels";
import { BOOST_OBJECTIVES, type BoostAudience } from "#/lib/boost";
import type { SmartSegment, SmartTable } from "#/lib/boost-smart";
import { loadAdAccount } from "#/server/ads/accounts";
import type { StoredAdvice } from "#/server/ads/advice";
import { suggestAudience } from "#/server/ads/boosts";
import {
	type AdsReport,
	buildAdsReport,
	type Segment,
} from "#/server/ads/report";
import { loadMetaChannel } from "#/server/social/channels";
import { loadBrandContext } from "#/server/telegram/context";

/**
 * "Smart audience" for one boost: who this post, with this goal, should be
 * shown to, and why, judged on what each group of people cost before.
 *
 * Costs are worked out here in code over the last 90 days. The model only
 * picks among them (by id) and weighs in the post and the brand profile.
 * If it fails, the form still gets the weekly plan's audience.
 */

/**
 * A year back, history included: the more past results per group, the
 * fairer the comparison. (A little over a year, so the oldest month of
 * history, which starts about 13 months ago, counts.)
 */
const DAYS = 400;
/** Fewer comparable age groups than this and the data is called thin. */
const THIN_GROUPS = 2;
const THIN_RESULTS = 20;

const PREFIX = { audience: "A", country: "C", region: "R", placement: "P" };
type Kind = keyof typeof PREFIX;

export type SmartEvidence = {
	label: string;
	costPerResult: number | null;
	/** Its cost ÷ the average; below 1 is cheaper. */
	vsAverage: number | null;
};

/**
 * Meta campaign objectives that aimed for the same thing as a boost, old
 * names and new. Their costs compare fairly; a campaign that bought link
 * clicks would make likes look expensive.
 */
const SAME_AIM = {
	engagement: [
		"OUTCOME_ENGAGEMENT",
		"POST_ENGAGEMENT",
		"PAGE_LIKES",
		"EVENT_RESPONSES",
		"VIDEO_VIEWS",
	],
	reach: ["OUTCOME_AWARENESS", "REACH", "BRAND_AWARENESS", "VIDEO_VIEWS"],
} as const;

/** Where the costs come from, for "Why this audience". */
export type SmartSource = {
	months: number;
	campaigns: number;
	/** Only campaigns with the same aim, or all (too few with it). */
	sameAim: boolean;
};

function isThin(report: AdsReport<"reach" | "engagement">): boolean {
	const groups = report.audience.filter((s) => s.enoughData).length;
	return groups < THIN_GROUPS || report.current.results < THIN_RESULTS;
}

export type SmartSuggestion = {
	audience: BoostAudience;
	why: string;
	/** What drove it: past results, the brand and post, or the fallbacks. */
	basis: "results" | "brand" | "both" | "plan" | "default";
	evidence: SmartEvidence[];
	/** Too little past data to lean on: a short test run is wiser. */
	thin: boolean;
	/** Null when there are no past ad results at all. */
	source: SmartSource | null;
	table: SmartTable;
};

export async function smartAudience(input: {
	orgId: string;
	contentItemId: string;
	postTarget: "facebook" | "instagram";
	objective: "reach" | "engagement";
}): Promise<SmartSuggestion | null> {
	const db = getDb();
	const [account, channel, [post], [latest], sameAim, loaded] =
		await Promise.all([
			loadAdAccount(input.orgId),
			loadMetaChannel(input.orgId),
			db
				.select({ body: contentItem.body })
				.from(postPublication)
				.innerJoin(
					contentItem,
					eq(contentItem.id, postPublication.contentItemId),
				)
				.where(
					and(
						eq(postPublication.orgId, input.orgId),
						eq(postPublication.contentItemId, input.contentItemId),
						eq(postPublication.target, input.postTarget),
					),
				)
				.limit(1),
			db
				.select({ advice: adAdvice.advice })
				.from(adAdvice)
				.where(eq(adAdvice.orgId, input.orgId))
				.orderBy(desc(adAdvice.createdAt))
				.limit(1),
			buildAdsReport({
				orgId: input.orgId,
				goal: input.objective === "reach" ? "reach" : "engagement",
				days: DAYS,
				withHistory: true,
				objectives: SAME_AIM[input.objective],
			}),
			loadBrandContext(input.orgId),
		]);
	if (!account || !post) return null;

	// Campaigns with the same aim first; all campaigns when they're too few.
	let report: AdsReport<"reach" | "engagement"> = sameAim;
	let usedSameAim = true;
	if (isThin(sameAim)) {
		const all = await buildAdsReport({
			orgId: input.orgId,
			goal: sameAim.goal,
			days: DAYS,
			withHistory: true,
		});
		if (all.current.results > sameAim.current.results) {
			report = all;
			usedSameAim = false;
		}
	}
	const source: SmartSource | null =
		report.current.spend > 0
			? {
					months: report.coverage.months,
					campaigns: report.coverage.campaigns,
					sameAim: usedSameAim,
				}
			: null;

	const currency = account.metadata.currency;
	const unit = input.objective === "reach" ? "1,000 views" : "engagement";
	const instagramLinked = Boolean(channel?.instagram);
	const platforms: ("facebook" | "instagram")[] =
		input.postTarget === "instagram"
			? ["instagram"]
			: instagramLinked
				? ["facebook", "instagram"]
				: ["facebook"];

	// The groups, each with a short id the model cites.
	const groups: [Kind, readonly Segment[]][] = [
		["audience", report.audience],
		["country", report.countries],
		["region", report.regions],
		["placement", report.placements],
	];
	const rows = groups.flatMap(([kind, segments]) =>
		segments
			.filter((s) => s.key && s.key !== "unknown")
			.slice(0, 12)
			.map((s, index) => ({
				id: `${PREFIX[kind]}${index + 1}`,
				kind,
				segment: s,
				label: sliceLabel(kind as AdSliceKind, s.key),
			})),
	);
	const byId = new Map(rows.map((row) => [row.id, row]));
	const table: SmartTable = {
		currency,
		unit,
		average: report.current.costPerResult,
		segments: rows.map(
			(row): SmartSegment => ({
				kind: row.kind,
				key:
					row.kind === "country"
						? row.segment.key.toUpperCase()
						: row.segment.key,
				label: row.label,
				spend: row.segment.spend,
				results: row.segment.results,
				costPerResult: row.segment.costPerResult,
				enoughData: row.segment.enoughData,
			}),
		),
	};
	const comparable: AdSegmentInput[] = rows
		.filter((row) => row.segment.enoughData)
		.map((row) => ({
			id: row.id,
			kind: row.kind,
			label: row.label,
			spend: row.segment.spend,
			results: row.segment.results,
			costPerResult: row.segment.costPerResult,
			share: row.segment.share,
		}));
	const thin = isThin(report);
	const defaultCountries = report.countries
		.map((s) => s.key.toUpperCase())
		.filter((code) => /^[A-Z]{2}$/.test(code))
		.slice(0, 3);

	const average = report.current.costPerResult;
	const evidenceFor = (ids: string[]): SmartEvidence[] =>
		ids
			.map((id) => byId.get(id))
			.filter((row) => row !== undefined)
			.map((row) => ({
				label: row.label,
				costPerResult: row.segment.costPerResult,
				vsAverage:
					row.segment.costPerResult !== null && average
						? row.segment.costPerResult / average
						: null,
			}));

	const fallback = (): SmartSuggestion => {
		const advice = (latest?.advice as StoredAdvice | undefined) ?? null;
		const { from, ...audience } = suggestAudience({
			advice,
			topCountries: defaultCountries,
			postTarget: input.postTarget,
			instagramLinked,
		});
		return {
			audience,
			why:
				from === "plan"
					? "Taken from your latest “where to spend next” plan."
					: "A broad starting point: adults where your ads ran before, with Meta free to look further.",
			basis: from,
			evidence: [],
			thin,
			source,
			table,
		};
	};

	if (!loaded) return fallback();
	try {
		const result = await chooseBoostAudience({
			brand: loaded.brand,
			objective: {
				label: BOOST_OBJECTIVES[input.objective].label,
				unit,
			},
			currency,
			post: { text: post.body, network: input.postTarget },
			platforms,
			segments: comparable,
			average,
			defaultCountries,
		});
		const pick = result.pick;
		await db.insert(agentRun).values({
			orgId: input.orgId,
			agent: "boost_audience",
			input: {
				contentItemId: input.contentItemId,
				objective: input.objective,
				segments: comparable.length,
			},
			status: "succeeded",
			modelId: result.modelId,
			output: { ...pick },
			inputTokens: result.cost.inputTokens,
			outputTokens: result.cost.outputTokens,
			usd: result.cost.usd.toFixed(6),
			finishedAt: new Date(),
		});
		const regions = [
			...new Set([
				...pick.regionIds
					.map((id) => byId.get(id)?.segment.key)
					.filter((key): key is string => Boolean(key)),
				...pick.areaNames,
			]),
		].slice(0, 3);
		if (pick.countries.length === 0) return fallback();
		return {
			audience: {
				countries: pick.countries,
				regions,
				ageMin: pick.ageMin,
				ageMax: pick.ageMax,
				genders: pick.genders,
				platforms: pick.platforms,
				// With thin data, Meta's own search should be free to look further.
				advantage: thin ? true : pick.advantage,
			},
			why: pick.why,
			basis: thin && pick.basis === "results" ? "both" : pick.basis,
			evidence: evidenceFor(pick.evidenceIds),
			thin,
			source,
			table,
		};
	} catch (error) {
		console.error(`boost audience ${input.orgId}: failed`, error);
		await db
			.insert(agentRun)
			.values({
				orgId: input.orgId,
				agent: "boost_audience",
				input: { contentItemId: input.contentItemId },
				status: "failed",
				error: (error instanceof Error ? error.message : String(error)).slice(
					0,
					500,
				),
				finishedAt: new Date(),
			})
			.catch(() => {});
		return fallback();
	}
}
