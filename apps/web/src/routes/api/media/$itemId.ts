import { contentItem, eq, getDb } from "@et/db";
import { createFileRoute } from "@tanstack/react-router";
import { readAccess } from "#/server/access";
import { mediaResponse } from "#/server/media";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Media attached to a post, for the content queue.
 *
 * The bucket is private; this is the only way in. Membership is checked
 * against the post's own workspace, and "no such post" and "not yours" give
 * the same 404 so an id is never confirmed to exist.
 *
 * - `?media=<id>` picks one attachment (photo, generated image or video);
 *   without it, the post's picture.
 * - `?version=original|polished` picks a photo's version; without it,
 *   whichever the human chose.
 * - `?download=1` asks the browser to save it.
 */
export const Route = createFileRoute("/api/media/$itemId")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const notFound = () => new Response("Not Found", { status: 404 });

				if (!UUID.test(params.itemId)) return notFound();

				const [item] = await getDb()
					.select({
						orgId: contentItem.orgId,
						media: contentItem.media,
						plannedFor: contentItem.plannedFor,
						channel: contentItem.channel,
					})
					.from(contentItem)
					.where(eq(contentItem.id, params.itemId))
					.limit(1);

				// Access is checked against the post's own workspace.
				if (!item || !(await readAccess(item.orgId, request.headers))) {
					return notFound();
				}

				const search = new URL(request.url).searchParams;
				const wanted = search.get("media");
				const media = wanted
					? item.media?.find((m) => m.id === wanted)
					: (item.media?.find((m) => m.kind === "photo") ??
						item.media?.find((m) => m.kind === "generated"));
				if (!media) return notFound();

				let key: string;
				let extension: string;
				if (media.kind === "photo") {
					const requested = search.get("version");
					const version =
						requested === "original" || requested === "polished"
							? requested
							: media.selected;
					key = version === "original" ? media.originalKey : media.polishedKey;
					extension = "jpg";
				} else {
					key = media.key;
					extension = key.split(".").pop() ?? "bin";
				}

				const download = search.has("download")
					? media.kind === "video" && media.filename
						? media.filename
						: `${item.plannedFor ?? "post"}-${item.channel}.${extension}`
					: undefined;

				return (await mediaResponse(key, request, { download })) ?? notFound();
			},
		},
	},
});
