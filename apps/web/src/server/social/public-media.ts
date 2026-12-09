import type { ContentMedia } from "@et/db";
import { appOrigin, signToken } from "#/server/social/secrets";

/**
 * Links a platform can download a post's file from.
 *
 * The bucket is private and platforms cannot sign in, so each publish gets
 * a signed link to one object that stops working after a few hours: long
 * enough for Instagram to fetch a Reel, short enough that a leaked link is
 * soon useless.
 */

const LINK_TTL_SECONDS = 6 * 60 * 60;

export type PublicMediaClaim = { key: string; as: "jpeg" | "file" };

/** The R2 key of the version a person chose. */
export function mediaKey(media: ContentMedia): string {
	if (media.kind === "photo") {
		return media.selected === "original"
			? media.originalKey
			: media.polishedKey;
	}
	return media.key;
}

export async function publicMediaUrl(media: ContentMedia): Promise<string> {
	const claim: PublicMediaClaim = {
		key: mediaKey(media),
		as: media.kind === "video" ? "file" : "jpeg",
	};
	const token = await signToken("public-media", claim, LINK_TTL_SECONDS);
	// The extension is for platforms that sniff the URL; the route ignores it.
	const extension = media.kind === "video" ? "mp4" : "jpg";
	return `${appOrigin()}/api/public-media/${token}.${extension}`;
}
