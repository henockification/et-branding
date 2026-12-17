import { POST_CHANNEL_LABELS, type PostChannel } from "@et/core";
import {
	and,
	asc,
	type ContentMedia,
	contentItem,
	eq,
	getDb,
	inArray,
	postPublication,
	sql,
} from "@et/db";
import { escapeHtml } from "@et/telegram";
import { mediaSource, socialJpeg } from "#/server/media";
import { isPostingPilot, postingPilotOrgs } from "#/server/pilot";
import { deferWork } from "#/server/request-context";
import {
	loadMetaChannel,
	type MetaChannel,
	markChannelExpired,
} from "#/server/social/channels";
import {
	LinkedInError,
	type LinkedInMedia,
	publishToLinkedIn,
} from "#/server/social/linkedin";
import { loadLinkedInChannel } from "#/server/social/linkedin-channels";
import {
	createInstagramContainer,
	instagramContainerState,
	MetaError,
	type Published,
	publishInstagramContainer,
	publishToFacebook,
} from "#/server/social/meta";
import { mediaKey, publicMediaUrl } from "#/server/social/public-media";
import { tell } from "#/server/telegram/client";
import {
	addisDate,
	addisHour,
	handOver,
	type Upcoming,
} from "#/server/telegram/daily";
import { approverChats } from "#/server/telegram/recipients";

/**
 * Publishing approved posts to Facebook, Instagram and LinkedIn.
 *
 * Nothing goes out without a human's approval. An approved post goes out on
 * its planned day at 10:00 Addis; one approved later that day goes out as
 * soon as it is approved; "Post now" sends one at once. Every attempt is a
 * `post_publications` row, and every outcome is told on Telegram. When the
 * app cannot post, the post is handed over on Telegram to post by hand, as
 * before, so a day is never silently missed.
 */

export type PublishTarget = "facebook" | "instagram" | "linkedin";

/** 10:00 Addis: after the 08:00 check, with time to approve a late draft. */
export const PUBLISH_HOUR = 10;

/**
 * Posts per cron run. Each costs roughly fifteen subrequests (database,
 * Graph, Telegram), and the free Workers plan allows fifty per run. A
 * LinkedIn video takes the whole run: it goes up in parts, a request each.
 */
const MAX_PER_RUN = 2;

/** A LinkedIn attempt has no container to resume; past this it was lost. */
const LOST_ATTEMPT_MS = 15 * 60 * 1000;

/** How long to wait for Instagram to take a file, inside one run. */
const CONTAINER_POLLS = { image: 3, video: 5 } as const;
const CONTAINER_WAIT_MS = { image: 1500, video: 4000 } as const;

/** A container Instagram has not finished in this long is given up on. */
const CONTAINER_GIVE_UP_MS = 6 * 60 * 60 * 1000;

const TARGET_LABEL: Record<PublishTarget, string> = {
	facebook: "Facebook",
	instagram: "Instagram",
	linkedin: "LinkedIn",
};

/** Whose sign-in a lapsed token belongs to, for the reconnect message. */
const PROVIDER_LABEL: Record<PublishTarget, string> = {
	facebook: "Facebook",
	instagram: "Facebook",
	linkedin: "LinkedIn",
};

export function publishTarget(channel: string): PublishTarget | null {
	return channel === "facebook" ||
		channel === "instagram" ||
		channel === "linkedin"
		? channel
		: null;
}

type PostRow = Upcoming & { orgId: string };

async function loadPost(itemId: string): Promise<PostRow | null> {
	const [item] = await getDb()
		.select({
			id: contentItem.id,
			orgId: contentItem.orgId,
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
		.where(eq(contentItem.id, itemId))
		.limit(1);
	return item ?? null;
}

/** The file that goes with the post, matching its format. */
function postMedia(item: PostRow): ContentMedia | null {
	const media = item.media ?? [];
	if (item.format === "video") {
		return media.find((m) => m.kind === "video") ?? null;
	}
	if (item.format === "image") {
		return (
			media.find((m) => m.kind === "photo") ??
			media.find((m) => m.kind === "generated") ??
			null
		);
	}
	return null;
}

export type PublishOutcome =
	| { status: "published"; target: PublishTarget; permalink: string | null }
	| { status: "processing"; target: PublishTarget }
	| { status: "failed"; target: PublishTarget; error: string }
	/** Not something the app posts: channel not connected, not in the pilot, … */
	| { status: "skipped"; reason: string }
	/** Already published, or another attempt is under way. */
	| { status: "busy" };

/**
 * Takes the post's row in `post_publications` for this attempt. A first
 * attempt inserts it; a retry may only take over a failed one, so two
 * triggers landing together cannot both post.
 */
async function claim(
	item: PostRow,
	target: PublishTarget,
	integrationId: string,
): Promise<string | null> {
	const now = new Date();
	const [row] = await getDb()
		.insert(postPublication)
		.values({
			orgId: item.orgId,
			contentItemId: item.id,
			integrationId,
			target,
			status: "publishing",
			attempts: 1,
			attemptedAt: now,
		})
		.onConflictDoUpdate({
			target: [postPublication.contentItemId, postPublication.target],
			set: {
				integrationId,
				status: "publishing",
				attempts: sql`${postPublication.attempts} + 1`,
				attemptedAt: now,
				containerId: null,
				error: null,
				updatedAt: now,
			},
			setWhere: eq(postPublication.status, "failed"),
		})
		.returning({ id: postPublication.id });
	return row?.id ?? null;
}

function errorText(error: unknown): string {
	const text = error instanceof Error ? error.message : String(error);
	return text.slice(0, 500);
}

/**
 * Publishes one approved post to the platform its channel names. Never
 * throws: every outcome is recorded and told.
 */
export async function publishItem(itemId: string): Promise<PublishOutcome> {
	const item = await loadPost(itemId);
	if (!item) return { status: "skipped", reason: "not found" };
	if (item.status !== "approved") {
		return { status: "skipped", reason: "not approved" };
	}
	const target = publishTarget(item.channel);
	if (!target) return { status: "skipped", reason: "not a social channel" };
	if (!isPostingPilot(item.orgId)) {
		return { status: "skipped", reason: "not in the pilot" };
	}
	if (target === "linkedin") return publishLinkedIn(item);
	const channel = await loadMetaChannel(item.orgId);
	if (!channel) return { status: "skipped", reason: "not connected" };
	if (target === "instagram" && !channel.instagram) {
		return { status: "skipped", reason: "no Instagram account" };
	}

	const publicationId = await claim(item, target, channel.integrationId);
	if (!publicationId) return { status: "busy" };

	try {
		const media = postMedia(item);
		if (item.format !== "text" && !media) {
			throw new Error(
				item.format === "video"
					? "The post has no video attached."
					: "The post has no picture attached.",
			);
		}
		if (target === "instagram" && !media) {
			throw new Error("Instagram needs a picture or a video.");
		}
		const file = media
			? {
					kind:
						media.kind === "video" ? ("video" as const) : ("image" as const),
					url: await publicMediaUrl(media),
				}
			: null;

		if (target === "facebook") {
			const published = await publishToFacebook({
				pageId: channel.pageId,
				pageToken: channel.pageToken,
				message: item.body,
				media: file,
			});
			await recordPublished(publicationId, item, target, published);
			return { status: "published", target, permalink: published.permalink };
		}

		// Instagram: a container first, then publish once it is ready.
		if (!file || !channel.instagram)
			throw new Error("Instagram is not set up.");
		const containerId = await createInstagramContainer({
			igUserId: channel.instagram.id,
			pageToken: channel.pageToken,
			caption: item.body,
			media: file,
		});
		await getDb()
			.update(postPublication)
			.set({ containerId, updatedAt: new Date() })
			.where(eq(postPublication.id, publicationId));

		const finished = await finishContainer({
			publicationId,
			item,
			channel,
			containerId,
			polls: CONTAINER_POLLS[file.kind],
			waitMs: CONTAINER_WAIT_MS[file.kind],
		});
		return finished;
	} catch (error) {
		return recordFailed(publicationId, item, target, channel, error);
	}
}

/** LinkedIn takes the file itself, read straight from storage. */
async function publishLinkedIn(item: PostRow): Promise<PublishOutcome> {
	const target = "linkedin" as const;
	const channel = await loadLinkedInChannel(item.orgId);
	if (!channel) return { status: "skipped", reason: "not connected" };

	const publicationId = await claim(item, target, channel.integrationId);
	if (!publicationId) return { status: "busy" };

	try {
		const media = postMedia(item);
		if (item.format !== "text" && !media) {
			throw new Error(
				item.format === "video"
					? "The post has no video attached."
					: "The post has no picture attached.",
			);
		}
		let file: LinkedInMedia | null = null;
		if (media?.kind === "video") {
			const source = await mediaSource(media.key);
			if (!source) throw new Error("The video file is missing.");
			file = { kind: "video", source };
		} else if (media) {
			const bytes = await socialJpeg(mediaKey(media));
			if (!bytes) throw new Error("The picture couldn't be read.");
			file = { kind: "image", bytes };
		}
		const published = await publishToLinkedIn({
			token: channel.token,
			author: channel.author,
			text: item.body,
			media: file,
		});
		await recordPublished(publicationId, item, target, published);
		return { status: "published", target, permalink: published.permalink };
	} catch (error) {
		return recordFailed(publicationId, item, target, channel, error);
	}
}

async function sleep(ms: number): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Checks an Instagram container a few times and publishes it when ready.
 * Still processing at the end leaves the row `publishing` for
 * `settlePublications` to finish.
 */
async function finishContainer(input: {
	publicationId: string;
	item: PostRow;
	channel: MetaChannel;
	containerId: string;
	polls: number;
	waitMs: number;
}): Promise<PublishOutcome> {
	const { channel, item } = input;
	const igUserId = channel.instagram?.id;
	if (!igUserId) throw new Error("Instagram is not set up.");

	for (let poll = 0; poll < input.polls; poll++) {
		if (poll > 0) await sleep(input.waitMs);
		const { state, detail } = await instagramContainerState(
			input.containerId,
			channel.pageToken,
		);
		if (state === "failed") {
			throw new Error(`Instagram couldn't use the file: ${detail}`);
		}
		if (state === "ready") {
			const published = await publishInstagramContainer({
				igUserId,
				pageToken: channel.pageToken,
				containerId: input.containerId,
			});
			await recordPublished(input.publicationId, item, "instagram", published);
			return {
				status: "published",
				target: "instagram",
				permalink: published.permalink,
			};
		}
	}
	return { status: "processing", target: "instagram" };
}

async function recordPublished(
	publicationId: string,
	item: PostRow,
	target: PublishTarget,
	published: Published,
): Promise<void> {
	const now = new Date();
	const db = getDb();
	await db
		.update(postPublication)
		.set({
			status: "published",
			externalId: published.externalId,
			permalink: published.permalink,
			publishedAt: now,
			error: null,
			updatedAt: now,
		})
		.where(eq(postPublication.id, publicationId));
	await db
		.update(contentItem)
		.set({ status: "published", publishedAt: now, updatedAt: now })
		.where(
			and(eq(contentItem.id, item.id), eq(contentItem.status, "approved")),
		);

	const chats = await approverChats(item.orgId);
	const line = [
		`✅ <b>Posted to ${TARGET_LABEL[target]}</b>`,
		item.angle ? `<i>${escapeHtml(item.angle)}</i>` : "",
		published.permalink
			? `<a href="${escapeHtml(published.permalink)}">See the post</a>`
			: "",
	]
		.filter(Boolean)
		.join("\n");
	for (const chatId of chats) await tell(chatId, line);
}

/**
 * Records a failure and hands the post over on Telegram, so it can still go
 * out by hand today.
 */
async function recordFailed(
	publicationId: string,
	item: PostRow,
	target: PublishTarget,
	channel: { integrationId: string },
	error: unknown,
): Promise<PublishOutcome> {
	console.error(`publish ${item.id} to ${target}: failed`, error);
	const message = errorText(error);
	const expired =
		(error instanceof MetaError || error instanceof LinkedInError) &&
		error.tokenInvalid;
	await getDb()
		.update(postPublication)
		.set({ status: "failed", error: message, updatedAt: new Date() })
		.where(eq(postPublication.id, publicationId));
	if (expired) await markChannelExpired(channel.integrationId);

	const chats = await approverChats(item.orgId);
	const note = [
		`⚠️ <b>Couldn't post to ${TARGET_LABEL[target]}</b>`,
		escapeHtml(message),
		expired
			? `The connection to ${PROVIDER_LABEL[target]} has lapsed. An owner can reconnect it on the Channels page.`
			: "You can retry from the web app, or post it by hand:",
	].join("\n");
	for (const chatId of chats) await tell(chatId, note);
	if (chats.length > 0) {
		await handOver(chats, item).catch((handOverError) => {
			console.error(`publish ${item.id}: hand-over failed`, handOverError);
		});
	}
	return { status: "failed", target, error: message };
}

/**
 * Finishes Instagram posts whose file was still processing. Runs with the
 * daily publish and whenever the content page is opened, never on a timer.
 */
export async function settlePublications(orgId?: string): Promise<number> {
	const pending = await getDb()
		.select({
			id: postPublication.id,
			orgId: postPublication.orgId,
			contentItemId: postPublication.contentItemId,
			target: postPublication.target,
			containerId: postPublication.containerId,
			attemptedAt: postPublication.attemptedAt,
		})
		.from(postPublication)
		.where(
			and(
				eq(postPublication.status, "publishing"),
				...(orgId ? [eq(postPublication.orgId, orgId)] : []),
				// Leave attempts that are still running to themselves.
				sql`${postPublication.attemptedAt} < now() - interval '1 minute'`,
			),
		)
		.orderBy(asc(postPublication.attemptedAt))
		.limit(3);

	let settled = 0;
	for (const row of pending) {
		// Only Instagram leaves work to resume. Anything else still marked
		// publishing was cut off mid-attempt; once it is clearly not running,
		// it is a failure a person can retry.
		if (row.target !== "instagram") {
			const age = Date.now() - (row.attemptedAt?.getTime() ?? 0);
			if (age < LOST_ATTEMPT_MS) continue;
			await getDb()
				.update(postPublication)
				.set({
					status: "failed",
					error: "The attempt was interrupted before it finished.",
					updatedAt: new Date(),
				})
				.where(eq(postPublication.id, row.id));
			settled++;
			continue;
		}
		const item = await loadPost(row.contentItemId);
		const channel = item ? await loadMetaChannel(row.orgId) : null;
		if (!item || !channel || !row.containerId) {
			await getDb()
				.update(postPublication)
				.set({
					status: "failed",
					error: "The attempt was interrupted before it finished.",
					updatedAt: new Date(),
				})
				.where(eq(postPublication.id, row.id));
			settled++;
			continue;
		}
		try {
			const outcome = await finishContainer({
				publicationId: row.id,
				item,
				channel,
				containerId: row.containerId,
				polls: 1,
				waitMs: 0,
			});
			const age = Date.now() - (row.attemptedAt?.getTime() ?? 0);
			if (outcome.status === "processing" && age > CONTAINER_GIVE_UP_MS) {
				throw new Error("Instagram never finished processing the video.");
			}
			if (outcome.status !== "processing") settled++;
		} catch (error) {
			await recordFailed(row.id, item, "instagram", channel, error);
			settled++;
		}
	}
	return settled;
}

/**
 * The 10:00 run: today's approved posts go out; today's posts still waiting
 * for approval are pointed out, since approving them now sends them at once.
 */
export async function runPublishSlot(
	now = new Date(),
	options: { remindWaiting?: boolean } = {},
): Promise<void> {
	const remindWaiting = options.remindWaiting ?? true;
	if (addisHour(now) < PUBLISH_HOUR) return;
	const pilot = postingPilotOrgs();
	if (pilot?.length === 0) return;
	const today = addisDate(now);

	const due = await getDb()
		.select({
			id: contentItem.id,
			orgId: contentItem.orgId,
			status: contentItem.status,
			channel: contentItem.channel,
			format: contentItem.format,
		})
		.from(contentItem)
		.where(
			and(
				eq(contentItem.plannedFor, today),
				inArray(contentItem.status, ["approved", "draft"]),
				inArray(contentItem.channel, ["facebook", "instagram", "linkedin"]),
				...(pilot ? [inArray(contentItem.orgId, pilot)] : []),
				// Each post is tried once by the run; a failure is retried by a person.
				sql`not exists (
					select 1 from ${postPublication} p
					where p.content_item_id = ${contentItem.id}
				)`,
			),
		)
		.orderBy(asc(contentItem.createdAt))
		.limit(10);

	let spent = 0;
	const waiting = new Map<string, string[]>();
	const connected = new Map<string, boolean>();
	for (const item of due) {
		const provider = item.channel === "linkedin" ? "linkedin" : "meta";
		const key = `${item.orgId}:${provider}`;
		if (!connected.has(key)) {
			const channel =
				provider === "linkedin"
					? await loadLinkedInChannel(item.orgId).catch(() => null)
					: await loadMetaChannel(item.orgId).catch(() => null);
			connected.set(key, Boolean(channel));
		}
		// Not connected: the 08:00 check already handed it over on Telegram.
		if (!connected.get(key)) continue;

		if (item.status === "draft") {
			const label =
				POST_CHANNEL_LABELS[item.channel as PostChannel] ?? item.channel;
			waiting.set(item.orgId, [...(waiting.get(item.orgId) ?? []), label]);
			continue;
		}
		const cost =
			item.channel === "linkedin" && item.format === "video" ? MAX_PER_RUN : 1;
		if (spent + cost > MAX_PER_RUN) continue;
		await publishItem(item.id);
		spent += cost;
	}

	for (const [orgId, channels] of remindWaiting ? waiting : []) {
		const chats = await approverChats(orgId);
		const text = `⏸ Today's ${channels.join(" and ")} post is still a draft, so it didn't go out at ${PUBLISH_HOUR}:00. Approve it and it goes out right away.`;
		for (const chatId of chats) await tell(chatId, text);
	}

	await settlePublications().catch((error) => {
		console.error("publish: settling failed", error);
	});
}

/**
 * After an approval: a post for today whose 10:00 slot has already passed
 * goes out now instead of waiting a day. Earlier approvals wait for the slot.
 */
export async function publishIfDue(itemId: string): Promise<void> {
	const [item] = await getDb()
		.select({
			orgId: contentItem.orgId,
			plannedFor: contentItem.plannedFor,
			channel: contentItem.channel,
		})
		.from(contentItem)
		.where(eq(contentItem.id, itemId))
		.limit(1);
	if (!item || !publishTarget(item.channel) || !isPostingPilot(item.orgId)) {
		return;
	}
	const now = new Date();
	if (item.plannedFor !== addisDate(now) || addisHour(now) < PUBLISH_HOUR) {
		return;
	}
	await publishItem(itemId);
}

/** `publishIfDue` after the response, so approving stays instant. */
export async function afterApproval(itemId: string): Promise<void> {
	const work = publishIfDue(itemId).catch((error) => {
		console.error(`publish after approval ${itemId}: failed`, error);
	});
	if (!deferWork(work)) await work;
}

/**
 * Sends one post to the approvers' Telegram now, to post by hand, for a
 * channel the app can't post to. False when nobody has Telegram connected.
 */
export async function handOverNow(itemId: string): Promise<boolean> {
	const item = await loadPost(itemId);
	if (!item) return false;
	const chats = await approverChats(item.orgId);
	if (chats.length === 0) return false;
	await handOver(chats, item);
	return true;
}
