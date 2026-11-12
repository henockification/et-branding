import { brandAsset, eq, getDb } from "@et/db";
import { createFileRoute } from "@tanstack/react-router";
import { readAccess } from "#/server/access";
import { mediaResponse } from "#/server/media";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One brand-kit file. "Missing" and "not yours" are the same 404.
 * `?download=1` asks the browser to save it.
 */
export const Route = createFileRoute("/api/brand/asset/$assetId")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const notFound = () => new Response("Not Found", { status: 404 });
				if (!UUID.test(params.assetId)) return notFound();

				const [asset] = await getDb()
					.select()
					.from(brandAsset)
					.where(eq(brandAsset.id, params.assetId))
					.limit(1);
				if (!asset || !(await readAccess(asset.orgId, request.headers))) {
					return notFound();
				}

				const download = new URL(request.url).searchParams.has("download");
				const extension = asset.mime === "image/png" ? "png" : "jpg";
				return (
					(await mediaResponse(asset.key, request, {
						download: download
							? `${asset.label ?? asset.kind}.${extension}`
							: undefined,
					})) ?? notFound()
				);
			},
		},
	},
});
