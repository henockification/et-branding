import { and, type ContentPhoto, contentItem, eq, getDb } from "@et/db";
import { createFileRoute } from "@tanstack/react-router";
import { mediaKeys, normalise, putPhoto } from "#/server/media";
import { readModuleAccess } from "#/server/modules";
import { setPostMedia } from "#/server/telegram/post-media";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Phone photos are a few MB; this leaves room for a large camera file. */
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

const IMAGE_TYPES = new Set([
	"image/jpeg",
	"image/png",
	"image/webp",
	"image/heic",
	"image/heif",
	"image/gif",
]);

const json = (body: unknown, status = 200) => Response.json(body, { status });

/**
 * Puts a person's own photo on a post, as it is: re-encoded to a JPEG of at
 * most 2048 px so every platform accepts it, but not polished — what they
 * chose is what goes out. The body is the file itself; `?orgId=` names the
 * workspace.
 */
export const Route = createFileRoute("/api/content/image/$itemId")({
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
						{ error: "Only an owner or approver can add photos." },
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
				if (!IMAGE_TYPES.has(mime)) {
					return json(
						{ error: "Upload a JPEG, PNG, WebP or HEIC photo." },
						400,
					);
				}
				const length = Number(request.headers.get("content-length"));
				if (Number.isSafeInteger(length) && length > MAX_IMAGE_BYTES) {
					return json({ error: "Photos can be up to 25 MB." }, 413);
				}

				const bytes = new Uint8Array(await request.arrayBuffer());
				if (bytes.byteLength === 0) {
					return json({ error: "The upload was empty." }, 400);
				}
				if (bytes.byteLength > MAX_IMAGE_BYTES) {
					return json({ error: "Photos can be up to 25 MB." }, 413);
				}

				let jpeg: Uint8Array<ArrayBuffer>;
				try {
					jpeg = (await normalise(bytes)).jpeg;
				} catch {
					return json({ error: "That file isn't a photo I can read." }, 400);
				}

				const id = crypto.randomUUID();
				const { original } = mediaKeys(orgId, id);
				await putPhoto(original, jpeg);

				// One file, chosen as is: both versions point at it.
				const photo: ContentPhoto = {
					kind: "photo",
					id,
					originalKey: original,
					polishedKey: original,
					selected: "original",
					adjustments: {},
					description: "",
				};
				await setPostMedia(item.id, photo);
				await getDb()
					.update(contentItem)
					.set({ format: "image", updatedAt: new Date() })
					.where(eq(contentItem.id, item.id));

				return json({ mediaId: id });
			},
			GET: async () => new Response("Method Not Allowed", { status: 405 }),
		},
	},
});
