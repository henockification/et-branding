import { adInsight, and, eq, getDb, integration, sql } from "@et/db";
import {
	type AdAccountConnection,
	type AdHistoryProgress,
	accountsDue,
	loadAdAccount,
	markSynced,
} from "#/server/ads/accounts";
import {
	type AdInsightRow,
	fetchAdInsights,
	MetaError,
} from "#/server/social/meta";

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

/** Months of older results read once an account connects. */
export const HISTORY_MONTHS = 12;

/** Upserts rows; a re-read replaces what it read before. */
async function writeRows(
	orgId: string,
	account: AdAccountConnection,
	rows: readonly AdInsightRow[],
	period: "day" | "month",
): Promise<void> {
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
			period,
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
					adInsight.period,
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

		await writeRows(orgId, account, rows, "day");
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
	let historyLeft = 1;
	for (const orgId of due) {
		const outcome = await syncAdAccount(orgId);
		// One month of history a day, for one account, keeps the run small.
		if (outcome.ok && historyLeft > 0) {
			const history = await readAdHistory(orgId, 1);
			if (history.readNow > 0) historyLeft -= 1;
		}
	}
}

/**
 * The pieces history is read in, newest first: the part of the month before
 * the daily rows begin, then whole months before that.
 */
export function historyPieces(
	until: string,
	months = HISTORY_MONTHS,
): { since: string; until: string }[] {
	const pieces: { since: string; until: string }[] = [];
	// The last day history covers: the day before daily rows begin.
	let end = new Date(`${until}T00:00:00Z`);
	end.setUTCDate(end.getUTCDate() - 1);
	for (let i = 0; i < months; i++) {
		const start = new Date(
			Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1),
		);
		pieces.push({ since: isoDay(start), until: isoDay(end) });
		end = new Date(start.getTime() - 86_400_000);
	}
	return pieces;
}

export type HistoryOutcome = {
	/** Months read in this call. */
	readNow: number;
	read: number;
	total: number;
	error: string | null;
};

/**
 * Reads up to `maxMonths` more months of older results, newest first, each
 * as one row per campaign and slice. Picks up where it left off.
 *
 * Where history ends is always the oldest day kept per day, worked out from
 * the rows themselves, so reconnecting or re-reading can never count a day
 * twice.
 */
export async function readAdHistory(
	orgId: string,
	maxMonths: number,
): Promise<HistoryOutcome> {
	const account = await loadAdAccount(orgId);
	if (!account) {
		return { readNow: 0, read: 0, total: HISTORY_MONTHS, error: null };
	}
	const db = getDb();
	const [oldest] = await db
		.select({ day: sql<string | null>`min(${adInsight.day})` })
		.from(adInsight)
		.where(
			and(
				eq(adInsight.orgId, orgId),
				eq(adInsight.accountId, account.accountId),
				eq(adInsight.period, "day"),
			),
		);
	// Nothing read per day yet: the daily read must come first.
	if (!oldest?.day) {
		return { readNow: 0, read: 0, total: HISTORY_MONTHS, error: null };
	}
	const saved = account.metadata.history;
	let progress: AdHistoryProgress =
		saved && saved.until === oldest.day
			? saved
			: { until: oldest.day, read: 0, error: null };

	const pieces = historyPieces(progress.until);
	let readNow = 0;
	while (readNow < maxMonths && progress.read < pieces.length) {
		const piece = pieces[progress.read];
		if (!piece) break;
		try {
			const { rows } = await fetchAdInsights({
				accountId: account.accountId,
				userToken: account.userToken,
				since: piece.since,
				until: piece.until,
				maxExtraPages: 3,
				per: "whole",
			});
			await writeRows(orgId, account, rows, "month");
			progress = { ...progress, read: progress.read + 1, error: null };
			readNow += 1;
		} catch (error) {
			const message =
				error instanceof Error ? error.message : "Meta didn't answer.";
			console.error(`ads history ${orgId}: ${piece.since} failed`, error);
			progress = { ...progress, error: message.slice(0, 300) };
			break;
		} finally {
			await saveHistory(account.integrationId, progress);
		}
	}
	return {
		readNow,
		read: progress.read,
		total: pieces.length,
		error: progress.error ?? null,
	};
}

async function saveHistory(
	integrationId: string,
	history: AdHistoryProgress,
): Promise<void> {
	await getDb()
		.update(integration)
		.set({
			metadata: sql`${integration.metadata} || ${JSON.stringify({ history })}::jsonb`,
		})
		.where(eq(integration.id, integrationId));
}
