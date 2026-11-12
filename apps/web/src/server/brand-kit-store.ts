import {
	type PostingSettings,
	postingSettingsSchema,
	resolvePosting,
	type VisualIdentity,
	visualIdentitySchema,
} from "@et/core";
import {
	and,
	asc,
	type BrandAsset,
	brandAsset,
	brandProfile,
	eq,
	getDb,
} from "@et/db";
import { getPhoto } from "#/server/media";

/**
 * Reading the brand kit on the server: the look, the posting settings and
 * the asset library. Kept apart from the server functions in `brand-kit.ts`
 * because the app's pages import those, and these reach into R2.
 */

export type BrandAssetView = Pick<
	BrandAsset,
	"id" | "kind" | "mime" | "width" | "height" | "label"
> & { url: string };

export function assetUrl(id: string): string {
	return `/api/brand/asset/${id}`;
}

export function toView(asset: BrandAsset): BrandAssetView {
	return {
		id: asset.id,
		kind: asset.kind,
		mime: asset.mime,
		width: asset.width,
		height: asset.height,
		label: asset.label,
		url: assetUrl(asset.id),
	};
}

/** Everything the kit tab and the planner need, in one read. */
export async function loadBrandKit(orgId: string): Promise<{
	visualIdentity: VisualIdentity;
	posting: Required<PostingSettings>;
	postingRaw: PostingSettings;
	assets: BrandAsset[];
}> {
	const db = getDb();
	const [[profile], assets] = await Promise.all([
		db
			.select({
				visualIdentity: brandProfile.visualIdentity,
				posting: brandProfile.posting,
			})
			.from(brandProfile)
			.where(eq(brandProfile.orgId, orgId))
			.limit(1),
		db
			.select()
			.from(brandAsset)
			.where(eq(brandAsset.orgId, orgId))
			.orderBy(asc(brandAsset.createdAt)),
	]);

	// Parsed, not cast: the column predates the schema and must not crash a read.
	const visual = visualIdentitySchema.safeParse(profile?.visualIdentity ?? {});
	const posting = postingSettingsSchema.safeParse(profile?.posting ?? {});
	const postingRaw = posting.success ? posting.data : {};

	return {
		visualIdentity: visual.success ? visual.data : {},
		posting: resolvePosting(postingRaw),
		postingRaw,
		assets,
	};
}

/** The logo's bytes as stored (PNG), or null when the brand has none. */
export async function loadLogo(
	orgId: string,
	visual: VisualIdentity,
): Promise<Uint8Array<ArrayBuffer> | null> {
	if (!visual.logoAssetId) return null;
	const [logo] = await getDb()
		.select({ key: brandAsset.key })
		.from(brandAsset)
		.where(
			and(eq(brandAsset.id, visual.logoAssetId), eq(brandAsset.orgId, orgId)),
		)
		.limit(1);
	return logo ? getPhoto(logo.key) : null;
}
