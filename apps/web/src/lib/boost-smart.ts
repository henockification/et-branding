import type { AdSliceKind } from "#/lib/ad-labels";
import type { BoostAudience } from "#/lib/boost";

/**
 * Past ad results the boost form judges an audience against: what each group
 * of people cost, for the boost's goal. Shared by the server (which builds
 * the suggestion) and the form (which re-checks it live as it's edited), so
 * both say the same thing.
 */
export type SmartSegment = {
	kind: Extract<AdSliceKind, "audience" | "country" | "region" | "placement">;
	key: string;
	label: string;
	spend: number;
	results: number;
	costPerResult: number | null;
	/** Enough spend and views to compare fairly. */
	enoughData: boolean;
};

export type SmartTable = {
	currency: string;
	/** What one result is, e.g. "engagement", "1,000 views". */
	unit: string;
	/** All results over the window, for "against your average". */
	average: number | null;
	segments: SmartSegment[];
};

/** Below this many past results, a cost is too shaky to estimate from. */
const MIN_RESULTS_FOR_ESTIMATE = 20;
/** How much dearer than average before an edit gets a warning. */
const DEAR = 1.5;
/** How much cheaper than average before leaving it out gets a note. */
const CHEAP = 0.75;

function ageRange(key: string): [number, number] | null {
	const age = key.split("|")[0] ?? "";
	const range = age.match(/^(\d+)-(\d+)$/);
	if (range) return [Number(range[1]), Number(range[2])];
	const over = age.match(/^(\d+)\+$/);
	return over ? [Number(over[1]), 65] : null;
}

/** Whether an age-and-gender slice falls mostly inside the audience. */
export function audienceIncludes(
	audience: Pick<BoostAudience, "ageMin" | "ageMax" | "genders">,
	key: string,
): boolean {
	const range = ageRange(key);
	if (!range) return false;
	const gender = key.split("|")[1] ?? "unknown";
	if (audience.genders !== "all" && gender !== audience.genders) return false;
	const middle = (range[0] + range[1]) / 2;
	return middle >= audience.ageMin && middle <= audience.ageMax + 0.5;
}

/** Where an audience runs: the platform of a placement slice. */
function placementPlatform(key: string): string {
	return key.split("|")[0] ?? "";
}

function includes(audience: BoostAudience, segment: SmartSegment): boolean {
	switch (segment.kind) {
		case "audience":
			return audienceIncludes(audience, segment.key);
		case "country":
			return audience.countries.includes(segment.key.toUpperCase());
		case "region":
			return audience.regions.includes(segment.key);
		case "placement":
			return audience.platforms.includes(
				placementPlatform(segment.key) as "facebook" | "instagram",
			);
	}
}

export type Estimate =
	| {
			ok: true;
			/** Cost per result for people like these, from past ads. */
			costPerResult: number;
			low: number;
			high: number;
	  }
	| { ok: false; reason: string };

/**
 * Roughly what the budget buys, from what people like the audience cost
 * before. Uses the age-and-gender slices it covers; with none, the account
 * average. A range, because the next ad won't cost exactly what the last
 * ones did.
 */
export function estimateResults(
	audience: BoostAudience,
	table: SmartTable,
	maxSpend: number,
): Estimate {
	if (maxSpend <= 0) return { ok: false, reason: "" };
	const matched = table.segments.filter(
		(s) => s.kind === "audience" && audienceIncludes(audience, s.key),
	);
	const spend = matched.reduce((sum, s) => sum + s.spend, 0);
	const results = matched.reduce((sum, s) => sum + s.results, 0);
	let cost: number | null = null;
	if (results >= MIN_RESULTS_FOR_ESTIMATE) cost = spend / results;
	else if (table.average !== null && matched.length === 0) {
		const all = table.segments.filter((s) => s.kind === "audience");
		if (all.reduce((sum, s) => sum + s.results, 0) >= MIN_RESULTS_FOR_ESTIMATE)
			cost = table.average;
	}
	if (cost === null || cost <= 0) {
		return {
			ok: false,
			reason:
				"Not enough past ad results for people like these to estimate yet.",
		};
	}
	const expected = maxSpend / cost;
	return {
		ok: true,
		costPerResult: cost,
		low: expected * 0.75,
		high: expected * 1.25,
	};
}

export type AudienceNote = {
	tone: "warning" | "tip";
	text: string;
};

function ratio(segment: SmartSegment, average: number): number | null {
	return segment.costPerResult === null
		? null
		: segment.costPerResult / average;
}

function times(value: number): string {
	return `${value >= 10 ? Math.round(value) : value.toFixed(1)}×`;
}

/**
 * What the audience includes that cost a lot before, and what it leaves out
 * that was cheap. Only slices with enough data speak.
 */
export function audienceNotes(
	audience: BoostAudience,
	table: SmartTable,
): AudienceNote[] {
	const average = table.average;
	if (!average || average <= 0) return [];
	const notes: AudienceNote[] = [];
	const comparable = table.segments.filter((s) => s.enoughData);
	const regionsOn = audience.regions.length > 0;

	for (const segment of comparable) {
		// Placements can't be picked here (only Facebook or Instagram), so a
		// placement note couldn't be acted on.
		if (segment.kind === "placement") continue;
		// With areas picked, whole-country costs say less than area costs do.
		if (segment.kind === "country" && regionsOn) continue;
		const r = ratio(segment, average);
		const inside = includes(audience, segment);
		if (inside && segment.results === 0 && segment.spend > 0) {
			notes.push({
				tone: "warning",
				text: `${segment.label}: past ads spent here and got no results.`,
			});
		} else if (inside && r !== null && r >= DEAR) {
			notes.push({
				tone: "warning",
				text: `${segment.label}: past results cost ${times(r)} your average.`,
			});
		} else if (
			!inside &&
			r !== null &&
			r <= CHEAP &&
			segment.kind !== "region"
		) {
			notes.push({
				tone: "tip",
				text: `${segment.label} is left out, but its results cost ${Math.round((1 - r) * 100)}% less than your average.`,
			});
		}
	}
	// Dearest problems first, at most a handful.
	return notes
		.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === "warning" ? -1 : 1))
		.slice(0, 5);
}
