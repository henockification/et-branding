import { generateObject } from "ai";
import { z } from "zod";
import type { CallCost } from "../cost.ts";
import { estimateCost } from "../cost.ts";
import {
	assertModelUsable,
	resolveModel,
	resolveModelId,
} from "../models/registry.ts";
import type { BrandContext } from "./content.ts";

/**
 * Reads a brand's ad results and says where the money should go next.
 *
 * The numbers are computed in code and handed over as a table of segments,
 * each with an id. The model refers to segments only by id and writes no
 * figures of its own: the page shows the real numbers next to its words.
 * Code then drops any recommendation that names a segment it wasn't given,
 * or one with too little data behind it to judge.
 */

/** One row of the table the model reads. */
export type AdSegmentInput = {
	id: string;
	/** What it is, e.g. "Women 25-34", "Instagram Reels", "Ethiopia". */
	label: string;
	kind: "audience" | "country" | "region" | "placement" | "device" | "campaign";
	spend: number;
	results: number;
	costPerResult: number | null;
	/** Share of spend, 0–1. */
	share: number;
};

const MOVES = ["more", "keep", "less", "stop", "test"] as const;
export type AdMove = (typeof MOVES)[number];

const adviceSchema = z.object({
	headline: z.string(),
	moves: z
		.array(
			z.object({
				move: z.enum(MOVES),
				segmentId: z.string(),
				why: z.string(),
			}),
		)
		.max(8),
	nextAudience: z.object({
		segmentIds: z.array(z.string()).max(6),
		description: z.string(),
	}),
	placements: z.object({
		use: z.array(z.string()).max(4),
		avoid: z.array(z.string()).max(4),
	}),
	budgetSplit: z
		.array(z.object({ segmentId: z.string(), percent: z.number() }))
		.max(6),
	creativeAngle: z.string(),
	caveat: z.string(),
});

export type AdAdviceOutput = {
	headline: string;
	moves: { move: AdMove; segmentId: string; why: string }[];
	nextAudience: { segmentIds: string[]; description: string };
	placements: { use: string[]; avoid: string[] };
	budgetSplit: { segmentId: string; percent: number }[];
	creativeAngle: string;
	caveat: string;
};

export type AdAdviceResult = {
	advice: AdAdviceOutput;
	cost: CallCost;
	modelId: string;
};

function money(value: number, currency: string): string {
	return `${value.toFixed(2)} ${currency}`;
}

export async function adviseAds(input: {
	brand: BrandContext;
	goal: { label: string; unit: string };
	currency: string;
	monthlyBudget: number | null;
	days: number;
	totals: { spend: number; results: number; costPerResult: number | null };
	previous: { spend: number; results: number; costPerResult: number | null };
	/** Only segments with enough data to compare. */
	segments: readonly AdSegmentInput[];
	/** What the brand plans to post soon, for the creative angle. */
	upcomingPosts: readonly string[];
}): Promise<AdAdviceResult> {
	const modelId = resolveModelId("balanced");
	assertModelUsable(modelId);

	const cpr = (value: number | null) =>
		value === null ? "no results" : money(value, input.currency);
	const table = input.segments
		.map(
			(s) =>
				`${s.id} | ${s.kind} | ${s.label} | spend ${money(s.spend, input.currency)} (${Math.round(s.share * 100)}%) | ${s.results.toFixed(1)} results | cost per ${input.goal.unit}: ${cpr(s.costPerResult)}`,
		)
		.join("\n");

	const system = [
		`You are a careful paid-social strategist for ${input.brand.name}.`,
		input.brand.summary ? `What the brand does: ${input.brand.summary}` : "",
		input.brand.audience
			? `Who it wants to reach: ${JSON.stringify(input.brand.audience)}`
			: "",
		"",
		`Their goal for ads: ${input.goal.label}. Results are counted as one per ${input.goal.unit}, and lower cost per result is better.`,
		input.monthlyBudget
			? `Monthly ad budget: about ${money(input.monthlyBudget, input.currency)}.`
			: "No monthly budget given.",
		"",
		"Rules:",
		"- Refer to segments only by their id, exactly as given (e.g. A3). Never invent a segment.",
		"- Do not write numbers, prices or percentages in your sentences: the real figures are shown next to your words. The only numbers you give are budgetSplit percents.",
		"- Judge by cost per result first, then by how much was spent (a segment with a tiny share is a hint, not proof).",
		"- 'more': clearly cheaper results than average. 'less' or 'stop': clearly more expensive, or spend with no results. 'keep': about average. 'test': promising but thin.",
		"- nextAudience: the ids of the audiences, countries or regions to aim the next campaign at, and one plain sentence describing that audience.",
		"- placements: placement ids to use and to avoid.",
		"- budgetSplit: how to divide next month's ad money across a few segment ids, percents adding up to 100.",
		"- creativeAngle: one sentence on what the next ad should show or say, using what the brand plans to post if it fits.",
		"- caveat: one short sentence on what the data can't tell yet (empty if nothing).",
		"- Plain words a small business owner understands. Short sentences. No jargon like CPM or ROAS.",
	]
		.filter(Boolean)
		.join("\n");

	const prompt = [
		`Last ${input.days} days: spend ${money(input.totals.spend, input.currency)}, ${input.totals.results.toFixed(1)} results, cost per ${input.goal.unit}: ${cpr(input.totals.costPerResult)}.`,
		`The ${input.days} days before: spend ${money(input.previous.spend, input.currency)}, ${input.previous.results.toFixed(1)} results, cost per ${input.goal.unit}: ${cpr(input.previous.costPerResult)}.`,
		"",
		"Segments (id | kind | what | spend | results | cost per result):",
		table || "(none with enough data yet)",
		"",
		input.upcomingPosts.length > 0
			? `Coming up on their social channels:\n${input.upcomingPosts.map((p) => `- ${p}`).join("\n")}`
			: "",
	].join("\n");

	const result = await generateObject({
		model: resolveModel(modelId),
		schema: adviceSchema,
		system,
		prompt,
		temperature: 0.2,
	});

	return {
		advice: checkAdvice(result.object, input.segments),
		cost: estimateCost(modelId, result.usage),
		modelId,
	};
}

/** Keeps only what refers to segments the model was actually given. */
function checkAdvice(
	raw: z.infer<typeof adviceSchema>,
	segments: readonly AdSegmentInput[],
): AdAdviceOutput {
	const known = new Map(segments.map((s) => [s.id, s]));
	const kindIs = (id: string, kinds: AdSegmentInput["kind"][]) => {
		const segment = known.get(id);
		return Boolean(segment && kinds.includes(segment.kind));
	};
	const seen = new Set<string>();
	const moves = raw.moves.filter((m) => {
		if (!known.has(m.segmentId) || seen.has(m.segmentId)) return false;
		seen.add(m.segmentId);
		return true;
	});

	const split = raw.budgetSplit.filter(
		(b) => known.has(b.segmentId) && b.percent > 0,
	);
	const sum = split.reduce((total, b) => total + b.percent, 0);
	const budgetSplit =
		sum > 0
			? split.map((b) => ({
					segmentId: b.segmentId,
					percent: Math.round((b.percent / sum) * 100),
				}))
			: [];

	const short = (text: string, max: number) => text.trim().slice(0, max);
	return {
		headline: short(raw.headline, 300),
		moves: moves.map((m) => ({ ...m, why: short(m.why, 300) })),
		nextAudience: {
			segmentIds: raw.nextAudience.segmentIds.filter((id) =>
				kindIs(id, ["audience", "country", "region"]),
			),
			description: short(raw.nextAudience.description, 300),
		},
		placements: {
			use: raw.placements.use.filter((id) => kindIs(id, ["placement"])),
			avoid: raw.placements.avoid.filter((id) => kindIs(id, ["placement"])),
		},
		budgetSplit,
		creativeAngle: short(raw.creativeAngle, 400),
		caveat: short(raw.caveat, 300),
	};
}
