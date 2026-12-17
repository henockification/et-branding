import { draftPost } from "@et/agents";
import {
	POST_CHANNEL_LABELS,
	type PostChannel,
	videoBriefSchema,
} from "@et/core";
import {
	agentRun,
	and,
	asc,
	type ContentItem,
	contentItem,
	eq,
	getDb,
	inArray,
	organization,
	orgModule,
	sql,
} from "@et/db";
import { escapeHtml, formatRef, truncateForTelegram } from "@et/telegram";
import { loadBrandKit } from "#/server/brand-kit-store";
import { getPhoto } from "#/server/media";
import { hasModule } from "#/server/modules";
import { postingPilotOrgs } from "#/server/pilot";
import { autoChannels } from "#/server/social/auto-channels";
import { getTelegram } from "#/server/telegram/client";
import {
	draftFooter,
	draftKeyboard,
	formatLine,
	loadBrandContext,
	postedKeyboard,
	videoBriefLines,
} from "#/server/telegram/context";
import { dayLabel } from "#/server/telegram/post-media";
import { approverChats } from "#/server/telegram/recipients";
import { runWeeklyPlan } from "#/server/telegram/weekly";

/**
 * The daily check: what keeps posting from quietly stopping.
 *
 * Once a day per workspace, from 08:00 in Addis:
 * 1. Today's approved post is handed over ready to post — the file at full
 *    quality and the caption on its own to copy — with ✅ Posted / ⏭ Skip.
 * 2. Anything due in the next two days that is not ready gets a nudge: a draft
 *    nobody approved, a video post with no video, an image post with no
 *    picture that will not get one automatically.
 * 3. A planned post that was rejected and left its day empty gets a
 *    replacement draft.
 * 4. On Saturday, next week is planned, so there is a weekend to review it.
 *
 * Run from the daily 08:00 cron, one workspace per run, so the invocation
 * stays within the Workers free plan's outbound-request limit. With more than
 * one pilot workspace this needs a run per workspace (a second cron time).
 * The `agent_runs` row keyed on the date is both the once-a-day guard and the
 * log.
 */

const AGENT = "daily_check";

/** Addis Ababa is UTC+3 all year. */
const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;
const START_HOUR = 8;

/** Telegram's limit for a bot sending a file. */
const MAX_SEND_BYTES = 50 * 1024 * 1024;

const LOOKAHEAD_DAYS = 2;

export function addisDate(now: Date, plusDays = 0): string {
	const shifted = new Date(now.getTime() + ADDIS_OFFSET_MS);
	shifted.setUTCDate(shifted.getUTCDate() + plusDays);
	return shifted.toISOString().slice(0, 10);
}

export function addisHour(now: Date): number {
	return new Date(now.getTime() + ADDIS_OFFSET_MS).getUTCHours();
}

function isAddisSaturday(now: Date): boolean {
	return new Date(now.getTime() + ADDIS_OFFSET_MS).getUTCDay() === 6;
}

/** The next workspace whose check has not run today, or null. */
async function nextWorkspace(today: string): Promise<string | null> {
	const pilot = postingPilotOrgs();
	if (pilot?.length === 0) return null;
	const [row] = await getDb()
		.select({ id: organization.id })
		.from(organization)
		.innerJoin(
			orgModule,
			and(
				eq(orgModule.orgId, organization.id),
				eq(orgModule.module, "content"),
			),
		)
		.where(
			and(
				eq(organization.status, "active"),
				eq(orgModule.enabled, true),
				...(pilot ? [inArray(organization.id, pilot)] : []),
				sql`(${orgModule.paidUntil} is null or ${orgModule.paidUntil} >= current_date)`,
				sql`not exists (
					select 1 from ${agentRun} r
					where r.org_id = ${organization.id}
					and r.agent = ${AGENT}
					and r.input->>'date' = ${today}
				)`,
			),
		)
		.orderBy(asc(organization.createdAt))
		.limit(1);
	return row?.id ?? null;
}

/** Called from the daily cron. Does at most one workspace. */
export async function runDailyChecks(now = new Date()): Promise<void> {
	if (addisHour(now) < START_HOUR) return;
	const today = addisDate(now);
	const orgId = await nextWorkspace(today);
	if (!orgId) return;

	const db = getDb();
	const [run] = await db
		.insert(agentRun)
		.values({ orgId, agent: AGENT, input: { date: today }, status: "running" })
		.returning({ id: agentRun.id });

	try {
		const output = await checkWorkspace(orgId, now);
		if (run) {
			await db
				.update(agentRun)
				.set({
					status: "succeeded",
					output,
					finishedAt: new Date(),
					updatedAt: new Date(),
				})
				.where(eq(agentRun.id, run.id));
		}
	} catch (error) {
		console.error(`daily check ${orgId}: failed`, error);
		if (run) {
			await db
				.update(agentRun)
				.set({
					status: "failed",
					error: (error instanceof Error ? error.message : String(error)).slice(
						0,
						500,
					),
					finishedAt: new Date(),
					updatedAt: new Date(),
				})
				.where(eq(agentRun.id, run.id));
		}
	}
}

export type Upcoming = Pick<
	ContentItem,
	| "id"
	| "status"
	| "plannedFor"
	| "angle"
	| "format"
	| "channel"
	| "body"
	| "media"
	| "visualBrief"
	| "origin"
	| "feedback"
	| "language"
>;

async function checkWorkspace(
	orgId: string,
	now: Date,
): Promise<Record<string, unknown>> {
	const chats = await approverChats(orgId);
	if (chats.length === 0) return { skipped: "nobody on Telegram" };

	const today = addisDate(now);
	const last = addisDate(now, LOOKAHEAD_DAYS);
	const items: (Upcoming & { groupId: string | null })[] = await getDb()
		.select({
			id: contentItem.id,
			groupId: contentItem.groupId,
			status: contentItem.status,
			plannedFor: contentItem.plannedFor,
			angle: contentItem.angle,
			format: contentItem.format,
			channel: contentItem.channel,
			body: contentItem.body,
			media: contentItem.media,
			visualBrief: contentItem.visualBrief,
			origin: contentItem.origin,
			feedback: contentItem.feedback,
			language: contentItem.language,
		})
		.from(contentItem)
		.where(
			and(
				eq(contentItem.orgId, orgId),
				sql`${contentItem.plannedFor} between ${today} and ${last}`,
			),
		)
		.orderBy(asc(contentItem.plannedFor), asc(contentItem.createdAt));

	const live = items.filter(
		(item) => item.status === "draft" || item.status === "approved",
	);
	const handedOver: string[] = [];

	// 1. Today's posts, ready to go. Those the app posts itself are left to
	// the 10:00 run and only mentioned; the rest are handed over to post.
	const automaticChannels: string[] = await autoChannels(orgId).catch(() => []);
	const postsItself = (item: Upcoming) =>
		automaticChannels.includes(item.channel);
	const automatic: string[] = [];
	for (const item of live) {
		if (item.plannedFor !== today || item.status !== "approved") continue;
		if (item.format === "video" && !hasMedia(item, "video")) continue;
		if (postsItself(item)) {
			automatic.push(
				POST_CHANNEL_LABELS[item.channel as PostChannel] ?? item.channel,
			);
			continue;
		}
		await handOver(chats, item);
		handedOver.push(item.id);
	}

	// 2. What is not ready yet.
	const kit = await loadBrandKit(orgId);
	const imagesAutomatic =
		kit.posting.autoImages && (await hasModule(orgId, "marketing"));
	const notes: string[] = [];
	const videoBriefs: Upcoming[] = [];

	for (const item of live) {
		// A post on several channels is reminded about once, by its main post.
		if (item.groupId && item.groupId !== item.id) continue;
		const when = escapeHtml(dayLabel(item.plannedFor));
		if (item.status === "draft") {
			notes.push(`• ${when} is still a draft waiting for approval.`);
		}
		if (item.format === "video" && !hasMedia(item, "video")) {
			videoBriefs.push(item);
		}
		if (
			item.format === "image" &&
			!hasMedia(item, "photo") &&
			!hasMedia(item, "generated") &&
			!imagesAutomatic
		) {
			notes.push(
				`• ${when} needs a photo: reply to its draft with one. <i>${formatRef(item.id, "draft")}</i>`,
			);
		}
	}

	// 3. A rejected planned post that left its day empty.
	let replaced: string | null = null;
	const saturday = isAddisSaturday(now);
	if (!saturday) {
		const gap = items.find(
			(item) =>
				item.status === "rejected" &&
				item.origin === "weekly_plan" &&
				!items.some(
					(other) =>
						other.plannedFor === item.plannedFor && other.status !== "rejected",
				),
		);
		if (gap) replaced = await replaceRejected(orgId, chats, gap);
	}

	if (automatic.length > 0) {
		notes.unshift(
			`• Today's ${escapeHtml(automatic.join(" and "))} post goes out by itself at 10:00.`,
		);
	}

	const telegram = getTelegram();
	if (notes.length > 0) {
		for (const chatId of chats) {
			await telegram
				.sendMessage({
					chatId,
					text: truncateForTelegram(
						[
							automatic.length > 0 && notes.length === 1
								? "<b>Today</b>"
								: "<b>Coming up</b>",
							...notes,
						].join("\n"),
					),
				})
				.catch(() => {});
		}
	}
	for (const item of videoBriefs) {
		const brief = videoBriefSchema.safeParse(item.visualBrief);
		for (const chatId of chats) {
			await telegram
				.sendMessage({
					chatId,
					text: truncateForTelegram(
						[
							`<b>🎬 ${escapeHtml(dayLabel(item.plannedFor))} needs its video</b>`,
							formatLine("video", item.channel),
							"",
							escapeHtml(item.body),
							"",
							...(brief.success
								? videoBriefLines(brief.data)
								: [
										"<i>Reply to this message with the finished video to attach it.</i>",
									]),
							`<i>${formatRef(item.id, "draft")}</i>`,
						].join("\n"),
					),
				})
				.catch(() => {});
		}
	}

	// 4. Saturday: next week, so there is a weekend to review it.
	let nextWeek: string | null = null;
	if (saturday) {
		const outcome = await runWeeklyPlan({ orgId, now, nextWeek: true });
		nextWeek =
			outcome.status === "sent" ? `planned ${outcome.posts}` : outcome.reason;
	}

	return {
		handedOver,
		automatic,
		notes: notes.length,
		videoReminders: videoBriefs.length,
		replaced,
		nextWeek,
	};
}

function hasMedia(item: Upcoming, kind: "photo" | "generated" | "video") {
	return (item.media ?? []).some((media) => media.kind === kind);
}

/** The file to post, at full quality, and the caption on its own to copy. */
export async function handOver(chats: number[], item: Upcoming): Promise<void> {
	const telegram = getTelegram();
	const channel =
		POST_CHANNEL_LABELS[item.channel as PostChannel] ?? item.channel;
	const header = [
		`<b>📣 Today on ${escapeHtml(channel)}</b>`,
		item.angle ? `<i>${escapeHtml(item.angle)}</i>` : "",
	]
		.filter(Boolean)
		.join("\n");

	const media = (item.media ?? []).find((m) =>
		item.format === "video" ? m.kind === "video" : m.kind !== "video",
	);
	let file: {
		bytes: Uint8Array<ArrayBuffer>;
		mime: string;
		name: string;
		video: boolean;
	} | null = null;
	if (media) {
		const key =
			media.kind === "photo"
				? media.selected === "original"
					? media.originalKey
					: media.polishedKey
				: media.key;
		const bytes = await getPhoto(key);
		if (bytes && bytes.byteLength <= MAX_SEND_BYTES) {
			const mime = media.kind === "photo" ? "image/jpeg" : media.mime;
			const extension = mime.split("/")[1]?.replace("jpeg", "jpg") ?? "bin";
			file = {
				bytes,
				mime,
				name: `${item.plannedFor ?? "post"}-${channel.toLowerCase()}.${extension}`,
				video: media.kind === "video",
			};
		}
	}

	const tooBig = media && !file;
	for (const chatId of chats) {
		try {
			if (file?.video) {
				await telegram.sendVideo({
					chatId,
					video: file.bytes,
					mime: file.mime,
					filename: file.name,
					caption: header,
				});
			} else if (file) {
				// As a document, so it arrives uncompressed for posting elsewhere.
				await telegram.sendDocument({
					chatId,
					document: file.bytes,
					mime: file.mime,
					filename: file.name,
					caption: header,
				});
			} else {
				await telegram.sendMessage({
					chatId,
					text: tooBig
						? `${header}\n\nThe file is too big to send here — download it from the web app.`
						: header,
				});
			}
			// The caption alone, so a long-press copies exactly what to post.
			await telegram.sendMessage({
				chatId,
				text: truncateForTelegram(escapeHtml(item.body)),
				replyMarkup: postedKeyboard(item.id),
			});
		} catch (error) {
			console.error(`daily hand-off ${item.id}: send failed`, error);
		}
	}
}

/** Writes a new draft for a planned day whose post was rejected. */
async function replaceRejected(
	orgId: string,
	chats: number[],
	rejected: Upcoming,
): Promise<string | null> {
	const loaded = await loadBrandContext(orgId);
	if (!loaded) return null;

	const draft = await draftPost({
		brand: loaded.brand,
		brief: [
			`Write a post for this slot in the weekly plan: ${rejected.angle ?? "a post for the brand"}.`,
			"An earlier version was rejected — take a clearly different approach.",
			rejected.feedback ? `Why it was rejected: ${rejected.feedback}` : "",
			`The rejected version, for reference only:\n${rejected.body}`,
		]
			.filter(Boolean)
			.join("\n\n"),
	});

	const [item] = await getDb()
		.insert(contentItem)
		.values({
			orgId,
			type: "post",
			origin: "weekly_plan",
			plannedFor: rejected.plannedFor,
			angle: rejected.angle,
			channel: rejected.channel,
			format: rejected.format,
			visualBrief: rejected.visualBrief,
			language: draft.language.code,
			body: draft.output.slice(0, 3000),
			status: "draft",
		})
		.returning({ id: contentItem.id });
	if (!item) return null;

	const telegram = getTelegram();
	const when = dayLabel(rejected.plannedFor);
	for (const chatId of chats) {
		await telegram
			.sendMessage({
				chatId,
				text: truncateForTelegram(
					[
						`<b>A new draft for ${escapeHtml(when)}</b> — the last one was rejected, so the day was empty.`,
						formatLine(rejected.format, rejected.channel),
						"",
						escapeHtml(draft.output),
						"",
						draftFooter(item.id, rejected.angle ?? "Replacement"),
					].join("\n"),
				),
				replyMarkup: draftKeyboard(item.id),
			})
			.catch(() => {});
	}
	return item.id;
}
