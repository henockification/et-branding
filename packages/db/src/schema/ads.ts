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
import { contentItem } from "./content.ts";
import { integration } from "./integrations.ts";
import { organization, orgMember } from "./organizations.ts";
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
 * How long a row's numbers cover. Recent results are kept per day; older
 * history, read once when an account connects, is kept per month (or the
 * part of a month before the daily rows begin), so a year of history stays
 * small. The two never overlap.
 */
export const adPeriod = pgEnum("ad_period", ["day", "month"]);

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
		/** The first day the row covers. */
		day: date("day", { mode: "string" }).notNull(),
		period: adPeriod("period").notNull().default("day"),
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
			t.period,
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

/** What a boost asks Meta to get more of. */
export const boostObjective = pgEnum("boost_objective", [
	"reach",
	"engagement",
]);

/**
 * - `proposed`: prepared by an approver, waiting for the owner to launch.
 * - `launching`: being created on the platform.
 * - `active`: running (or in the platform's ad review).
 * - `paused`: stopped by a person; can be resumed until its end date.
 * - `finished`: past its end date.
 * - `failed`: the platform refused; `error` says why.
 * - `discarded`: a proposal the owner turned down.
 */
export const boostStatus = pgEnum("boost_status", [
	"proposed",
	"launching",
	"active",
	"paused",
	"finished",
	"failed",
	"discarded",
]);

/**
 * A published post promoted with money from the workspace's own ad account.
 * Post Brain never holds or charges money: the platform bills the card on
 * the client's ad account. Every boost has an end date and counts against
 * the workspace's monthly boost cap.
 */
export const adBoost = pgTable(
	"ad_boosts",
	{
		...baseColumns,
		orgId: uuid("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		platform: adPlatform("platform").notNull(),
		accountId: text("account_id").notNull(),
		contentItemId: uuid("content_item_id").references(() => contentItem.id, {
			onDelete: "set null",
		}),
		/** Which copy of the post is promoted: `facebook` or `instagram`. */
		postTarget: text("post_target").notNull(),
		/** The platform's id for that post. */
		postExternalId: text("post_external_id").notNull(),
		objective: boostObjective("objective").notNull(),
		/** In the ad account's currency, major units (e.g. 500 = 500 ETB). */
		dailyBudget: doublePrecision("daily_budget").notNull(),
		currency: text("currency").notNull(),
		startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
		endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
		/** dailyBudget × days: the most it can cost, counted against the cap. */
		maxSpend: doublePrecision("max_spend").notNull(),
		/** Ages, genders, countries, platforms, Advantage+ on or off. */
		audience: jsonb("audience").$type<Record<string, unknown>>().notNull(),
		status: boostStatus("status").notNull().default("proposed"),
		/** Meta's own delivery status, e.g. ACTIVE, IN_PROCESS, DISAPPROVED. */
		platformStatus: text("platform_status"),
		campaignId: text("campaign_id"),
		adSetId: text("ad_set_id"),
		creativeId: text("creative_id"),
		adId: text("ad_id"),
		error: text("error"),
		proposedBy: uuid("proposed_by").references(() => orgMember.id, {
			onDelete: "set null",
		}),
		launchedBy: uuid("launched_by").references(() => orgMember.id, {
			onDelete: "set null",
		}),
		launchedAt: timestamp("launched_at", { withTimezone: true }),
	},
	(t) => [index("ad_boosts_org_created_idx").on(t.orgId, t.createdAt)],
);

export type AdBoost = typeof adBoost.$inferSelect;
