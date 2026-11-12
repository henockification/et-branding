import { brandAsset, eq, getDb } from "@et/db";
import { createFileRoute } from "@tanstack/react-router";
import { readAccess } from "#/server/access";
import { assetUrl } from "#/server/brand-kit-store";
import { brandKeys, normalise, normaliseLogo, putMedia } from "#/server/media";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_FILES = 12;
const MAX_BYTES = 20 * 1024 * 1024;
/** Enough for a library; more only makes choosing references noisy. */
const MAX_LIBRARY = 60;

const KINDS = ["logo", "photo", "pattern"] as const;
type Kind = (typeof KINDS)[number];

const json = (body: unknown, status = 200) => Response.json(body, { status });

/**
 * Adds files to the brand kit (multipart: `orgId`, `kind`, `label?`, `files[]`).
 *
 * Logos become transparent PNGs so they can be stamped on images; photos and
 * patterns become JPEGs of at most 2048px, like every other photo we keep.
 */
export const Route = createFileRoute("/api/brand/assets")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				let form: FormData;
				try {
					form = await request.formData();
				} catch {
					return json({ error: "Send the files as a form." }, 400);
				}

				const orgId = String(form.get("orgId") ?? "");
				const kind = String(form.get("kind") ?? "") as Kind;
				const label = String(form.get("label") ?? "")
					.trim()
					.slice(0, 120);
				const files = form
					.getAll("files")
					.filter((value): value is File => value instanceof File);

				if (!UUID.test(orgId)) return json({ error: "Not found." }, 404);
				const access = await readAccess(orgId, request.headers);
				if (!access) return json({ error: "Not found." }, 404);
				if (!access.canEdit) {
					return json(
						{ error: "Only an owner or approver can change the brand kit." },
						403,
					);
				}

				if (!KINDS.includes(kind)) {
					return json({ error: "Say whether these are logos or photos." }, 400);
				}
				if (files.length === 0 || files.length > MAX_FILES) {
					return json(
						{ error: `Add between 1 and ${MAX_FILES} files at a time.` },
						400,
					);
				}
				const tooBig = files.find((file) => file.size > MAX_BYTES);
				if (tooBig)
					return json({ error: `${tooBig.name} is over 20 MB.` }, 400);

				const db = getDb();
				const existing = await db.$count(
					brandAsset,
					eq(brandAsset.orgId, orgId),
				);
				if (existing + files.length > MAX_LIBRARY) {
					return json(
						{
							error: `The kit holds up to ${MAX_LIBRARY} files. Remove some first.`,
						},
						400,
					);
				}

				const created: { id: string; url: string }[] = [];
				for (const file of files) {
					const id = crypto.randomUUID();
					try {
						const bytes = new Uint8Array(await file.arrayBuffer());
						const stored =
							kind === "logo"
								? await normaliseLogo(bytes).then((logo) => ({
										bytes: logo.png,
										width: logo.width,
										height: logo.height,
										mime: "image/png",
										extension: "png",
									}))
								: await normalise(bytes).then((photo) => ({
										bytes: photo.jpeg,
										width: photo.width,
										height: photo.height,
										mime: "image/jpeg",
										extension: "jpg",
									}));

						const key = brandKeys.asset(orgId, id, stored.extension);
						await putMedia(key, stored.bytes, stored.mime);
						await db.insert(brandAsset).values({
							id,
							orgId,
							kind,
							key,
							mime: stored.mime,
							width: stored.width,
							height: stored.height,
							label: label || file.name.replace(/\.[^.]+$/, "").slice(0, 120),
							createdBy: access.viewer.userId,
						});
						created.push({ id, url: assetUrl(id) });
					} catch {
						return json(
							{
								error:
									kind === "logo"
										? `${file.name} is not a logo I can read. Upload a PNG.`
										: `${file.name} is not a photo I can read.`,
								created,
							},
							400,
						);
					}
				}

				return json({ created });
			},
			GET: async () => new Response("Method Not Allowed", { status: 405 }),
		},
	},
});
