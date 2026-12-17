import { resolveReplies } from "@et/core";
import {
	and,
	desc,
	eq,
	getDb,
	inArray,
	integration,
	type SocialComment,
	socialComment,
	sql,
} from "@et/db";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { loadBrandKit } from "#/server/brand-kit-store";
import {
	closeComment,
	loadComment,
	type Platform,
	replyAsPerson,
} from "#/server/comments";
import { fail } from "#/server/errors";
import { requireModule } from "#/server/modules";
import { isPostingPilot } from "#/server/pilot";
import { loadMetaChannel } from "#/server/social/channels";
import { setCommentHidden } from "#/server/social/meta";

/**
 * The Comments inbox's server functions. Kept apart from `comments.ts`, whose
 * webhook and Telegram code must never reach the browser bundle.
 */
const VIEWS = ["needs", "answered", "hidden", "all"] as const;
export type CommentView = (typeof VIEWS)[number];

const VIEW_STATUSES: Record<CommentView, SocialComment["status"][] | null> = {
	needs: ["pending", "held", "failed", "new"],
	answered: ["replied"],
	hidden: ["hidden", "ignored"],
	all: null,
};

export const fetchComments = createServerFn({ method: "GET" })
	.validator(
		z.object({ orgId: z.string().uuid(), view: z.enum(VIEWS).optional() }),
	)
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "content", "read");
		const view = data.view ?? "needs";
		const statuses = VIEW_STATUSES[view];
		const db = getDb();
		const [rows, counts, kit, channel] = await Promise.all([
			db
				.select()
				.from(socialComment)
				.where(
					and(
						eq(socialComment.orgId, data.orgId),
						...(statuses ? [inArray(socialComment.status, statuses)] : []),
					),
				)
				.orderBy(desc(socialComment.createdAt))
				.limit(100),
			db
				.select({
					status: socialComment.status,
					count: sql<number>`count(*)::int`,
				})
				.from(socialComment)
				.where(eq(socialComment.orgId, data.orgId))
				.groupBy(socialComment.status),
			loadBrandKit(data.orgId),
			db
				.select({ metadata: integration.metadata })
				.from(integration)
				.where(
					and(
						eq(integration.orgId, data.orgId),
						eq(integration.provider, "meta"),
						sql`${integration.metadata}->>'kind' = 'page'`,
					),
				)
				.limit(1),
		]);
		const count = (list: SocialComment["status"][]) =>
			counts
				.filter((c) => list.includes(c.status))
				.reduce((sum, c) => sum + c.count, 0);
		return {
			canEdit: access.canEdit,
			mode: resolveReplies(kit.posting.replies).mode,
			pilot: isPostingPilot(data.orgId),
			connected: channel.length > 0,
			commentsReady: channel[0]?.metadata?.commentsReady === true,
			counts: {
				needs: count(["pending", "held", "failed", "new"]),
				answered: count(["replied"]),
				hidden: count(["hidden", "ignored"]),
			},
			comments: rows.map((row) => ({
				id: row.id,
				platform: row.platform,
				authorName: row.authorName,
				message: row.message,
				category: row.category,
				reason: row.reason,
				draftReply: row.draftReply,
				reply: row.reply,
				autoReplied: row.autoReplied,
				status: row.status,
				error: row.error,
				createdAt: row.createdAt.toISOString(),
				repliedAt: row.repliedAt?.toISOString() ?? null,
				contentItemId: row.contentItemId,
			})),
		};
	});

const commentSchema = z.object({
	orgId: z.string().uuid(),
	commentId: z.string().uuid(),
});

export const sendCommentReply = createServerFn({ method: "POST" })
	.validator(
		commentSchema.extend({ message: z.string().trim().min(1).max(1000) }),
	)
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "content", "edit");
		const outcome = await replyAsPerson({
			orgId: data.orgId,
			commentRef: data.commentId,
			message: data.message,
			memberId: access.memberId,
		});
		if (!outcome.ok) fail(outcome.error, 409);
		return { sent: true };
	});

export const leaveComment = createServerFn({ method: "POST" })
	.validator(commentSchema)
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "content", "edit");
		await closeComment({
			orgId: data.orgId,
			commentRef: data.commentId,
			memberId: access.memberId,
		});
		return { closed: true };
	});

/** Shows a hidden comment again; it was not spam after all. */
export const unhideComment = createServerFn({ method: "POST" })
	.validator(commentSchema)
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "content", "edit");
		const row = await loadComment(data.orgId, data.commentId);
		if (!row || row.status !== "hidden")
			fail("That comment isn't hidden.", 409);
		const channel = await loadMetaChannel(data.orgId);
		if (!channel) fail("Facebook isn't connected any more.", 409);
		await setCommentHidden({
			platform: row.platform as Platform,
			commentId: row.externalId,
			hidden: false,
			pageToken: channel.pageToken,
		}).catch((error: unknown) =>
			fail(error instanceof Error ? error.message : "Meta refused.", 502),
		);
		await getDb()
			.update(socialComment)
			.set({
				status: "pending",
				reviewedBy: access.memberId,
				updatedAt: new Date(),
			})
			.where(eq(socialComment.id, row.id));
		return { unhidden: true };
	});
