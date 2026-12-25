import { AD_GOALS, resolveAds } from "@et/core";
import {
	adAdvice,
	and,
	brandProfile,
	desc,
	eq,
	getDb,
	integration,
	sql,
} from "@et/db";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAccess } from "#/server/access";
import {
	type AdAccountChoice,
	type AdAccountMetadata,
	saveAdAccount,
} from "#/server/ads/accounts";
import { type StoredAdvice, writeAdvice } from "#/server/ads/advice";
import { buildAdsReport } from "#/server/ads/report";
import {
	BACKFILL_DAYS,
	HISTORY_MONTHS,
	readAdHistory,
	syncAdAccount,
} from "#/server/ads/sync";
import { loadBrandKit } from "#/server/brand-kit-store";
import { fail } from "#/server/errors";
import { requireModule } from "#/server/modules";
import { listAdAccounts, metaAdsEnabled } from "#/server/social/meta";
import { decryptCredentials } from "#/server/social/secrets";

/** The Ads page's server functions. */

const orgSchema = z.object({ orgId: z.string().uuid() });

/** How long "Refresh" waits between reads of the same account. */
const REFRESH_GAP_MS = 15 * 60 * 1000;
/** How long "Get advice now" waits after the last plan. */
const ADVICE_GAP_MS = 60 * 60 * 1000;

async function metaRows(orgId: string) {
	return getDb()
		.select({
			externalId: integration.externalId,
			displayName: integration.displayName,
			metadata: integration.metadata,
			status: integration.status,
			expiresAt: integration.expiresAt,
			credentials: integration.credentials,
		})
		.from(integration)
		.where(and(eq(integration.orgId, orgId), eq(integration.provider, "meta")));
}

export const fetchAds = createServerFn({ method: "GET" })
	.validator(orgSchema)
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "ads", "read");
		const db = getDb();
		const [rows, kit, [latest]] = await Promise.all([
			metaRows(data.orgId),
			loadBrandKit(data.orgId),
			db
				.select({ createdAt: adAdvice.createdAt, advice: adAdvice.advice })
				.from(adAdvice)
				.where(eq(adAdvice.orgId, data.orgId))
				.orderBy(desc(adAdvice.createdAt))
				.limit(1),
		]);
		const user = rows.find((row) => row.metadata?.kind === "user");
		const accountRow = rows.find((row) => row.metadata?.kind === "ad_account");
		const accountMeta = accountRow?.metadata as AdAccountMetadata | undefined;
		const settings = resolveAds(kit.posting.ads);
		const owner = access.role === "owner";
		const choices = owner
			? (((user?.metadata as { adAccounts?: AdAccountChoice[] } | undefined)
					?.adAccounts ?? []) as AdAccountChoice[])
			: [];

		const report =
			accountRow && accountMeta?.syncedAt
				? await buildAdsReport({
						orgId: data.orgId,
						goal: settings.goal,
						days: 30,
					})
				: null;

		return {
			enabled: metaAdsEnabled(),
			canEdit: access.canEdit,
			canManage: owner,
			facebookConnected: Boolean(user),
			choices,
			account: accountRow?.externalId
				? {
						id: accountRow.externalId,
						name: accountRow.displayName ?? accountRow.externalId,
						currency: accountMeta?.currency ?? "USD",
						status: accountRow.status,
						syncedAt: accountMeta?.syncedAt ?? null,
						syncError: accountMeta?.syncError ?? null,
						history: {
							read: accountMeta?.history?.read ?? 0,
							total: HISTORY_MONTHS,
							error: accountMeta?.history?.error ?? null,
						},
						expiresAt: accountRow.expiresAt?.toISOString() ?? null,
					}
				: null,
			settings,
			report,
			advice: latest
				? {
						createdAt: latest.createdAt.toISOString(),
						advice: latest.advice as StoredAdvice,
					}
				: null,
		};
	});

/** Picks the ad account to read, then reads its last 30 days. */
export const chooseAdAccount = createServerFn({ method: "POST" })
	.validator(orgSchema.extend({ accountId: z.string().regex(/^act_\d+$/) }))
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "ads", "read");
		await requireAccess(data.orgId, "manage");
		const rows = await metaRows(data.orgId);
		const user = rows.find((row) => row.metadata?.kind === "user");
		if (!user?.credentials) fail("Connect Facebook first.", 409);
		const { token } = await decryptCredentials<{ token: string }>(
			user.credentials,
		);
		// Asked again rather than trusting the stored list.
		const accounts = await listAdAccounts(token).catch(() =>
			fail("Facebook sign-in has lapsed. Connect again.", 409),
		);
		const account = accounts.find((a) => a.id === data.accountId);
		if (!account) fail("That ad account isn't available to this sign-in.", 404);
		await saveAdAccount({
			orgId: data.orgId,
			account,
			userToken: token,
			expiresAt: user.expiresAt,
		});
		const outcome = await syncAdAccount(data.orgId, BACKFILL_DAYS);
		// The newest history straight away; the rest daily or on request.
		if (outcome.ok) await readAdHistory(data.orgId, 2);
		return outcome.ok
			? { connected: account.name, rows: outcome.rows }
			: { connected: account.name, error: outcome.error };
	});

/** Reads two more months of older results, now. */
export const readMoreAdHistory = createServerFn({ method: "POST" })
	.validator(orgSchema)
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "ads", "edit");
		const outcome = await readAdHistory(data.orgId, 2);
		if (outcome.error && outcome.readNow === 0) fail(outcome.error, 502);
		return outcome;
	});

/** Reads the last week again, now. */
export const refreshAds = createServerFn({ method: "POST" })
	.validator(orgSchema)
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "ads", "edit");
		const rows = await metaRows(data.orgId);
		const meta = rows.find((row) => row.metadata?.kind === "ad_account")
			?.metadata as AdAccountMetadata | undefined;
		if (!meta) fail("No ad account is connected.", 409);
		const last = meta.attemptedAt ? Date.parse(meta.attemptedAt) : 0;
		if (Date.now() - last < REFRESH_GAP_MS) {
			return { refreshed: false, reason: "Updated a few minutes ago." };
		}
		// A first read that never finished reads the whole month.
		const outcome = await syncAdAccount(data.orgId);
		if (!outcome.ok) fail(outcome.error, outcome.expired ? 409 : 502);
		return { refreshed: true, reason: null };
	});

/**
 * Changes some of the workspace's ad settings, keeping the rest. A null
 * value removes the setting.
 */
async function patchAdSettings(
	orgId: string,
	patch: Record<string, string | number | null>,
): Promise<void> {
	const set = Object.fromEntries(
		Object.entries(patch).filter(([, value]) => value !== null),
	);
	const unset = Object.keys(patch).filter((key) => patch[key] === null);
	const ads = sql`(coalesce(${brandProfile.posting}->'ads', '{}'::jsonb) || ${JSON.stringify(set)}::jsonb) - ${sql.raw(`'{${unset.join(",")}}'::text[]`)}`;
	const updated = await getDb()
		.update(brandProfile)
		.set({
			posting: sql`jsonb_set(coalesce(${brandProfile.posting}, '{}'::jsonb), '{ads}', ${ads})`,
			updatedAt: new Date(),
		})
		.where(eq(brandProfile.orgId, orgId))
		.returning({ orgId: brandProfile.orgId });
	if (updated.length === 0) fail("Set up the brand profile first.", 409);
}

const amount = z.number().int().min(0).max(100_000_000).nullable();

/** What the brand's ads are for, and roughly how much it spends a month. */
export const saveAdSettings = createServerFn({ method: "POST" })
	.validator(
		orgSchema.extend({ goal: z.enum(AD_GOALS), monthlyBudget: amount }),
	)
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "ads", "edit");
		await patchAdSettings(data.orgId, {
			goal: data.goal,
			monthlyBudget: data.monthlyBudget || null,
		});
		return { saved: true };
	});

/** The most boosts may add up to in a month. Owners only: it is their money. */
export const saveBoostCap = createServerFn({ method: "POST" })
	.validator(orgSchema.extend({ boostCap: amount }))
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "ads", "read");
		await requireAccess(data.orgId, "manage");
		await patchAdSettings(data.orgId, { boostCap: data.boostCap || null });
		return { saved: true };
	});

/** A fresh plan now, instead of waiting for the weekly one. */
export const askForAdvice = createServerFn({ method: "POST" })
	.validator(orgSchema)
	.handler(async ({ data }) => {
		await requireModule(data.orgId, "ads", "edit");
		const [latest] = await getDb()
			.select({ createdAt: adAdvice.createdAt })
			.from(adAdvice)
			.where(eq(adAdvice.orgId, data.orgId))
			.orderBy(desc(adAdvice.createdAt))
			.limit(1);
		if (latest && Date.now() - latest.createdAt.getTime() < ADVICE_GAP_MS) {
			fail("A plan was written in the last hour. Try again later.", 429);
		}
		const outcome = await writeAdvice(data.orgId, { notify: false });
		if (!outcome.ok) fail(outcome.reason, 409);
		return { written: true };
	});
