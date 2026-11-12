import { postingSettingsSchema, visualIdentitySchema } from "@et/core";
import {
	and,
	brandAsset,
	brandProfile,
	eq,
	getDb,
	inArray,
	organization,
} from "@et/db";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readAccess, requireAccess } from "#/server/access";
import {
	type BrandAssetView,
	loadBrandKit,
	toView,
} from "#/server/brand-kit-store";
import { fail } from "#/server/errors";
import { deleteMedia } from "#/server/media";

export type { BrandAssetView };

/**
 * The brand kit: the look (colours, fonts, logo, tagline, image style), the
 * brand photo library, and how the brand posts (channels, weekly mix).
 *
 * Saved separately from the voice/audience form so neither can clobber the
 * other.
 */

const orgIdSchema = z.object({ orgId: z.string().uuid() });

export const fetchBrandKit = createServerFn({ method: "GET" })
	.validator(orgIdSchema)
	.handler(async ({ data }) => {
		const access = await readAccess(data.orgId);
		if (!access) return { found: false } as const;

		const kit = await loadBrandKit(data.orgId);
		return {
			found: true as const,
			canEdit: access.canEdit,
			visualIdentity: kit.visualIdentity,
			posting: kit.posting,
			assets: kit.assets.map(toView),
		};
	});

export const saveBrandKit = createServerFn({ method: "POST" })
	.validator(
		orgIdSchema.extend({
			visualIdentity: visualIdentitySchema,
			posting: postingSettingsSchema,
		}),
	)
	.handler(async ({ data }) => {
		await requireAccess(data.orgId, "edit");
		const db = getDb();

		// A logo id must be one of this brand's own logos.
		const logoIds = [
			data.visualIdentity.logoAssetId,
			data.visualIdentity.logoOnDarkAssetId,
		].filter((id): id is string => Boolean(id));
		if (logoIds.length > 0) {
			const owned = await db
				.select({ id: brandAsset.id })
				.from(brandAsset)
				.where(
					and(
						eq(brandAsset.orgId, data.orgId),
						eq(brandAsset.kind, "logo"),
						inArray(brandAsset.id, logoIds),
					),
				);
			if (owned.length !== new Set(logoIds).size) {
				fail("That logo is not in this brand's kit.", 400);
			}
		}

		const [org] = await db
			.select({ name: organization.name })
			.from(organization)
			.where(eq(organization.id, data.orgId))
			.limit(1);
		if (!org) fail("Not found.", 404);

		const values = {
			visualIdentity: data.visualIdentity,
			posting: data.posting,
			updatedAt: new Date(),
		};
		await db
			.insert(brandProfile)
			.values({ orgId: data.orgId, name: org.name, ...values })
			.onConflictDoUpdate({ target: brandProfile.orgId, set: values });

		return { saved: true };
	});

export const deleteBrandAsset = createServerFn({ method: "POST" })
	.validator(orgIdSchema.extend({ assetId: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireAccess(data.orgId, "edit");
		const db = getDb();

		const [asset] = await db
			.delete(brandAsset)
			.where(
				and(eq(brandAsset.id, data.assetId), eq(brandAsset.orgId, data.orgId)),
			)
			.returning({ key: brandAsset.key });
		if (!asset) fail("Not found.", 404);

		await deleteMedia([asset.key]);

		// A deleted logo must stop being the logo.
		const kit = await loadBrandKit(data.orgId);
		const visual = { ...kit.visualIdentity };
		let changed = false;
		if (visual.logoAssetId === data.assetId) {
			delete visual.logoAssetId;
			changed = true;
		}
		if (visual.logoOnDarkAssetId === data.assetId) {
			delete visual.logoOnDarkAssetId;
			changed = true;
		}
		if (changed) {
			await db
				.update(brandProfile)
				.set({ visualIdentity: visual, updatedAt: new Date() })
				.where(eq(brandProfile.orgId, data.orgId));
		}

		return { deleted: true };
	});
