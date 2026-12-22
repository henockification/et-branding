import { adInsight, getDb, sql } from "@et/db";
import { accountsDue, loadAdAccount, markSynced } from "#/server/ads/accounts";
import { fetchAdInsights, MetaError } from "#/server/social/meta";

/**
 * Copies ad results from Meta into `ad_insights`.
 *
 * The last week is read again every time, because Meta keeps adjusting
 * results for a few days as late conversions are attributed. A new account
 * reads the last 30 days once.
 *
 * Budget: one Graph request for every slice of an account (a batch), a few
 * more for long accounts, and one database write per 400 rows.
 */

/** Days read on a normal day. */
const RECENT_DAYS = 7;
/** Days read when an account is first connected. */
export const BACKFILL_DAYS = 30;
/** Accounts read per daily run; the rest wait for the next day. */
const ACCOUNTS_PER_RUN = 3;
const ROWS_PER_WRITE = 400;

function isoDay(date: Date): string {
	return date.toISOString().slice(0, 10);
}

export type SyncOutcome =
	| { ok: true; rows: number; truncated: boolean }
	| { ok: false; error: string; expired: boolean };

/** Reads one workspace's ad account. */
export async function syncAdAccount(
	orgId: string,
	/** Defaults to the last week, or the last month for a first read. */
	requestedDays?: number,
): Promise<SyncOutcome> {
	const account = await loadAdAccount(orgId);
	if (!account) {
		return { ok: false, error: "No ad account is connected.", expired: false };
	}
	const days =
		requestedDays ?? (account.metadata.syncedAt ? RECENT_DAYS : BACKFILL_DAYS);
	const until = new Date();
	const since = new Date(until.getTime() - (days - 1) * 86_400_000);

	try {
		const { rows, truncated } = await fetchAdInsights({
			accountId: account.accountId,
			userToken: account.userToken,
			since: isoDay(since),
			until: isoDay(until),
			maxExtraPages: days > RECENT_DAYS ? 6 : 3,
		});

		const db = getDb();
		const now = new Date();
		for (let start = 0; start < rows.length; start += ROWS_PER_WRITE) {
			const chunk = rows.slice(start, start + ROWS_PER_WRITE).map((row) => ({
				orgId,
				integrationId: account.integrationId,
				platform: "meta" as const,
				accountId: account.accountId,
				campaignId: row.campaignId,
				campaignName: row.campaignName,
				objective: row.objective,
				day: row.day,
				breakdown: row.breakdown,
				key: row.key,
				impressions: row.impressions,
				reach: row.reach,
				clicks: row.clicks,
				spend: row.spend,
				actions: row.actions,
				updatedAt: now,
			}));
			await db
				.insert(adInsight)
				.values(chunk)
				.onConflictDoUpdate({
					target: [
						adInsight.orgId,
						adInsight.platform,
						adInsight.accountId,
						adInsight.campaignId,
						adInsight.day,
						adInsight.breakdown,
						adInsight.key,
					],
					set: {
						campaignName: sql`excluded.campaign_name`,
						objective: sql`excluded.objective`,
						impressions: sql`excluded.impressions`,
						reach: sql`excluded.reach`,
						clicks: sql`excluded.clicks`,
						spend: sql`excluded.spend`,
						actions: sql`excluded.actions`,
						integrationId: sql`excluded.integration_id`,
						updatedAt: now,
					},
				});
		}
		await markSynced(account.integrationId, { error: null });
		return { ok: true, rows: rows.length, truncated };
	} catch (error) {
		const expired = error instanceof MetaError && error.tokenInvalid;
		const message =
			error instanceof Error ? error.message : "Meta didn't answer.";
		await markSynced(account.integrationId, {
			error: message.slice(0, 300),
			expired,
		}).catch(() => {});
		console.error(`ads sync ${orgId}: failed`, error);
		return { ok: false, error: message, expired };
	}
}

/** The daily run: a few accounts, least recently tried first. */
export async function syncDueAdAccounts(): Promise<void> {
	const due = await accountsDue(ACCOUNTS_PER_RUN);
	for (const orgId of due) {
		await syncAdAccount(orgId);
	}
}
