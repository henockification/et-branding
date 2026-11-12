import { brandProfile, eq, getDb } from "@et/db";
import { createFileRoute } from "@tanstack/react-router";
import { readAccess } from "#/server/access";
import { assetUrl, loadBrandKit } from "#/server/brand-kit-store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The brand kit as one JSON file, for whatever tool the videos are made in:
 * colours, fonts, tagline, image style, and links to every logo and photo.
 */
export const Route = createFileRoute("/api/brand/kit/$orgId")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const notFound = () => new Response("Not Found", { status: 404 });
				if (!UUID.test(params.orgId)) return notFound();
				if (!(await readAccess(params.orgId, request.headers))) {
					return notFound();
				}

				const [profile] = await getDb()
					.select({ name: brandProfile.name, summary: brandProfile.summary })
					.from(brandProfile)
					.where(eq(brandProfile.orgId, params.orgId))
					.limit(1);
				const kit = await loadBrandKit(params.orgId);
				const origin = new URL(request.url).origin;
				const link = (id: string) => `${origin}${assetUrl(id)}?download=1`;
				const { visualIdentity: visual } = kit;

				const body = {
					brand: profile?.name ?? null,
					summary: profile?.summary ?? null,
					tagline: visual.tagline ?? null,
					colors: visual.colors ?? {},
					fonts: visual.fonts ?? {},
					imageStyle: visual.imageStyle ?? null,
					logo: visual.logoAssetId ? link(visual.logoAssetId) : null,
					logoOnDark: visual.logoOnDarkAssetId
						? link(visual.logoOnDarkAssetId)
						: null,
					assets: kit.assets.map((asset) => ({
						kind: asset.kind,
						label: asset.label,
						width: asset.width,
						height: asset.height,
						url: link(asset.id),
					})),
				};

				const slug = (profile?.name ?? "brand")
					.toLowerCase()
					.replace(/[^a-z0-9]+/g, "-");
				return new Response(JSON.stringify(body, null, 2), {
					headers: {
						"content-type": "application/json",
						"cache-control": "private, no-store",
						"content-disposition": `attachment; filename="${slug}-brand-kit.json"`,
					},
				});
			},
		},
	},
});
