import { and, type ContentVideo, contentItem, eq, getDb } from "@et/db";
import { createFileRoute } from "@tanstack/react-router";
import { putMedia } from "#/server/media";
import { readModuleAccess } from "#/server/modules";
import { setPostMedia } from "#/server/telegram/post-media";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Under the free plan's 100 MB request limit, with room for headers. */
const MAX_VIDEO_BYTES = 95 * 1024 * 1024;

const VIDEO_TYPES: Record<string, string> = {
	"video/mp4": "mp4",
	"video/quicktime": "mov",
	"video/webm": "webm",
};

const json = (body: unknown, status = 200) => Response.json(body, { status });

/**
 * Attaches a finished video to a post. The body is the file itself (not a
 * form), streamed straight into R2 so a large video never sits in memory.
 * Headers: `content-type` (the video's type), `content-length`, and
 * `x-filename` (URL-encoded) to offer back on download. `?orgId=` names the
 * workspace.
 */
export const Route = createFileRoute("/api/content/video/$itemId")({
	server: {
		handlers: {
			POST: async ({ request, params }) => {
				const orgId = new URL(request.url).searchParams.get("orgId") ?? "";
				if (!UUID.test(params.itemId) || !UUID.test(orgId)) {
					return json({ error: "Not found." }, 404);
				}

				const allowed = await readModuleAccess(
					orgId,
					"content",
					request.headers,
				);
				if (!allowed) return json({ error: "Not found." }, 404);
				if (!allowed.access.canEdit) {
					return json(
						{ error: "Only an owner or approver can attach videos." },
						403,
					);
				}

				const [item] = await getDb()
					.select({ id: contentItem.id, status: contentItem.status })
					.from(contentItem)
					.where(
						and(
							eq(contentItem.id, params.itemId),
							eq(contentItem.orgId, orgId),
						),
					)
					.limit(1);
				if (!item) return json({ error: "Not found." }, 404);
				if (item.status === "published" || item.status === "rejected") {
					return json({ error: `That post is ${item.status}.` }, 409);
				}

				const mime =
					(request.headers.get("content-type") ?? "")
						.split(";")[0]
						?.trim()
						.toLowerCase() ?? "";
				const extension = VIDEO_TYPES[mime];
				if (!extension) {
					return json({ error: "Upload an MP4, MOV or WebM video." }, 400);
				}
				const length = Number(request.headers.get("content-length"));
				if (!Number.isSafeInteger(length) || length <= 0) {
					return json({ error: "The upload had no size." }, 411);
				}
				if (length > MAX_VIDEO_BYTES) {
					return json(
						{ error: "Videos can be up to 95 MB. Export a smaller file." },
						413,
					);
				}

				const id = crypto.randomUUID();
				const key = `orgs/${orgId}/media/${id}/video.${extension}`;
				const rawName = request.headers.get("x-filename");
				let filename: string | undefined;
				try {
					filename = rawName
						? decodeURIComponent(rawName).slice(0, 200)
						: undefined;
				} catch {
					filename = undefined;
				}

				await putMedia(
					key,
					new Response(request.body, {
						headers: { "content-length": String(length) },
					}),
					mime,
				);

				const video: ContentVideo = {
					kind: "video",
					id,
					key,
					mime,
					bytes: length,
					source: "upload",
					filename,
				};
				await setPostMedia(item.id, video);
				await getDb()
					.update(contentItem)
					.set({ format: "video", updatedAt: new Date() })
					.where(eq(contentItem.id, item.id));

				return json({ mediaId: id });
			},
			GET: async () => new Response("Method Not Allowed", { status: 405 }),
		},
	},
});
