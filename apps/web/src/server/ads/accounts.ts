import { and, eq, getDb, integration, sql } from "@et/db";
import { hasModule } from "#/server/modules";
import type { MetaAdAccount } from "#/server/social/meta";
import {
	decryptCredentials,
	encryptCredentials,
} from "#/server/social/secrets";

/**
 * The Meta ad account a workspace reads ad results from.
 *
 * Stored as a third kind of Meta `integrations` row (`kind: "ad_account"`),
 * next to the signed-in person and the Page. Reading insights needs the
 * person's own token, not the Page's, so the row keeps a copy of it, with
 * its expiry (about 60 days). Signing in to Facebook again renews it.
 */

export type AdAccountChoice = Omit<MetaAdAccount, "timezone">;

export type AdAccountMetadata = {
	kind: "ad_account";
	currency: string;
	timezone: string | null;
	/** When results were last read successfully, ISO. */
	syncedAt?: string;
	/** When a read was last tried, ISO; the daily run goes oldest first. */
	attemptedAt?: string;
	/** Why the last read failed, in Meta's words. */
	syncError?: string | null;
	/** Reading older results, a month at a time; see `readAdHistory`. */
	history?: AdHistoryProgress;
};

export type AdHistoryProgress = {
	/** The first day kept per day; history is everything before it. */
	until: string;
	/** Months read so far, newest first, out of `HISTORY_MONTHS`. */
	read: number;
	/** Why the last month couldn't be read, if it couldn't. */
	error?: string | null;
};

/** What syncing an account needs. */
export type AdAccountConnection = {
	integrationId: string;
	orgId: string;
	accountId: string;
	name: string;
	userToken: string;
	metadata: AdAccountMetadata;
};

const KIND = sql`${integration.metadata}->>'kind' = 'ad_account'`;

/** Connects one ad account; a workspace reads one at a time. */
export async function saveAdAccount(input: {
	orgId: string;
	account: MetaAdAccount;
	userToken: string;
	expiresAt: Date | null;
}): Promise<void> {
	const db = getDb();
	await db
		.delete(integration)
		.where(
			and(
				eq(integration.orgId, input.orgId),
				eq(integration.provider, "meta"),
				KIND,
				sql`${integration.externalId} <> ${input.account.id}`,
			),
		);
	const metadata: AdAccountMetadata = {
		kind: "ad_account",
		currency: input.account.currency,
		timezone: input.account.timezone,
		syncError: null,
	};
	const values = {
		orgId: input.orgId,
		provider: "meta" as const,
		externalId: input.account.id,
		displayName: input.account.name,
		credentials: await encryptCredentials({ token: input.userToken }),
		metadata,
		status: "connected" as const,
		expiresAt: input.expiresAt,
		updatedAt: new Date(),
	};
	await db
		.insert(integration)
		.values(values)
		.onConflictDoUpdate({
			target: [integration.orgId, integration.provider, integration.externalId],
			set: values,
		});
}

/**
 * After a Facebook sign-in: renews the connected account's token when the
 * person can still see it, or connects the only active account there is.
 */
export async function afterMetaLogin(input: {
	orgId: string;
	accounts: MetaAdAccount[];
	userToken: string;
	expiresAt: Date | null;
}): Promise<void> {
	if (input.accounts.length === 0) return;
	const current = await currentAccountId(input.orgId);
	const renew = current
		? input.accounts.find((account) => account.id === current)
		: null;
	const active = input.accounts.filter((account) => account.active);
	// A new account only for workspaces with Ads Insights; renewals always.
	const pick =
		renew ??
		(active.length === 1 && (await hasModule(input.orgId, "ads"))
			? active[0]
			: null);
	if (pick) {
		await saveAdAccount({
			orgId: input.orgId,
			account: pick,
			userToken: input.userToken,
			expiresAt: input.expiresAt,
		});
	}
}

async function currentAccountId(orgId: string): Promise<string | null> {
	const [row] = await getDb()
		.select({ externalId: integration.externalId })
		.from(integration)
		.where(
			and(eq(integration.orgId, orgId), eq(integration.provider, "meta"), KIND),
		)
		.limit(1);
	return row?.externalId ?? null;
}

/** The workspace's ad account with its token, or null. */
export async function loadAdAccount(
	orgId: string,
): Promise<AdAccountConnection | null> {
	const [row] = await getDb()
		.select({
			id: integration.id,
			externalId: integration.externalId,
			displayName: integration.displayName,
			credentials: integration.credentials,
			metadata: integration.metadata,
		})
		.from(integration)
		.where(
			and(
				eq(integration.orgId, orgId),
				eq(integration.provider, "meta"),
				eq(integration.status, "connected"),
				KIND,
			),
		)
		.limit(1);
	if (!row?.externalId || !row.credentials) return null;
	const { token } = await decryptCredentials<{ token: string }>(
		row.credentials,
	);
	return {
		integrationId: row.id,
		orgId,
		accountId: row.externalId,
		name: row.displayName ?? row.externalId,
		userToken: token,
		metadata: row.metadata as AdAccountMetadata,
	};
}

/**
 * Connected ad accounts, least recently synced first, for the daily run.
 * An account tried in the last 20 hours is skipped.
 */
export async function accountsDue(limit: number): Promise<string[]> {
	const rows = await getDb()
		.select({ orgId: integration.orgId })
		.from(integration)
		.where(
			and(
				eq(integration.provider, "meta"),
				eq(integration.status, "connected"),
				KIND,
				sql`coalesce((${integration.metadata}->>'attemptedAt')::timestamptz, 'epoch') < now() - interval '20 hours'`,
			),
		)
		.orderBy(
			sql`coalesce((${integration.metadata}->>'attemptedAt')::timestamptz, 'epoch')`,
		)
		.limit(limit);
	return rows.map((row) => row.orgId);
}

/** Records how the last read went. */
export async function markSynced(
	integrationId: string,
	outcome: { error: string | null; expired?: boolean },
): Promise<void> {
	await getDb()
		.update(integration)
		.set({
			metadata: sql`${integration.metadata} || ${JSON.stringify({
				attemptedAt: new Date().toISOString(),
				...(outcome.error ? {} : { syncedAt: new Date().toISOString() }),
				syncError: outcome.error,
			})}::jsonb`,
			...(outcome.expired ? { status: "expired" as const } : {}),
			updatedAt: new Date(),
		})
		.where(eq(integration.id, integrationId));
}
