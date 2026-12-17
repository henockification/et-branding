import { draftPost } from "@et/agents";
import {
	agentRun,
	and,
	brandProfile,
	contentItem,
	eq,
	getDb,
	inArray,
} from "@et/db";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { fail } from "#/server/errors";
import { hasModule, requireModule } from "#/server/modules";
import { autoChannels } from "#/server/social/auto-channels";
import { handOverNow } from "#/server/social/publish";
import { loadBrandContext } from "#/server/telegram/context";

/**
 * A post a person makes on the web: their own words and file, or a caption
 * and picture made for them from their thoughts, as the bot does. Saved as a
 * draft so nothing can go out before its file has arrived; the page then
 * approves it for a day, or posts it at once.
 */

export const COMPOSE_CHANNELS = [
	"facebook",
	"instagram",
	"linkedin",
	"tiktok",
] as const;

const MAX_BODY = 3000;

export const fetchComposeOptions = createServerFn({ method: "GET" })
	.validator(z.object({ orgId: z.string().uuid() }))
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "content", "read");
		const [channels, profile, studio] = await Promise.all([
			autoChannels(data.orgId),
			getDb()
				.select({ id: brandProfile.id })
				.from(brandProfile)
				.where(eq(brandProfile.orgId, data.orgId))
				.limit(1),
			hasModule(data.orgId, "marketing"),
		]);
		return {
			canEdit: access.canEdit,
			autoChannels: channels,
			/** A brand profile exists, so there is a voice to write in. */
			canWrite: profile.length > 0,
			/** Marketing Studio is on, so pictures can be made. */
			canImagine: studio,
		};
	});

/** Ge'ez script means Amharic; anything else is treated as English. */
function languageOf(text: string): "am" | "en" {
	return /[ሀ-፿]/.test(text) ? "am" : "en";
}

const CHANNEL_NAMES: Record<(typeof COMPOSE_CHANNELS)[number], string> = {
	facebook: "Facebook",
	instagram: "Instagram",
	linkedin: "LinkedIn",
	tiktok: "TikTok",
};

/**
 * Writes a caption from a person's thoughts, in the brand's voice — the same
 * writer the bot uses. Nothing is saved as a post: the text comes back to
 * the form for them to change before anything goes anywhere.
 */
export const writeCaption = createServerFn({ method: "POST" })
	.validator(
		z.object({
			orgId: z.string().uuid(),
			channel: z.enum(COMPOSE_CHANNELS),
			thoughts: z.string().trim().min(3).max(2000),
		}),
	)
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "content", "edit");
		const loaded = await loadBrandContext(data.orgId);
		if (!loaded) {
			fail(
				"This workspace has no brand profile yet, so there's no voice to write in.",
				409,
			);
		}

		const db = getDb();
		const [run] = await db
			.insert(agentRun)
			.values({
				orgId: data.orgId,
				agent: "content",
				input: { brief: data.thoughts, source: "web", ...loaded.counts },
				status: "running",
			})
			.returning({ id: agentRun.id });

		try {
			const draft = await draftPost({
				brand: loaded.brand,
				brief: `${data.thoughts}\n\n(This is for ${CHANNEL_NAMES[data.channel]}.)`,
			});
			const body = draft.output.slice(0, MAX_BODY);
			if (run) {
				await db
					.update(agentRun)
					.set({
						status: "succeeded",
						modelId: draft.modelId,
						output: { body },
						inputTokens: draft.cost.inputTokens,
						outputTokens: draft.cost.outputTokens,
						usd: draft.cost.usd.toFixed(6),
						finishedAt: new Date(),
						updatedAt: new Date(),
					})
					.where(eq(agentRun.id, run.id));
			}
			return { body };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (run) {
				await db
					.update(agentRun)
					.set({
						status: "failed",
						error: message.slice(0, 500),
						finishedAt: new Date(),
						updatedAt: new Date(),
					})
					.where(eq(agentRun.id, run.id));
			}
			console.error("writeCaption failed", error);
			fail("Couldn't write that one. Try again in a moment.", 502);
		}
	});

/**
 * Creates the post, or updates the one this form already saved (a picture
 * made for it, or an upload that failed half way, saves it early).
 */
export const saveWebPost = createServerFn({ method: "POST" })
	.validator(
		z.object({
			orgId: z.string().uuid(),
			itemId: z.string().uuid().optional(),
			channel: z.enum(COMPOSE_CHANNELS),
			body: z.string().trim().max(MAX_BODY),
			/** The caption as the writer made it, kept when a person changed it. */
			drafted: z.string().trim().max(MAX_BODY).optional(),
			format: z.enum(["text", "image", "video"]),
			plannedFor: z
				.string()
				.regex(/^\d{4}-\d{2}-\d{2}$/)
				.optional(),
			/** What a picture made for this post should show. */
			imageIdea: z.string().trim().max(1000).optional(),
		}),
	)
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "content", "edit");
		const idea = data.imageIdea || data.body;
		// What the writer made and what a person turned it into is the strongest
		// lesson the agents get — the same pair an edit in Telegram records.
		const originalBody =
			data.drafted && data.drafted !== data.body ? data.drafted : null;
		const fields = {
			channel: data.channel,
			format: data.format,
			// A picture can be made before the caption is written.
			body: data.body || "…",
			language: languageOf(data.body),
			plannedFor: data.plannedFor ?? null,
			originalBody,
			// The image maker reads this; without it, it falls back to the caption.
			...(idea.length >= 3
				? {
						visualBrief: {
							kind: "image" as const,
							concept: `A picture for a social media post about: ${idea}`.slice(
								0,
								600,
							),
						},
					}
				: {}),
			updatedAt: new Date(),
		};

		if (data.itemId) {
			const [updated] = await getDb()
				.update(contentItem)
				.set(fields)
				.where(
					and(
						eq(contentItem.id, data.itemId),
						eq(contentItem.orgId, data.orgId),
						eq(contentItem.status, "draft"),
					),
				)
				.returning({ id: contentItem.id });
			if (!updated) fail("That post was already decided.", 409);
			return { itemId: updated.id };
		}

		const [item] = await getDb()
			.insert(contentItem)
			.values({
				...fields,
				orgId: data.orgId,
				type: "post",
				origin: "ad_hoc",
				status: "draft",
			})
			.returning({ id: contentItem.id });
		if (!item) throw new Error("The post could not be saved.");
		return { itemId: item.id };
	});

/**
 * One post on several channels is one post per channel, so each has its own
 * status, retry and record. They share the same stored file: removing it
 * from one post never deletes it for the others.
 */
export const shareMedia = createServerFn({ method: "POST" })
	.validator(
		z.object({
			orgId: z.string().uuid(),
			fromItemId: z.string().uuid(),
			toItemIds: z.array(z.string().uuid()).min(1).max(6),
		}),
	)
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "content", "edit");
		const db = getDb();
		const [from] = await db
			.select({ media: contentItem.media, format: contentItem.format })
			.from(contentItem)
			.where(
				and(
					eq(contentItem.id, data.fromItemId),
					eq(contentItem.orgId, data.orgId),
				),
			)
			.limit(1);
		if (!from) fail("Not found.", 404);
		await db
			.update(contentItem)
			.set({ media: from.media, format: from.format, updatedAt: new Date() })
			.where(
				and(
					inArray(contentItem.id, data.toItemIds),
					eq(contentItem.orgId, data.orgId),
					eq(contentItem.status, "draft"),
				),
			);
		return { shared: data.toItemIds.length };
	});

/**
 * For a channel the app can't post to: approves the post and sends it to
 * Telegram now, ready to post by hand.
 */
export const sendToTelegramNow = createServerFn({ method: "POST" })
	.validator(z.object({ orgId: z.string().uuid(), itemId: z.string().uuid() }))
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "content", "edit");
		await getDb()
			.update(contentItem)
			.set({
				status: "approved",
				reviewedBy: access.memberId,
				reviewedAt: new Date(),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(contentItem.id, data.itemId),
					eq(contentItem.orgId, data.orgId),
					eq(contentItem.status, "draft"),
				),
			);
		const sent = await handOverNow(data.itemId);
		return { sent };
	});

/**
 * Ties the posts made for each channel into one group, so the Posts page
 * shows them as one. Done after they were sent, so grouping never makes one
 * channel's action spill onto another mid-way.
 */
export const groupPosts = createServerFn({ method: "POST" })
	.validator(
		z.object({
			orgId: z.string().uuid(),
			itemIds: z.array(z.string().uuid()).min(2).max(6),
		}),
	)
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "content", "edit");
		await getDb()
			.update(contentItem)
			.set({ groupId: data.itemIds[0] })
			.where(
				and(
					inArray(contentItem.id, data.itemIds),
					eq(contentItem.orgId, data.orgId),
				),
			);
		return { grouped: data.itemIds.length };
	});
