import { z } from "zod";

/**
 * Who a boost is shown to. Shared by the boost form and the server, so what
 * the form allows is exactly what the server accepts.
 */
export const boostAudienceSchema = z
	.object({
		/** ISO country codes, e.g. ["ET", "KE"]. */
		countries: z
			.array(z.string().regex(/^[A-Z]{2}$/))
			.min(1, "Pick at least one country.")
			.max(25),
		/**
		 * Cities or regions inside those countries, by name (e.g. "Addis
		 * Ababa"), looked up on Meta at launch. In a country with areas, the
		 * boost runs only in them.
		 */
		regions: z.array(z.string().min(1).max(80)).max(3),
		ageMin: z.number().int().min(18).max(65),
		ageMax: z.number().int().min(18).max(65),
		genders: z.enum(["all", "female", "male"]),
		platforms: z
			.array(z.enum(["facebook", "instagram"]))
			.min(1, "Pick Facebook, Instagram or both."),
		/** Let Meta show it beyond the ages and gender when that works better. */
		advantage: z.boolean(),
	})
	.refine((a) => a.ageMin <= a.ageMax, {
		message: "The youngest age must be below the oldest.",
	});
export type BoostAudience = z.infer<typeof boostAudienceSchema>;

export const BOOST_OBJECTIVES = {
	reach: {
		label: "More people see it",
		detail: "Shown to as many people in the audience as the budget allows.",
	},
	engagement: {
		label: "More likes and comments",
		detail: "Shown to the people most likely to react, comment or share.",
	},
} as const;
export type BoostObjective = keyof typeof BOOST_OBJECTIVES;

export const BOOST_MAX_DAYS = 30;
/** Meta only takes a daily budget for a run longer than a day. */
export const BOOST_MIN_DAYS = 2;

/** The most a boost can cost: every day spent in full. */
export function boostMaxSpend(dailyBudget: number, days: number): number {
	return Math.round(dailyBudget * days * 100) / 100;
}
