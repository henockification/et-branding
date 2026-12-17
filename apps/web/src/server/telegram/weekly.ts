import {
	type BrandContext,
	type PlannedPost,
	planWeek,
	WEEKDAYS,
	weekStart,
} from "@et/agents";
import { POST_CHANNEL_LABELS } from "@et/core";
import {
	agentRun,
	and,
	brandProfile,
	contentItem,
	desc,
	eq,
	getDb,
	inArray,
	isNotNull,
	organization,
	orgMember,
	orgModule,
	sql,
} from "@et/db";
import { escapeHtml, truncateForTelegram } from "@et/telegram";
import { loadBrandKit } from "#/server/brand-kit-store";
import { isPostingPilot } from "#/server/pilot";
import { getTelegram } from "#/server/telegram/client";
import {
	draftFooter,
	draftKeyboard,
	formatLine,
	videoBriefLines,
} from "#/server/telegram/context";

const AGENT = "weekly_plan";

/** Posts to show the planner so it does not repeat itself. */
const RECENT_LIMIT = 20;

/**
 * Who gets the plan: people who can actually act on it. A `member` cannot
 * approve or edit, so sending them five drafts would be noise.
 */
const RECIPIENT_ROLES = ["owner", "approver"] as const;

/** The date of `day` in the week beginning `monday`, as YYYY-MM-DD. */
function dayToDate(monday: Date, day: (typeof WEEKDAYS)[number]): string {
	const date = new Date(monday);
	date.setUTCDate(date.getUTCDate() + WEEKDAYS.indexOf(day));
	return date.toISOString().slice(0, 10);
}

export type PlanOutcome =
	| { status: "sent"; posts: number; usd: number }
	| { status: "skipped"; reason: string };

/**
 * Builds and delivers one organization's week.
 *
 * Idempotent per week: a cron that fires twice, or a retry after a partial
 * failure, must not produce two plans. The guard is a successful `weekly_plan`
 * run already recorded for this week, which is cheaper and more honest than a
 * lock — the action log is the source of truth for what has run.
 */
export async function runWeeklyPlan(options: {
	orgId: string;
	now?: Date;
	/** Set when a human asked for it, which bypasses the once-a-week guard. */
	force?: boolean;
	/** Plan the following week instead of this one (the Saturday run). */
	nextWeek?: boolean;
}): Promise<PlanOutcome> {
	const db = getDb();
	const now = options.now ?? new Date();
	const monday = weekStart(now);
	if (options.nextWeek) monday.setUTCDate(monday.getUTCDate() + 7);

	if (!options.force) {
		const [existing] = await db
			.select({ id: agentRun.id })
			.from(agentRun)
			.where(
				and(
					eq(agentRun.orgId, options.orgId),
					eq(agentRun.agent, AGENT),
					eq(agentRun.status, "succeeded"),
					// Keyed on the week planned, not when it ran: Saturday plans
					// next week, and Monday's cron must then see it as done.
					sql`${agentRun.input}->>'weekStarting' = ${monday.toISOString()}`,
				),
			)
			.limit(1);

		if (existing) {
			return { status: "skipped", reason: "already planned this week" };
		}
	}

	const [brand] = await db
		.select({
			name: brandProfile.name,
			summary: brandProfile.summary,
			voice: brandProfile.voice,
			audience: brandProfile.audience,
			services: brandProfile.services,
		})
		.from(brandProfile)
		.where(eq(brandProfile.orgId, options.orgId))
		.limit(1);

	// A plan built from nothing would be five generic adverts, which is worse
	// than no plan: it trains people to ignore the Monday message.
	if (!brand?.summary) {
		return { status: "skipped", reason: "brand profile is empty" };
	}

	const recipients = await db
		.select({ telegramUserId: orgMember.telegramUserId })
		.from(orgMember)
		.where(
			and(
				eq(orgMember.orgId, options.orgId),
				isNotNull(orgMember.telegramUserId),
				inArray(orgMember.role, [...RECIPIENT_ROLES]),
			),
		);

	if (recipients.length === 0) {
		return { status: "skipped", reason: "nobody to send it to" };
	}

	// Approved and published only. A rejected draft was never posted, so telling
	// the planner to avoid repeating it would steer it away from a subject the
	// brand may well still want covered.
	const recent = await db
		.select({ body: contentItem.body })
		.from(contentItem)
		.where(
			and(
				eq(contentItem.orgId, options.orgId),
				inArray(contentItem.status, ["approved", "published"]),
			),
		)
		.orderBy(desc(contentItem.createdAt))
		.limit(RECENT_LIMIT);

	const [run] = await db
		.insert(agentRun)
		.values({
			orgId: options.orgId,
			agent: AGENT,
			input: {
				weekStarting: monday.toISOString(),
				forced: Boolean(options.force),
			},
			status: "running",
		})
		.returning({ id: agentRun.id });

	const kit = await loadBrandKit(options.orgId);
	// Outside the pilot the plan stays as it was: text posts for Facebook.
	const pilot = isPostingPilot(options.orgId);
	if (!pilot) {
		kit.posting = {
			...kit.posting,
			channels: ["facebook"],
			imagesPerWeek: 0,
			videosPerWeek: 0,
			autoImages: false,
		};
	}

	let plan: Awaited<ReturnType<typeof planWeek>>;

	try {
		plan = await planWeek({
			brand: brand as BrandContext,
			recent: recent.map((item) => item.body),
			weekStarting: monday,
			posting: kit.posting,
			imageStyle: pilot ? kit.visualIdentity.imageStyle : undefined,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (run) {
			await db
				.update(agentRun)
				.set({
					status: "failed",
					error: message.slice(0, 500),
					finishedAt: new Date(),
					updatedAt: new Date(),
				})
				.where(eq(agentRun.id, run.id));
		}
		// Scheduled runs have nobody watching: say so, rather than leaving a
		// week with no posts to be noticed on Wednesday. A /plan request gets
		// its own reply from the caller.
		if (!options.force) {
			const week = monday.toISOString().slice(0, 10);
			for (const { telegramUserId } of recipients) {
				await getTelegram()
					.sendMessage({
						chatId: Number(telegramUserId),
						text: `⚠️ I couldn't plan the week of ${week}. Send /plan to try again.`,
					})
					.catch(() => {});
			}
		}
		return { status: "skipped", reason: message.slice(0, 120) };
	}

	// One row per idea and channel. An idea on several channels is a group,
	// keyed by its main channel's row, so it is approved once.
	const ideas = plan.posts.map((post) => ({
		post,
		rows: post.channels.map((channel) => ({
			id: crypto.randomUUID(),
			channel,
			body: post.bodies[channel] ?? post.body,
		})),
	}));
	const saved = await db
		.insert(contentItem)
		.values(
			ideas.flatMap(({ post, rows }) =>
				rows.map((row) => ({
					id: row.id,
					orgId: options.orgId,
					type: "post" as const,
					origin: "weekly_plan" as const,
					// A real date, not a weekday name: the plan is for one specific
					// week, and a calendar needs something it can sort.
					plannedFor: dayToDate(monday, post.day),
					angle: post.angle,
					channel: row.channel,
					format: post.format,
					visualBrief: post.visual,
					language: plan.language.code,
					body: row.body,
					groupId: rows.length > 1 ? rows[0]?.id : null,
					status: "draft" as const,
					// `feedback` stays empty: it belongs to whoever reviews this.
				})),
			),
		)
		.returning({ id: contentItem.id });

	if (run) {
		await db
			.update(agentRun)
			.set({
				status: "succeeded",
				modelId: plan.modelId,
				output: { posts: saved.length, ids: saved.map((item) => item.id) },
				inputTokens: plan.cost.inputTokens,
				outputTokens: plan.cost.outputTokens,
				usd: plan.cost.usd.toFixed(6),
				finishedAt: new Date(),
				updatedAt: new Date(),
			})
			.where(eq(agentRun.id, run.id));
	}

	// Delivery after the work is recorded, so a Telegram failure cannot lose a
	// plan that was generated and stored.
	await deliver({
		recipients: recipients.map((r) => Number(r.telegramUserId)),
		brandName: brand.name,
		weekStarting: monday,
		autoImages: kit.posting.autoImages,
		posts: ideas.map(({ post, rows }) => ({
			...post,
			id: rows[0]?.id ?? "",
		})),
	});

	return { status: "sent", posts: saved.length, usd: plan.cost.usd };
}

async function deliver(input: {
	recipients: number[];
	brandName: string;
	weekStarting: Date;
	autoImages: boolean;
	posts: (PlannedPost & { id: string })[];
}): Promise<void> {
	const telegram = getTelegram();
	const images = input.posts.filter((p) => p.format === "image").length;
	const videos = input.posts.filter((p) => p.format === "video").length;
	const isThisWeek =
		weekStart(new Date()).getTime() === input.weekStarting.getTime();

	const notes = [
		images > 0
			? input.autoImages
				? `🖼 ${images} image post${images === 1 ? "" : "s"}: the pictures follow in a few minutes.`
				: `🖼 ${images} image post${images === 1 ? "" : "s"}: send a photo as a reply to each.`
			: null,
		videos > 0
			? `🎬 ${videos} video post${videos === 1 ? "" : "s"}: each comes with a brief. Reply to it with the finished video, or upload it on the web.`
			: null,
	].filter((line): line is string => line !== null);

	for (const chatId of input.recipients) {
		await telegram
			.sendMessage({
				chatId,
				text: [
					`<b>${isThisWeek ? "This week" : `Week of ${input.weekStarting.toISOString().slice(0, 10)}`} for ${escapeHtml(input.brandName)}</b>`,
					`${input.posts.length} posts, waiting on you. Approve, edit or reject each one; a post on several channels is approved once for all of them.`,
					...notes,
				].join("\n"),
			})
			.catch(() => {});

		for (const post of input.posts) {
			if (!post.id) continue;

			await telegram
				.sendMessage({
					chatId,
					text: truncateForTelegram(
						[
							`<b>${escapeHtml(post.day)}</b> — <i>${escapeHtml(post.angle)}</i>`,
							formatLine(post.format, post.channels),
							"",
							escapeHtml(post.body),
							// Adapted captions: the other channels' versions, to read
							// before approving. Edit them on the web.
							...post.channels.slice(1).flatMap((channel) => {
								const text = post.bodies[channel];
								return text && text !== post.body
									? [
											"",
											`<b>${escapeHtml(POST_CHANNEL_LABELS[channel])} version:</b>`,
											escapeHtml(text),
										]
									: [];
							}),
							...(post.visual?.kind === "video"
								? ["", ...videoBriefLines(post.visual)]
								: []),
							"",
							draftFooter(post.id, `${post.day} · ${post.angle}`),
						].join("\n"),
					),
					replyMarkup: draftKeyboard(post.id),
				})
				.catch(() => {});
		}
	}
}

/**
 * Every organization the scheduler should consider.
 *
 * Filtering happens inside `runWeeklyPlan` rather than here so each skip is
 * explained rather than silently excluded by a query.
 */
export async function organizationsToPlan(): Promise<
	{ id: string; name: string }[]
> {
	return (
		getDb()
			.select({ id: organization.id, name: organization.name })
			.from(organization)
			.innerJoin(
				orgModule,
				and(
					eq(orgModule.orgId, organization.id),
					eq(orgModule.module, "content"),
				),
			)
			// A suspended workspace, or one without Content Studio, gets
			// nothing — and costs nothing.
			.where(
				and(
					eq(organization.status, "active"),
					eq(orgModule.enabled, true),
					sql`(${orgModule.paidUntil} is null or ${orgModule.paidUntil} >= current_date)`,
				),
			)
			.orderBy(sql`${organization.createdAt} asc`)
	);
}
