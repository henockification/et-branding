import {
	boolean,
	index,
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

export const commentPlatform = pgEnum("comment_platform", [
	"facebook",
	"instagram",
	"linkedin",
	"tiktok",
]);

/**
 * What the AI made of a comment:
 * - `answer`: common and answerable from what the brand told us.
 * - `unsure`: a real question it can't answer with confidence.
 * - `sensitive`: complaints, refunds, anger, legal, personal data — a
 *   person decides before anything is said.
 * - `spam`: scams, links, abuse. Hidden.
 * - `no_reply`: nothing to answer (a tag of a friend, a lone emoji).
 */
export const commentCategory = pgEnum("comment_category", [
	"answer",
	"unsure",
	"sensitive",
	"spam",
	"no_reply",
]);

/**
 * - `new`: received, not looked at yet.
 * - `pending`: waiting for a person to approve, edit or ignore the reply.
 * - `held`: answered "we'll get back to you"; a person still owes the answer.
 * - `replied`: a reply went out (by the AI or a person).
 * - `hidden`: spam, hidden from the public.
 * - `ignored`: a person decided it needs nothing, or nothing was needed.
 * - `failed`: the platform refused the reply; `error` says why.
 */
export const commentStatus = pgEnum("comment_status", [
	"new",
	"pending",
	"held",
	"replied",
	"hidden",
	"ignored",
	"failed",
]);

/** A comment someone left on a workspace's post, and what was done about it. */
export const socialComment = pgTable(
	"social_comments",
	{
		...baseColumns,
		orgId: uuid("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		integrationId: uuid("integration_id").references(() => integration.id, {
			onDelete: "set null",
		}),
		platform: commentPlatform("platform").notNull(),
		/** The platform's id for the comment. */
		externalId: text("external_id").notNull(),
		/** The post it is on, and our own post when Post Brain published it. */
		postExternalId: text("post_external_id"),
		contentItemId: uuid("content_item_id").references(() => contentItem.id, {
			onDelete: "set null",
		}),
		/** Set when it answers another comment. */
		parentExternalId: text("parent_external_id"),
		authorId: text("author_id"),
		authorName: text("author_name"),
		message: text("message").notNull(),
		commentedAt: timestamp("commented_at", { withTimezone: true }),
		category: commentCategory("category"),
		/** One line on why it was sorted that way, for the person reviewing. */
		reason: text("reason"),
		/** The reply the AI suggests, waiting for a person. */
		draftReply: text("draft_reply"),
		/** The reply that actually went out. */
		reply: text("reply"),
		replyExternalId: text("reply_external_id"),
		/** True when the AI replied without a person. */
		autoReplied: boolean("auto_replied").notNull().default(false),
		status: commentStatus("status").notNull().default("new"),
		repliedAt: timestamp("replied_at", { withTimezone: true }),
		reviewedBy: uuid("reviewed_by").references(() => orgMember.id, {
			onDelete: "set null",
		}),
		error: text("error"),
	},
	(table) => [
		uniqueIndex("social_comments_platform_external_key").on(
			table.platform,
			table.externalId,
		),
		index("social_comments_org_status_idx").on(table.orgId, table.status),
		index("social_comments_org_created_idx").on(table.orgId, table.createdAt),
	],
);

export type SocialComment = typeof socialComment.$inferSelect;
