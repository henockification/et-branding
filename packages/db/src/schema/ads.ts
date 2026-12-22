import {
	date,
	doublePrecision,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { integration } from "./integrations.ts";
import { organization } from "./organizations.ts";
import { baseColumns } from "./shared.ts";

/** Where an ad ran. Meta first; TikTok and LinkedIn when their APIs approve. */
export const adPlatform = pgEnum("ad_platform", ["meta", "tiktok", "linkedin"]);

/**
 * How a day's numbers are sliced. `total` is the campaign's whole day; the
 * others split the same day by one dimension, so they add up to `total`
 * (give or take what the platform leaves unknown).
 */
export const adBreakdown = pgEnum("ad_breakdown", [
	"total",
	"age_gender",
	"country",
	"region",
	"placement",
	"device",
]);

/**
 * One campaign's results for one day, whole or sliced by one dimension.
 *
 * Kept per day so any window can be summed, and re-written every sync for
 * the last week because platforms revise attribution after the fact.
 * `actions` keeps the platform's raw counts, so changing the workspace's goal
 * recomputes `results` without asking the platform again.
 */
export const adInsight = pgTable(
	"ad_insights",
	{
		...baseColumns,
		orgId: uuid("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		integrationId: uuid("integration_id").references(() => integration.id, {
			onDelete: "set null",
		}),
		platform: adPlatform("platform").notNull(),
		/** The platform's ad account id, e.g. `act_123`. */
		accountId: text("account_id").notNull(),
		campaignId: text("campaign_id").notNull(),
		campaignName: text("campaign_name"),
		/** The campaign's objective as the platform names it. */
		objective: text("objective"),
		day: date("day", { mode: "string" }).notNull(),
		breakdown: adBreakdown("breakdown").notNull(),
		/** The slice: `""` for total, `25-34|female`, `ET`, `instagram|reels`. */
		key: text("key").notNull().default(""),
		impressions: integer("impressions").notNull().default(0),
		reach: integer("reach").notNull().default(0),
		clicks: integer("clicks").notNull().default(0),
		/** In the ad account's currency. */
		spend: doublePrecision("spend").notNull().default(0),
		/** The platform's action counts: `{ "link_click": 12, "lead": 2 }`. */
		actions: jsonb("actions").$type<Record<string, number>>(),
	},
	(t) => [
		uniqueIndex("ad_insights_slice_key").on(
			t.orgId,
			t.platform,
			t.accountId,
			t.campaignId,
			t.day,
			t.breakdown,
			t.key,
		),
		index("ad_insights_org_day_idx").on(t.orgId, t.day),
	],
);

export type AdInsight = typeof adInsight.$inferSelect;

/** One "where to spend next" plan, written weekly or on request. */
export const adAdvice = pgTable(
	"ad_advice",
	{
		...baseColumns,
		orgId: uuid("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		/** The Monday of the week it was written for. */
		weekOf: date("week_of", { mode: "string" }).notNull(),
		goal: text("goal").notNull(),
		/** The checked advice, as shown on the Ads page. */
		advice: jsonb("advice").$type<Record<string, unknown>>().notNull(),
		modelId: text("model_id"),
		sentAt: timestamp("sent_at", { withTimezone: true }),
	},
	(t) => [index("ad_advice_org_created_idx").on(t.orgId, t.createdAt)],
);

export type AdAdvice = typeof adAdvice.$inferSelect;
