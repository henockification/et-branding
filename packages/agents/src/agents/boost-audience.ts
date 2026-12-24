import { generateObject } from "ai";
import { z } from "zod";
import type { CallCost } from "../cost.ts";
import { estimateCost } from "../cost.ts";
import {
	assertModelUsable,
	resolveModel,
	resolveModelId,
} from "../models/registry.ts";
import type { AdSegmentInput } from "./ads-advisor.ts";
import type { BrandContext } from "./content.ts";

/**
 * Picks who one boosted post should be shown to.
 *
 * It weighs three things: what each group of people cost before for this
 * boost's goal (a table worked out in code, one id per group), who the brand
 * says it wants to reach, and what the post itself is about. As with the
 * weekly plan, it cites groups only by id and writes no figures: the form
 * shows the real numbers, and code drops any id it wasn't given.
 */

const audienceSchema = z.object({
	countries: z
		.array(z.string())
		.describe("Two-letter country codes, e.g. ET, KE, US."),
	regionIds: z
		.array(z.string())
		.describe("Ids of region rows to narrow to (R1, R2…); empty for none."),
	areaNames: z
		.array(z.string())
		.describe(
			"Names of a city or region the post is clearly about, when no row covers it; empty for none.",
		),
	ageMin: z.number().int(),
	ageMax: z.number().int(),
	genders: z.enum(["all", "female", "male"]),
	platforms: z.array(z.enum(["facebook", "instagram"])),
	advantage: z
		.boolean()
		.describe("Let Meta show it beyond these ages and gender."),
	evidenceIds: z
		.array(z.string())
		.describe("Ids of the rows that most support this choice."),
	basis: z.enum(["results", "brand", "both"]),
	why: z.string(),
});

export type BoostAudiencePick = {
	countries: string[];
	regionIds: string[];
	/** Place names not in the table; looked up on Meta at launch. */
	areaNames: string[];
	ageMin: number;
	ageMax: number;
	genders: "all" | "female" | "male";
	platforms: ("facebook" | "instagram")[];
	advantage: boolean;
	evidenceIds: string[];
	basis: "results" | "brand" | "both";
	why: string;
};

export type BoostAudienceResult = {
	pick: BoostAudiencePick;
	cost: CallCost;
	modelId: string;
};

function money(value: number, currency: string): string {
	return `${value.toFixed(2)} ${currency}`;
}

export async function chooseBoostAudience(input: {
	brand: BrandContext;
	/** What the boost is for, e.g. "More likes and comments". */
	objective: { label: string; unit: string };
	currency: string;
	post: { text: string; network: "facebook" | "instagram" };
	/** Where this post can run. */
	platforms: readonly ("facebook" | "instagram")[];
	/** Only groups with enough data to compare. */
	segments: readonly AdSegmentInput[];
	/** Cost per result over everything, for comparison. */
	average: number | null;
	/** Where past ads ran, for when nothing better is known. */
	defaultCountries: readonly string[];
}): Promise<BoostAudienceResult> {
	const modelId = resolveModelId("balanced");
	assertModelUsable(modelId);

	const cpr = (value: number | null) =>
		value === null ? "no results" : money(value, input.currency);
	const table = input.segments
		.map(
			(s) =>
				`${s.id} | ${s.kind} | ${s.label} | spend ${money(s.spend, input.currency)} | ${s.results.toFixed(1)} results | cost per ${input.objective.unit}: ${cpr(s.costPerResult)}`,
		)
		.join("\n");

	const system = [
		`You choose who a boosted social post from ${input.brand.name} is shown to, so the money goes to the people most likely to respond.`,
		input.brand.summary ? `What the brand does: ${input.brand.summary}` : "",
		input.brand.audience
			? `Who it wants to reach: ${JSON.stringify(input.brand.audience)}`
			: "",
		"",
		`The boost's goal: ${input.objective.label}. One result is one ${input.objective.unit}; lower cost per result is better.`,
		"",
		"How to choose:",
		"- Past results come first. Lean toward the age-and-gender groups, countries and areas whose results cost less than average, and away from ones that cost much more or got nothing.",
		"- Then fit the post: who is it written for? An event in one city should go to that city's area if there is a row for it; a post for parents shouldn't go to teenagers.",
		"- Then the brand's own audience, especially when the table is thin or empty.",
		"- Don't narrow on thin evidence. When there is little or no data, keep ages broad (around 18 to 54 unless the post or brand clearly says otherwise), gender 'all', and advantage on so Meta can look further.",
		"- Turn advantage off only when the results clearly show a narrow group works and the post is clearly for that group.",
		"- countries: one to five two-letter codes. With no data and no locations in the brand profile, use the default countries given.",
		"- regionIds: only ids from the table, at most three, and only when the post or the results clearly point to those areas. Include each area's country in countries.",
		"- areaNames: when the post is clearly about one place (an event's city, a shop's town) and no region row covers it, give that city or region's plain name, at most two, spelled as locals and maps do (e.g. 'Addis Ababa'). Include its country in countries. Otherwise empty.",
		"- platforms: only from the ones allowed.",
		"- Ages 18 to 65 (65 means 65 and over).",
		"- evidenceIds: the table rows behind the choice; empty if none.",
		"- basis: 'results' if past results drove it, 'brand' if the brand profile and the post did, 'both' if both.",
		"- why: one or two plain sentences for a small business owner. No prices, costs or percentages (the real figures are shown next to it), and no jargon. Only say an area is targeted if it is in regionIds or areaNames.",
	]
		.filter(Boolean)
		.join("\n");

	const prompt = [
		`The post (${input.post.network}):`,
		input.post.text.slice(0, 1500),
		"",
		`Allowed platforms: ${input.platforms.join(", ")}.`,
		`Default countries: ${input.defaultCountries.join(", ") || "none known"}.`,
		`Average cost per ${input.objective.unit} across all past ads: ${cpr(input.average)}.`,
		"",
		"Past results by group (id | kind | what | spend | results | cost per result):",
		table || "(no past ad results with enough data yet)",
	].join("\n");

	const result = await generateObject({
		model: resolveModel(modelId),
		schema: audienceSchema,
		system,
		prompt,
		temperature: 0.2,
	});

	return {
		pick: checkPick(result.object, input),
		cost: estimateCost(modelId, result.usage),
		modelId,
	};
}

/** Keeps the pick inside what Meta and the inputs allow. */
function checkPick(
	raw: z.infer<typeof audienceSchema>,
	input: {
		segments: readonly AdSegmentInput[];
		platforms: readonly ("facebook" | "instagram")[];
		defaultCountries: readonly string[];
	},
): BoostAudiencePick {
	const known = new Set(input.segments.map((s) => s.id));
	const regionIds = new Set(
		input.segments.filter((s) => s.kind === "region").map((s) => s.id),
	);
	const clampAge = (age: number) => Math.min(65, Math.max(18, Math.round(age)));
	let ageMin = clampAge(raw.ageMin);
	let ageMax = clampAge(raw.ageMax);
	if (ageMin > ageMax) [ageMin, ageMax] = [ageMax, ageMin];

	const codes = [
		...new Set(
			raw.countries
				.map((c) => c.trim().toUpperCase())
				.filter((c) => /^[A-Z]{2}$/.test(c)),
		),
	].slice(0, 5);
	const platforms = [
		...new Set(raw.platforms.filter((p) => input.platforms.includes(p))),
	];

	return {
		countries: codes.length > 0 ? codes : input.defaultCountries.slice(0, 3),
		regionIds: [
			...new Set(raw.regionIds.filter((id) => regionIds.has(id))),
		].slice(0, 3),
		areaNames: [
			...new Set(
				raw.areaNames
					.map((name) => name.trim().replace(/\s+/g, " "))
					.filter((name) => name.length >= 2 && name.length <= 80),
			),
		].slice(0, 2),
		ageMin,
		ageMax,
		genders: raw.genders,
		platforms: platforms.length > 0 ? platforms : [...input.platforms],
		advantage: raw.advantage,
		evidenceIds: [
			...new Set(raw.evidenceIds.filter((id) => known.has(id))),
		].slice(0, 6),
		basis: raw.basis,
		why: raw.why.trim().slice(0, 400),
	};
}
