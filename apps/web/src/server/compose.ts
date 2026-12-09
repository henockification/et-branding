import { contentItem, getDb } from "@et/db";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireModule } from "#/server/modules";
import { isPostingPilot } from "#/server/pilot";
import { loadMetaChannel } from "#/server/social/channels";

/**
 * A post a person writes themselves, on the web, with their own photo or
 * video. Created as a draft so nothing can go out before its file has
 * arrived; the page then approves it for a day, or posts it at once.
 */

export const COMPOSE_CHANNELS = [
	"facebook",
	"instagram",
	"linkedin",
	"tiktok",
] as const;

/** Which channels the app posts to by itself here; the rest go to Telegram. */
export const fetchComposeOptions = createServerFn({ method: "GET" })
	.validator(z.object({ orgId: z.string().uuid() }))
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "content", "read");
		const meta = isPostingPilot(data.orgId)
			? await loadMetaChannel(data.orgId).catch(() => null)
			: null;
		const autoChannels: string[] = meta
			? meta.instagram
				? ["facebook", "instagram"]
				: ["facebook"]
			: [];
		return { canEdit: access.canEdit, autoChannels };
	});

/** Ge'ez script means Amharic; anything else is treated as English. */
function languageOf(text: string): "am" | "en" {
	return /[ሀ-፿]/.test(text) ? "am" : "en";
}

export const createWebPost = createServerFn({ method: "POST" })
	.validator(
		z.object({
			orgId: z.string().uuid(),
			channel: z.enum(COMPOSE_CHANNELS),
			body: z.string().trim().min(1).max(3000),
			format: z.enum(["text", "image", "video"]),
			plannedFor: z
				.string()
				.regex(/^\d{4}-\d{2}-\d{2}$/)
				.optional(),
		}),
	)
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "content", "edit");
		if (data.channel === "instagram" && data.format === "text") {
			throw new Error("Instagram needs a photo or a video.");
		}
		const [item] = await getDb()
			.insert(contentItem)
			.values({
				orgId: data.orgId,
				type: "post",
				origin: "ad_hoc",
				plannedFor: data.plannedFor ?? null,
				channel: data.channel,
				format: data.format,
				language: languageOf(data.body),
				body: data.body,
				status: "draft",
			})
			.returning({ id: contentItem.id });
		if (!item) throw new Error("The post could not be saved.");
		return { itemId: item.id };
	});
