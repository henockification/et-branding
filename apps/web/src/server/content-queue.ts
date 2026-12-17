import { type VisualBrief, visualBriefSchema } from "@et/core";
import {
	and,
	brandDocument,
	contentItem,
	desc,
	eq,
	getDb,
	inArray,
	organization,
	orgMember,
	postPublication,
	sql,
} from "@et/db";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { fail } from "#/server/errors";
import { readModuleAccess, requireModule } from "#/server/modules";
import { isPostingPilot } from "#/server/pilot";
import { spreadBody, spreadDecision } from "#/server/post-groups";
import { autoChannels } from "#/server/social/auto-channels";
import { afterApproval, settlePublications } from "#/server/social/publish";

const STATUSES = ["draft", "approved", "rejected", "published"] as const;
const ORIGINS = ["ad_hoc", "weekly_plan"] as const;
export type ContentStatus = (typeof STATUSES)[number];
export type ContentOrigin = (typeof ORIGINS)[number];

/** One page of history. Long enough to judge a trend, short enough to load. */
const PAGE_SIZE = 50;

export const fetchContentQueue = createServerFn({ method: "GET" })
	.validator(
		z.object({
			orgId: z.string().uuid(),
			status: z.enum(STATUSES).optional(),
			origin: z.enum(ORIGINS).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const access = (await readModuleAccess(data.orgId, "content"))?.access;
		if (!access) return { found: false } as const;

		const db = getDb();

		const [org] = await db
			.select({ name: organization.name })
			.from(organization)
			.where(eq(organization.id, data.orgId))
			.limit(1);

		if (!org) return { found: false } as const;

		const items = await db
			.select({
				id: contentItem.id,
				body: contentItem.body,
				media: contentItem.media,
				format: contentItem.format,
				visualBrief: contentItem.visualBrief,
				origin: contentItem.origin,
				plannedFor: contentItem.plannedFor,
				angle: contentItem.angle,
				originalBody: contentItem.originalBody,
				status: contentItem.status,
				channel: contentItem.channel,
				groupId: contentItem.groupId,
				language: contentItem.language,
				feedback: contentItem.feedback,
				createdAt: contentItem.createdAt,
				reviewedAt: contentItem.reviewedAt,
				reviewedBy: orgMember.displayName,
			})
			.from(contentItem)
			.leftJoin(orgMember, eq(orgMember.id, contentItem.reviewedBy))
			.where(
				and(
					eq(contentItem.orgId, data.orgId),
					...(data.status ? [eq(contentItem.status, data.status)] : []),
					...(data.origin ? [eq(contentItem.origin, data.origin)] : []),
				),
			)
			.orderBy(desc(contentItem.createdAt))
			.limit(PAGE_SIZE);

		// Instagram videos still processing are finished here, on demand,
		// rather than by a timer that keeps the database awake.
		const pilot = isPostingPilot(data.orgId);
		if (pilot) {
			await settlePublications(data.orgId).catch((error) => {
				console.error("content queue: settling publications failed", error);
			});
		}
		const publications =
			pilot && items.length > 0
				? await db
						.select({
							contentItemId: postPublication.contentItemId,
							target: postPublication.target,
							status: postPublication.status,
							permalink: postPublication.permalink,
							error: postPublication.error,
							publishedAt: postPublication.publishedAt,
						})
						.from(postPublication)
						.where(
							inArray(
								postPublication.contentItemId,
								items.map((item) => item.id),
							),
						)
				: [];

		const channels = await autoChannels(data.orgId);

		const counts = await db
			.select({
				status: contentItem.status,
				// A post on several channels counts once.
				count: sql<number>`count(distinct coalesce(${contentItem.groupId}, ${contentItem.id}))::int`,
			})
			.from(contentItem)
			.where(eq(contentItem.orgId, data.orgId))
			.groupBy(contentItem.status);

		const originCounts = await db
			.select({
				origin: contentItem.origin,
				// A post on several channels counts once.
				count: sql<number>`count(distinct coalesce(${contentItem.groupId}, ${contentItem.id}))::int`,
			})
			.from(contentItem)
			.where(eq(contentItem.orgId, data.orgId))
			.groupBy(contentItem.origin);

		/**
		 * What the next draft will actually learn from.
		 *
		 * Shown because the caps are not obvious from the list: an explained
		 * rejection teaches, an unexplained one does not, and seeing the four
		 * numbers is the quickest way to understand why drafts are or are not
		 * improving.
		 */
		const [learning] = await db
			.select({
				pastPosts: sql<number>`(select count(*)::int from ${brandDocument} where ${brandDocument.orgId} = ${data.orgId} and ${brandDocument.kind} = 'past_post')`,
				approved: sql<number>`(select count(*)::int from ${contentItem} where ${contentItem.orgId} = ${data.orgId} and ${contentItem.status} = 'approved' and ${contentItem.originalBody} is null)`,
				corrections: sql<number>`(select count(*)::int from ${contentItem} where ${contentItem.orgId} = ${data.orgId} and ${contentItem.originalBody} is not null)`,
				explainedRejections: sql<number>`(select count(*)::int from ${contentItem} where ${contentItem.orgId} = ${data.orgId} and ${contentItem.status} = 'rejected' and ${contentItem.feedback} is not null)`,
				silentRejections: sql<number>`(select count(*)::int from ${contentItem} where ${contentItem.orgId} = ${data.orgId} and ${contentItem.status} = 'rejected' and ${contentItem.feedback} is null)`,
			})
			.from(sql`(select 1) as one`);

		return {
			found: true as const,
			orgName: org.name,
			canEdit: access.canEdit,
			/** Automatic posting is on: show "Post now" and what went out. */
			publishing: pilot,
			/** Channels the app posts to by itself here; the rest go to Telegram. */
			autoChannels: channels,
			items: items.map((item) => ({
				...item,
				publications: publications
					.filter((p) => p.contentItemId === item.id)
					.map(({ contentItemId: _, ...p }) => p),
				visualBrief: (visualBriefSchema.safeParse(item.visualBrief).data ??
					null) as VisualBrief | null,
			})),
			counts: Object.fromEntries(
				counts.map((c) => [c.status, c.count]),
			) as Partial<Record<ContentStatus, number>>,
			originCounts: Object.fromEntries(
				originCounts.map((c) => [c.origin, c.count]),
			) as Partial<Record<ContentOrigin, number>>,
			learning: learning ?? {
				pastPosts: 0,
				approved: 0,
				corrections: 0,
				explainedRejections: 0,
				silentRejections: 0,
			},
		};
	});

/** Same bounds as a correction sent from Telegram. */
const MIN_EDIT_LENGTH = 10;
const MAX_EDIT_LENGTH = 3000;

const itemSchema = z.object({
	orgId: z.string().uuid(),
	itemId: z.string().uuid(),
});

/**
 * Approve or reject a draft from the web.
 *
 * Writes exactly what the Telegram buttons write — status, who, when, and an
 * optional reason — because these rows are what the agents learn from, and a
 * decision made on the web must teach the same lesson as one made in the chat.
 *
 * Only an undecided draft can be decided, so a web click and a Telegram tap
 * landing together cannot both win.
 */
export const decideDraft = createServerFn({ method: "POST" })
	.validator(
		itemSchema.extend({
			decision: z.enum(["approved", "rejected"]),
			reason: z.string().trim().max(1000).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "content", "edit");

		const [decided] = await getDb()
			.update(contentItem)
			.set({
				status: data.decision,
				reviewedBy: access.memberId,
				reviewedAt: new Date(),
				// A reason is only kept for a rejection, where it teaches something.
				...(data.decision === "rejected" && data.reason
					? { feedback: data.reason }
					: {}),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(contentItem.id, data.itemId),
					eq(contentItem.orgId, data.orgId),
					eq(contentItem.status, "draft"),
				),
			)
			.returning({ id: contentItem.id });

		if (!decided) {
			fail("That draft was already decided.", 409);
		}
		if (data.decision === "approved") await afterApproval(data.itemId);
		await spreadDecision(data.itemId, {
			status: data.decision,
			reviewedBy: access.memberId,
		});

		return { status: data.decision };
	});

/**
 * Save a human's version of a draft, approving it in the same act.
 *
 * Keeps the agent's first attempt in `originalBody`: the pair — what the agent
 * wrote and what a person changed it to — is the strongest signal the agents
 * get, exactly as with an edit sent from Telegram.
 */
export const editDraft = createServerFn({ method: "POST" })
	.validator(
		itemSchema.extend({
			body: z.string().trim().min(MIN_EDIT_LENGTH).max(MAX_EDIT_LENGTH),
		}),
	)
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "content", "edit");
		const db = getDb();

		const [item] = await db
			.select({
				body: contentItem.body,
				originalBody: contentItem.originalBody,
				status: contentItem.status,
			})
			.from(contentItem)
			.where(
				and(eq(contentItem.id, data.itemId), eq(contentItem.orgId, data.orgId)),
			)
			.limit(1);

		if (!item) fail("Not found.", 404);

		if (item.status === "published") {
			fail("That post is already out.", 409);
		}

		if (item.body.trim() === data.body) return { status: item.status };

		await db
			.update(contentItem)
			.set({
				body: data.body,
				status: "approved",
				originalBody: item.originalBody ?? item.body,
				reviewedBy: access.memberId,
				reviewedAt: new Date(),
				updatedAt: new Date(),
			})
			.where(eq(contentItem.id, data.itemId));
		await afterApproval(data.itemId);
		await spreadBody(data.itemId, item.body, data.body, true);
		await spreadDecision(data.itemId, {
			status: "approved",
			reviewedBy: access.memberId,
		});

		return { status: "approved" as const };
	});
