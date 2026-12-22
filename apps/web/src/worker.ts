import {
	createStartHandler,
	defaultStreamHandler,
} from "@tanstack/react-start/server";
import { adviseNextWorkspace } from "#/server/ads/advice";
import { syncDueAdAccounts } from "#/server/ads/sync";
import { fillPostImages } from "#/server/content-images";
import { settleStalePostImages } from "#/server/marketing/pipeline";
import { runWithExecutionContext } from "#/server/request-context";
import { runScheduledPlans } from "#/server/scheduled";
import { runPublishSlot } from "#/server/social/publish";
import { runDailyChecks } from "#/server/telegram/daily";

/**
 * Must match `triggers.crons` in wrangler.jsonc. Times are UTC; Addis is +3.
 *
 * Four runs a day at most, never a frequent tick: every run queries the
 * database, and the free Neon plan only stops counting compute once the
 * database has been idle for a few minutes. Promos are finished by their
 * webhook and by the product page, not by polling.
 */
const WEEKLY_PLAN_CRON = "0 6 * * 1";
/** 07:00 Addis: pictures first, so the 08:00 check can hand them over. */
const POST_IMAGES_CRON = "0 4 * * *";
/** 08:00 Addis. */
const DAILY_CHECK_CRON = "0 5 * * *";
/** 10:00 Addis: today's approved posts go out by themselves. */
const PUBLISH_CRON = "0 7 * * *";
/**
 * 10:20 Addis: the rest of them. One run can only post a couple (the free
 * plan's request budget), and a post on several channels is several posts.
 */
const PUBLISH_MORE_CRON = "20 7 * * *";

/**
 * The Worker entry.
 *
 * TanStack Start ships its own entry that exports only `fetch`, but Cloudflare
 * delivers cron triggers to `scheduled` — so the app's handler is composed here
 * instead, rather than losing scheduling or running a second Worker for it.
 */
const handler = createStartHandler(defaultStreamHandler);

/** Clears stalled picture jobs, then makes the next few pictures. */
async function postImages(): Promise<void> {
	await settleStalePostImages().catch((error) => {
		console.error("cron: settling post images failed", error);
	});
	await fillPostImages().catch((error) => {
		console.error("cron: post images failed", error);
	});
}

export default {
	/**
	 * Wrapped so route handlers can reach `ctx.waitUntil` — Start passes only the
	 * request through, and a Telegram webhook needs to answer before it works.
	 */
	fetch(
		request: Request,
		env: unknown,
		ctx: { waitUntil(promise: Promise<unknown>): void },
	): Response | Promise<Response> {
		return runWithExecutionContext(ctx, () =>
			(handler as (r: Request, e: unknown, c: unknown) => Promise<Response>)(
				request,
				env,
				ctx,
			),
		);
	},
	/**
	 * Cron, dispatched on which trigger fired. `waitUntil` keeps the isolate
	 * alive for the whole run: planning several organizations, or copying
	 * finished videos into R2, takes longer than a request would normally live.
	 */
	async scheduled(
		controller: { cron: string; scheduledTime: number },
		_env: unknown,
		ctx: { waitUntil(promise: Promise<unknown>): void },
	): Promise<void> {
		const at = new Date(controller.scheduledTime);
		if (controller.cron === WEEKLY_PLAN_CRON) {
			ctx.waitUntil(runScheduledPlans(at));
		} else if (controller.cron === POST_IMAGES_CRON) {
			ctx.waitUntil(postImages());
		} else if (controller.cron === DAILY_CHECK_CRON) {
			ctx.waitUntil(
				(async () => {
					await runDailyChecks(at).catch((error) => {
						console.error("cron: daily check failed", error);
					});
					// Ads Insights: a few ad accounts read, one weekly plan written.
					await syncDueAdAccounts().catch((error) => {
						console.error("cron: ads sync failed", error);
					});
					await adviseNextWorkspace().catch((error) => {
						console.error("cron: ad advice failed", error);
					});
				})(),
			);
		} else if (
			controller.cron === PUBLISH_CRON ||
			controller.cron === PUBLISH_MORE_CRON
		) {
			ctx.waitUntil(
				runPublishSlot(at, {
					// Waiting drafts are pointed out once, by the first run.
					remindWaiting: controller.cron === PUBLISH_CRON,
				}).catch((error) => {
					console.error("cron: publishing failed", error);
				}),
			);
		} else {
			console.warn(`scheduled: no job for cron "${controller.cron}"`);
		}
	},
};
