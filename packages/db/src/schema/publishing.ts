import {
	index,
	integer,
	pgEnum,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { contentItem } from "./content.ts";
import { integration } from "./integrations.ts";
import { organization } from "./organizations.ts";
import { baseColumns } from "./shared.ts";

/** Where a post can be published by the app itself. */
export const publicationTarget = pgEnum("publication_target", [
	"facebook",
	"instagram",
	"linkedin",
	"tiktok",
]);

/**
 * - `publishing`: handed to the platform, not confirmed yet (an Instagram
 *   video can take minutes to process).
 * - `published`: live; `permalink` points at it.
 * - `failed`: the platform refused or never finished; `error` says why, in
 *   words a client can read.
 */
export const publicationStatus = pgEnum("publication_status", [
	"publishing",
	"published",
	"failed",
]);

/**
 * One attempt to put one post on one platform, and what came of it.
 *
 * A post is only ever published after a human approved it; this table is the
 * record of the app doing the posting. One row per post and platform: a retry
 * reuses the row, so "was this posted to Instagram?" has one answer.
 */
export const postPublication = pgTable(
	"post_publications",
	{
		...baseColumns,
		orgId: uuid("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		contentItemId: uuid("content_item_id")
			.notNull()
			.references(() => contentItem.id, { onDelete: "cascade" }),
		/** The connected page or account it went through. */
		integrationId: uuid("integration_id").references(() => integration.id, {
			onDelete: "set null",
		}),
		target: publicationTarget("target").notNull(),
		status: publicationStatus("status").notNull(),
		/** The platform's id for the live post. */
		externalId: text("external_id"),
		/** Instagram's media container, while it is still processing. */
		containerId: text("container_id"),
		permalink: text("permalink"),
		error: text("error"),
		attempts: integer("attempts").notNull().default(0),
		attemptedAt: timestamp("attempted_at", { withTimezone: true }),
		publishedAt: timestamp("published_at", { withTimezone: true }),
	},
	(table) => [
		index("post_publications_org_id_idx").on(table.orgId),
		uniqueIndex("post_publications_item_target_key").on(
			table.contentItemId,
			table.target,
		),
	],
);

export type PostPublication = typeof postPublication.$inferSelect;
