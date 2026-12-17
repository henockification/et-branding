import { POST_FORMATS } from "@et/core";
import {
	and,
	asc,
	type ContentVideo,
	contentItem,
	eq,
	getDb,
	gte,
	lte,
	marketingGeneration,
	sql,
} from "@et/db";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { generatePostImage } from "#/server/content-images";
import { fail } from "#/server/errors";
import { readModuleAccess, requireModule } from "#/server/modules";
import { spreadMedia } from "#/server/post-groups";
import { setPostMedia } from "#/server/telegram/post-media";

/**
 * Post media from the web: make a new picture, switch a post's format,
 * remove media, attach a Marketing Studio promo, and the plan calendar.
 * Video files arrive through `routes/api/content/video.$itemId.ts`.
 */

const itemSchema = z.object({
	orgId: z.string().uuid(),
	itemId: z.string().uuid(),
});

async function openItem(orgId: string, itemId: string) {
	const [item] = await getDb()
		.select({ id: contentItem.id, status: contentItem.status })
		.from(contentItem)
		.where(and(eq(contentItem.id, itemId), eq(contentItem.orgId, orgId)))
		.limit(1);
	if (!item) fail("Not found.", 404);
	if (item.status === "published") fail("That post is already out.", 409);
	return item;
}

/** Makes a new picture now, inside this request, and attaches it. */
export const regeneratePostImage = createServerFn({ method: "POST" })
	.validator(itemSchema)
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "content", "edit");
		await openItem(data.orgId, data.itemId);
		await getDb()
			.update(contentItem)
			.set({ format: "image", updatedAt: new Date() })
			.where(eq(contentItem.id, data.itemId));

		const outcome = await generatePostImage(data.itemId, {
			userId: access.viewer.userId,
			notify: false,
		});
		if (outcome.status !== "done") fail(capitalise(outcome.reason), 409);
		return { generationId: outcome.generationId };
	});

function capitalise(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

export const setPostFormat = createServerFn({ method: "POST" })
	.validator(itemSchema.extend({ format: z.enum(POST_FORMATS) }))
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "content", "edit");
		await openItem(data.orgId, data.itemId);
		await getDb()
			.update(contentItem)
			.set({ format: data.format, updatedAt: new Date() })
			.where(eq(contentItem.id, data.itemId));
		await spreadMedia(data.itemId);
		return { format: data.format };
	});

/** Takes one photo, picture or video off a post. The file stays in storage. */
export const removePostMedia = createServerFn({ method: "POST" })
	.validator(itemSchema.extend({ mediaId: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "content", "edit");
		await openItem(data.orgId, data.itemId);
		await getDb()
			.update(contentItem)
			.set({
				media: sql`(
					select coalesce(jsonb_agg(m), '[]'::jsonb)
					from jsonb_array_elements(coalesce(${contentItem.media}, '[]'::jsonb)) m
					where m->>'id' <> ${data.mediaId}
				)`,
				updatedAt: new Date(),
			})
			.where(eq(contentItem.id, data.itemId));
		await spreadMedia(data.itemId);
		return { removed: true };
	});

/** "Mark as posted" from the web, as the Telegram button does. */
export const markPostedWeb = createServerFn({ method: "POST" })
	.validator(itemSchema)
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "content", "edit");
		const [updated] = await getDb()
			.update(contentItem)
			.set({
				status: "published",
				publishedAt: new Date(),
				reviewedBy: sql`coalesce(${contentItem.reviewedBy}, ${access.memberId}::uuid)`,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(contentItem.id, data.itemId),
					eq(contentItem.orgId, data.orgId),
					eq(contentItem.status, "approved"),
				),
			)
			.returning({ id: contentItem.id });
		if (!updated) fail("Only an approved post can be marked as posted.", 409);
		return { status: "published" as const };
	});

/**
 * Puts a finished Marketing Studio promo on a post. The post points at the
 * promo's own file — no copy — so deleting the product later removes it.
 */
export const attachPromoToPost = createServerFn({ method: "POST" })
	.validator(itemSchema.extend({ generationId: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "content", "edit");
		await requireModule(data.orgId, "marketing", "edit");
		await openItem(data.orgId, data.itemId);

		const [promo] = await getDb()
			.select({
				id: marketingGeneration.id,
				kind: marketingGeneration.kind,
				status: marketingGeneration.status,
				outputKey: marketingGeneration.outputKey,
				outputMime: marketingGeneration.outputMime,
			})
			.from(marketingGeneration)
			.where(
				and(
					eq(marketingGeneration.id, data.generationId),
					eq(marketingGeneration.orgId, data.orgId),
				),
			)
			.limit(1);
		if (!promo || promo.status !== "completed" || !promo.outputKey) {
			fail("That promo isn't finished.", 409);
		}

		const mime = promo.outputMime ?? "application/octet-stream";
		if (promo.kind === "image") {
			await setPostMedia(
				data.itemId,
				{
					kind: "generated",
					id: crypto.randomUUID(),
					key: promo.outputKey,
					mime,
					generationId: promo.id,
				},
				"image",
			);
		} else {
			const video: ContentVideo = {
				kind: "video",
				id: crypto.randomUUID(),
				key: promo.outputKey,
				mime,
				bytes: 0,
				source: "marketing",
				generationId: promo.id,
			};
			await setPostMedia(data.itemId, video, "video");
		}
		await getDb()
			.update(contentItem)
			.set({
				format: promo.kind === "image" ? "image" : "video",
				updatedAt: new Date(),
			})
			.where(eq(contentItem.id, data.itemId));
		return { attached: true };
	});

/** Upcoming posts a promo could go on, for the "Attach to post" picker. */
export const fetchAttachablePosts = createServerFn({ method: "GET" })
	.validator(z.object({ orgId: z.string().uuid() }))
	.handler(async ({ data }) => {
		const allowed = await readModuleAccess(data.orgId, "content");
		if (!allowed) return [];
		return getDb()
			.select({
				id: contentItem.id,
				plannedFor: contentItem.plannedFor,
				angle: contentItem.angle,
				format: contentItem.format,
				channel: contentItem.channel,
				status: contentItem.status,
				body: sql<string>`left(${contentItem.body}, 120)`,
			})
			.from(contentItem)
			.where(
				and(
					eq(contentItem.orgId, data.orgId),
					sql`${contentItem.status} in ('draft', 'approved')`,
					sql`(${contentItem.plannedFor} is null or ${contentItem.plannedFor} >= current_date)`,
				),
			)
			.orderBy(sql`${contentItem.plannedFor} asc nulls last`)
			.limit(30);
	});

/** Two weeks of the plan, from this Monday, for the calendar strip. */
export const fetchPlanCalendar = createServerFn({ method: "GET" })
	.validator(z.object({ orgId: z.string().uuid() }))
	.handler(async ({ data }) => {
		const allowed = await readModuleAccess(data.orgId, "content");
		if (!allowed) return { days: [] };

		const today = new Date();
		const monday = new Date(
			Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
		);
		monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
		const end = new Date(monday);
		end.setUTCDate(end.getUTCDate() + 13);
		const iso = (d: Date) => d.toISOString().slice(0, 10);

		const items = await getDb()
			.select({
				id: contentItem.id,
				plannedFor: contentItem.plannedFor,
				angle: contentItem.angle,
				format: contentItem.format,
				channel: contentItem.channel,
				status: contentItem.status,
				media: contentItem.media,
				groupId: contentItem.groupId,
			})
			.from(contentItem)
			.where(
				and(
					eq(contentItem.orgId, data.orgId),
					gte(contentItem.plannedFor, iso(monday)),
					lte(contentItem.plannedFor, iso(end)),
				),
			)
			.orderBy(asc(contentItem.plannedFor));

		const days = Array.from({ length: 14 }, (_, index) => {
			const date = new Date(monday);
			date.setUTCDate(date.getUTCDate() + index);
			const key = iso(date);
			return {
				date: key,
				// One entry per idea: a post on several channels lists them all.
				posts: items
					.filter(
						(item) =>
							item.plannedFor === key &&
							(item.groupId === null || item.groupId === item.id),
					)
					.map(({ media, groupId, ...item }) => ({
						...item,
						channels: groupId
							? items
									.filter((other) => other.groupId === groupId)
									.map((other) => other.channel)
							: [item.channel],
						ready:
							item.status === "approved" &&
							(item.format === "text" ||
								(item.format === "video"
									? (media ?? []).some((m) => m.kind === "video")
									: (media ?? []).some((m) => m.kind !== "video"))),
						needsMedia:
							item.status !== "rejected" &&
							item.status !== "published" &&
							((item.format === "video" &&
								!(media ?? []).some((m) => m.kind === "video")) ||
								(item.format === "image" &&
									!(media ?? []).some((m) => m.kind !== "video"))),
					})),
			};
		});
		return { days };
	});
