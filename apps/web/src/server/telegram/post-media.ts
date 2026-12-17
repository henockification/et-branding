import {
	and,
	type ContentMedia,
	type ContentPhoto,
	type ContentVideo,
	contentItem,
	eq,
	getDb,
	sql,
} from "@et/db";
import { escapeHtml } from "@et/telegram";
import { clearGeneratedImage } from "#/server/content-images";
import { mediaKeys, normalise, putMedia, putPhoto } from "#/server/media";
import { spreadMedia } from "#/server/post-groups";
import { getTelegram, tell } from "#/server/telegram/client";

/**
 * Media people add to a planned post from Telegram, and the buttons on the
 * daily hand-off.
 *
 * Attaching is "reply to the draft with the file": the draft's `Draft:` footer
 * says which post it is, exactly like a reply asking for a rewrite.
 */

/** What Telegram lets a bot download. Bigger videos go through the web upload. */
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;

function matchesItem(idOrRef: string) {
	return idOrRef.length === 36
		? eq(contentItem.id, idOrRef)
		: sql`replace(${contentItem.id}::text, '-', '') like ${`${idOrRef}%`}`;
}

async function findItem(orgId: string, ref: string) {
	const [item] = await getDb()
		.select({
			id: contentItem.id,
			status: contentItem.status,
			plannedFor: contentItem.plannedFor,
			media: contentItem.media,
		})
		.from(contentItem)
		.where(and(eq(contentItem.orgId, orgId), matchesItem(ref)))
		.limit(1);
	return item ?? null;
}

export function dayLabel(plannedFor: string | null): string {
	if (!plannedFor) return "this post";
	return `${new Date(`${plannedFor}T00:00:00Z`).toLocaleDateString("en-GB", {
		weekday: "long",
		timeZone: "UTC",
	})}'s post`;
}

/**
 * Puts media on a post. A video replaces any earlier video; a photo replaces
 * a generated picture (a real photo beats a generated one) and earlier photos.
 */
export async function setPostMedia(
	itemId: string,
	media: ContentMedia,
	/** Set in the same write, so the rest of a group gets both together. */
	format?: "image" | "video",
): Promise<void> {
	const replaces = media.kind === "video" ? ["video"] : ["photo", "generated"];
	await getDb()
		.update(contentItem)
		.set({
			...(format ? { format } : {}),
			media: sql`(
				select coalesce(jsonb_agg(m), '[]'::jsonb)
				from jsonb_array_elements(coalesce(${contentItem.media}, '[]'::jsonb)) m
				where not (m->>'kind' = any(${`{${replaces.join(",")}}`}::text[]))
			) || ${JSON.stringify([media])}::jsonb`,
			updatedAt: new Date(),
		})
		.where(eq(contentItem.id, itemId));
	await spreadMedia(itemId);
}

/** A photo or video sent as a reply to a draft. */
export async function attachReplyMedia(input: {
	orgId: string;
	chatId: number;
	ref: string;
	file:
		| { kind: "photo"; fileId: string; fileSize?: number }
		| {
				kind: "video";
				fileId: string;
				fileSize?: number;
				mime: string;
				filename?: string;
		  };
}): Promise<void> {
	const item = await findItem(input.orgId, input.ref);
	if (!item) {
		await tell(input.chatId, "I can't find that post any more.");
		return;
	}
	if (item.status === "published" || item.status === "rejected") {
		await tell(
			input.chatId,
			`That post is ${item.status}, so I left it as it is.`,
		);
		return;
	}
	if (input.file.fileSize && input.file.fileSize > MAX_DOWNLOAD_BYTES) {
		await tell(
			input.chatId,
			"That file is over 20 MB, more than Telegram lets me download. Upload it on the web instead: Content → the post → Attach video.",
		);
		return;
	}

	const telegram = getTelegram();
	const bytes = await telegram.downloadFile(input.file.fileId);
	const id = crypto.randomUUID();

	if (input.file.kind === "photo") {
		const keys = mediaKeys(input.orgId, id);
		const { jpeg } = await normalise(bytes);
		// No polish: a photo someone chose for a planned post goes as sent.
		await putPhoto(keys.original, jpeg);
		await putPhoto(keys.polished, jpeg);
		const photo: ContentPhoto = {
			kind: "photo",
			id,
			originalKey: keys.original,
			polishedKey: keys.polished,
			selected: "original",
			adjustments: {},
			description: "",
		};
		await setPostMedia(item.id, photo);
	} else {
		const extension = input.file.mime === "video/quicktime" ? "mov" : "mp4";
		const key = `orgs/${input.orgId}/media/${id}/video.${extension}`;
		await putMedia(key, bytes, input.file.mime);
		const video: ContentVideo = {
			kind: "video",
			id,
			key,
			mime: input.file.mime,
			bytes: bytes.byteLength,
			source: "upload",
			filename: input.file.filename,
		};
		await setPostMedia(item.id, video);
	}

	await tell(
		input.chatId,
		`${input.file.kind === "photo" ? "📎 Photo" : "🎬 Video"} attached to ${escapeHtml(dayLabel(item.plannedFor))}.${item.status === "draft" ? " Approve the text when you're happy." : ""}`,
	);
}

/** "✅ Posted" on today's hand-off. */
export async function markPosted(input: {
	orgId: string;
	itemId: string;
	memberId: string;
}): Promise<"ok" | "already" | "not_approved"> {
	const [updated] = await getDb()
		.update(contentItem)
		.set({
			status: "published",
			publishedAt: new Date(),
			reviewedBy: sql`coalesce(${contentItem.reviewedBy}, ${input.memberId}::uuid)`,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(contentItem.id, input.itemId),
				eq(contentItem.orgId, input.orgId),
				sql`${contentItem.status} in ('approved', 'draft')`,
			),
		)
		.returning({ id: contentItem.id });
	if (updated) return "ok";

	const item = await findItem(input.orgId, input.itemId);
	return item?.status === "published" ? "already" : "not_approved";
}

/** "🔁 New image": drop the picture; the scheduler makes another in minutes. */
export async function requestNewImage(input: {
	orgId: string;
	itemId: string;
}): Promise<"ok" | "gone" | "closed"> {
	const item = await findItem(input.orgId, input.itemId);
	if (!item) return "gone";
	if (item.status === "published" || item.status === "rejected") {
		return "closed";
	}
	await clearGeneratedImage(item.id);
	// Make sure the scheduler sees an image post, even one planned as text.
	await getDb()
		.update(contentItem)
		.set({ format: "image", updatedAt: new Date() })
		.where(eq(contentItem.id, item.id));
	return "ok";
}
