import { triageComment } from "@et/agents";
import { POST_CHANNEL_LABELS, resolveReplies } from "@et/core";
import {
	agentRun,
	and,
	contentItem,
	desc,
	eq,
	getDb,
	gte,
	inArray,
	integration,
	isNotNull,
	postPublication,
	type SocialComment,
	socialComment,
	sql,
} from "@et/db";
import {
	callbackData,
	escapeHtml,
	formatRef,
	truncateForTelegram,
} from "@et/telegram";
import { loadBrandKit } from "#/server/brand-kit-store";
import { isPostingPilot } from "#/server/pilot";
import { deferWork } from "#/server/request-context";
import { loadMetaChannel, type MetaChannel } from "#/server/social/channels";
import {
	fetchText,
	MetaError,
	replyToComment,
	setCommentHidden,
} from "#/server/social/meta";
import { getTelegram } from "#/server/telegram/client";
import { loadBrandContext } from "#/server/telegram/context";
import { approverChats } from "#/server/telegram/recipients";

/**
 * Comments on a workspace's Facebook and Instagram posts, and the replies.
 *
 * Meta tells us about each new comment (a webhook, no polling). The AI sorts
 * it and drafts a reply; code decides what may happen without a person:
 * - spam is hidden;
 * - with replies on `auto`, a common question or a thank-you is answered,
 *   and a question it can't answer gets the brand's "we'll get back to you"
 *   while the real answer is left to a person;
 * - anything sensitive, and everything while on `ask`, waits for a person,
 *   on Telegram with buttons and in the Comments inbox.
 */

export type Platform = "facebook" | "instagram";

/** Most automatic replies per workspace per hour; past this, a person checks. */
const AUTO_REPLIES_PER_HOUR = 30;

/** Replies a person approved or wrote, shown to the AI as the voice to match. */
const EXAMPLE_LIMIT = 8;

export type IncomingComment = {
	platform: Platform;
	/** The Page id (Facebook) or Instagram account id it arrived for. */
	accountId: string;
	commentId: string;
	postId: string | null;
	parentId: string | null;
	authorId: string | null;
	authorName: string | null;
	message: string;
	createdAt: Date | null;
};

/** Workspaces whose connected Page (or its Instagram) the comment is for. */
async function workspacesFor(
	platform: Platform,
	accountId: string,
): Promise<string[]> {
	const rows = await getDb()
		.select({ orgId: integration.orgId })
		.from(integration)
		.where(
			and(
				eq(integration.provider, "meta"),
				eq(integration.status, "connected"),
				sql`${integration.metadata}->>'kind' = 'page'`,
				platform === "facebook"
					? eq(integration.externalId, accountId)
					: sql`${integration.metadata}->>'instagramId' = ${accountId}`,
			),
		);
	return [...new Set(rows.map((row) => row.orgId))];
}

/** Called for each comment Meta reports. Never throws. */
export async function receiveComment(event: IncomingComment): Promise<void> {
	try {
		for (const orgId of await workspacesFor(event.platform, event.accountId)) {
			await handleForWorkspace(orgId, event);
		}
	} catch (error) {
		console.error(`comment ${event.commentId}: failed`, error);
	}
}

async function handleForWorkspace(
	orgId: string,
	event: IncomingComment,
): Promise<void> {
	if (!isPostingPilot(orgId)) return;
	const kit = await loadBrandKit(orgId);
	const settings = resolveReplies(kit.posting.replies);
	if (settings.mode === "off") return;

	const channel = await loadMetaChannel(orgId);
	if (!channel) return;
	// Our own replies come back as comments too; never answer ourselves.
	if (
		event.authorId &&
		(event.authorId === channel.pageId ||
			event.authorId === channel.instagram?.id)
	) {
		return;
	}
	if (!event.message.trim()) return;

	const db = getDb();
	const [published] = event.postId
		? await db
				.select({ contentItemId: postPublication.contentItemId })
				.from(postPublication)
				.where(eq(postPublication.externalId, event.postId))
				.limit(1)
		: [];

	// Recorded first, and only once: Meta can deliver the same event twice.
	const [row] = await db
		.insert(socialComment)
		.values({
			orgId,
			integrationId: channel.integrationId,
			platform: event.platform,
			externalId: event.commentId,
			postExternalId: event.postId,
			contentItemId: published?.contentItemId ?? null,
			// On Facebook a top-level comment's parent is the post itself.
			parentExternalId:
				event.parentId && event.parentId !== event.postId
					? event.parentId
					: null,
			authorId: event.authorId,
			authorName: event.authorName,
			message: event.message.slice(0, 4000),
			commentedAt: event.createdAt,
		})
		.onConflictDoNothing()
		.returning();
	if (!row) return;

	await triageAndAct(row, channel, settings);
}

async function postText(
	row: SocialComment,
	channel: MetaChannel,
): Promise<string | null> {
	if (row.contentItemId) {
		const [item] = await getDb()
			.select({ body: contentItem.body })
			.from(contentItem)
			.where(eq(contentItem.id, row.contentItemId))
			.limit(1);
		if (item) return item.body;
	}
	return row.postExternalId
		? fetchText(row.postExternalId, channel.pageToken, row.platform as Platform)
		: null;
}

async function parentText(
	row: SocialComment,
	channel: MetaChannel,
): Promise<string | null> {
	if (!row.parentExternalId) return null;
	const [parent] = await getDb()
		.select({ message: socialComment.message })
		.from(socialComment)
		.where(
			and(
				eq(socialComment.platform, row.platform),
				eq(socialComment.externalId, row.parentExternalId),
			),
		)
		.limit(1);
	if (parent) return parent.message;
	return row.platform === "facebook"
		? fetchText(row.parentExternalId, channel.pageToken, "facebook")
		: null;
}

async function examplesFor(
	orgId: string,
): Promise<{ comment: string; reply: string }[]> {
	const rows = await getDb()
		.select({ message: socialComment.message, reply: socialComment.reply })
		.from(socialComment)
		.where(
			and(
				eq(socialComment.orgId, orgId),
				eq(socialComment.status, "replied"),
				isNotNull(socialComment.reviewedBy),
				isNotNull(socialComment.reply),
			),
		)
		.orderBy(desc(socialComment.repliedAt))
		.limit(EXAMPLE_LIMIT);
	return rows.map((r) => ({
		comment: r.message.slice(0, 300),
		reply: (r.reply ?? "").slice(0, 300),
	}));
}

async function autoRepliesLastHour(orgId: string): Promise<number> {
	const [row] = await getDb()
		.select({ count: sql<number>`count(*)::int` })
		.from(socialComment)
		.where(
			and(
				eq(socialComment.orgId, orgId),
				eq(socialComment.autoReplied, true),
				gte(socialComment.repliedAt, new Date(Date.now() - 60 * 60 * 1000)),
			),
		);
	return row?.count ?? 0;
}

async function triageAndAct(
	row: SocialComment,
	channel: MetaChannel,
	settings: { mode: "off" | "ask" | "auto"; guide: string; holding: string },
): Promise<void> {
	const db = getDb();
	const loaded = await loadBrandContext(row.orgId);
	if (!loaded) return;

	const [post, parent, examples] = await Promise.all([
		postText(row, channel),
		parentText(row, channel),
		examplesFor(row.orgId),
	]);

	let triage: Awaited<ReturnType<typeof triageComment>>;
	try {
		triage = await triageComment({
			brand: loaded.brand,
			guide: settings.guide,
			holding: settings.holding,
			platform: row.platform as Platform,
			post,
			parent,
			comment: { author: row.authorName, message: row.message },
			examples,
		});
	} catch (error) {
		// Unread by the AI is still a comment someone should see.
		console.error(`comment ${row.id}: triage failed`, error);
		await db
			.update(socialComment)
			.set({
				status: "pending",
				reason: "Post Brain couldn't read this one. Please take a look.",
				updatedAt: new Date(),
			})
			.where(eq(socialComment.id, row.id));
		await notify({ ...row, status: "pending" }, "needs you");
		return;
	}

	await db.insert(agentRun).values({
		orgId: row.orgId,
		agent: "comments",
		input: { commentId: row.id },
		status: "succeeded",
		modelId: triage.modelId,
		output: { category: triage.category, reason: triage.reason },
		inputTokens: triage.cost.inputTokens,
		outputTokens: triage.cost.outputTokens,
		usd: triage.cost.usd.toFixed(6),
		finishedAt: new Date(),
	});

	const base = {
		category: triage.category,
		reason: triage.reason,
		draftReply: triage.reply || null,
		updatedAt: new Date(),
	};

	if (triage.category === "spam") {
		let error: string | null = null;
		try {
			await setCommentHidden({
				platform: row.platform as Platform,
				commentId: row.externalId,
				hidden: true,
				pageToken: channel.pageToken,
			});
		} catch (caught) {
			error = caught instanceof Error ? caught.message : String(caught);
		}
		await db
			.update(socialComment)
			.set({ ...base, status: error ? "pending" : "hidden", error })
			.where(eq(socialComment.id, row.id));
		if (error) await notify({ ...row, ...base, status: "pending" }, "spam");
		return;
	}

	if (triage.category === "no_reply") {
		await db
			.update(socialComment)
			.set({ ...base, status: "ignored" })
			.where(eq(socialComment.id, row.id));
		return;
	}

	const canAuto =
		settings.mode === "auto" &&
		triage.reply.length > 0 &&
		(triage.category === "answer" || triage.category === "unsure") &&
		(await autoRepliesLastHour(row.orgId)) < AUTO_REPLIES_PER_HOUR;

	if (!canAuto) {
		await db
			.update(socialComment)
			.set({ ...base, status: "pending" })
			.where(eq(socialComment.id, row.id));
		await notify({ ...row, ...base, status: "pending" }, "needs you");
		return;
	}

	const held = triage.category === "unsure";
	const outcome = await send({ ...row, ...base }, channel, triage.reply, {
		auto: true,
		reviewedBy: null,
		held,
	});
	if (outcome.ok && held) {
		await notify(
			{ ...row, ...base, status: "held", reply: triage.reply },
			"held",
		);
	}
}

/**
 * Sends a reply and records it. `held` keeps the comment open: what went
 * out was only "we'll get back to you".
 */
async function send(
	row: SocialComment,
	channel: MetaChannel,
	message: string,
	options: { auto: boolean; reviewedBy: string | null; held?: boolean },
): Promise<{ ok: true } | { ok: false; error: string }> {
	const db = getDb();
	try {
		const replyId = await replyToComment({
			platform: row.platform as Platform,
			commentId: row.externalId,
			message,
			pageToken: channel.pageToken,
		});
		await db
			.update(socialComment)
			.set({
				status: options.held ? "held" : "replied",
				reply: message,
				replyExternalId: replyId,
				autoReplied: options.auto,
				repliedAt: new Date(),
				reviewedBy: options.reviewedBy,
				error: null,
				updatedAt: new Date(),
			})
			.where(eq(socialComment.id, row.id));
		return { ok: true };
	} catch (caught) {
		const error =
			caught instanceof MetaError
				? caught.message
				: caught instanceof Error
					? caught.message
					: String(caught);
		await db
			.update(socialComment)
			.set({
				status: options.auto ? "pending" : "failed",
				error: error.slice(0, 500),
				updatedAt: new Date(),
			})
			.where(eq(socialComment.id, row.id));
		if (options.auto) {
			await notify({ ...row, status: "pending" }, "needs you");
		}
		return { ok: false, error };
	}
}

const PLATFORM_LABEL: Record<Platform, string> = {
	facebook: POST_CHANNEL_LABELS.facebook,
	instagram: POST_CHANNEL_LABELS.instagram,
};

function commentKeyboard(
	row: SocialComment,
	kind: "needs you" | "held" | "spam",
) {
	const send =
		kind === "needs you" && row.draftReply
			? [
					{
						text: "✅ Send reply",
						callback_data: callbackData("comment_send", row.id),
					},
				]
			: [];
	return {
		inline_keyboard: [
			[
				...send,
				{
					text: kind === "held" ? "✏️ Write the answer" : "✏️ Write my own",
					callback_data: callbackData("comment_write", row.id),
				},
				{
					text: kind === "held" ? "✔️ Done" : "🙈 Leave it",
					callback_data: callbackData("comment_ignore", row.id),
				},
			],
		],
	};
}

/** Tells the approvers on Telegram about a comment that needs them. */
async function notify(
	row: SocialComment,
	kind: "needs you" | "held" | "spam",
): Promise<void> {
	const chats = await approverChats(row.orgId);
	if (chats.length === 0) return;
	const platform = PLATFORM_LABEL[row.platform as Platform] ?? row.platform;
	const header =
		kind === "held"
			? `💬 <b>${platform} comment — we said we'd get back to them</b>`
			: kind === "spam"
				? `🚫 <b>${platform} comment looks like spam, but I couldn't hide it</b>`
				: `💬 <b>${platform} comment needs you</b>`;
	const text = truncateForTelegram(
		[
			header,
			`<b>${escapeHtml(row.authorName ?? "Someone")}:</b> ${escapeHtml(row.message)}`,
			row.reason ? `<i>${escapeHtml(row.reason)}</i>` : "",
			kind === "held" && row.reply
				? `\nReplied: “${escapeHtml(row.reply)}”`
				: row.draftReply && kind === "needs you"
					? `\nSuggested reply:\n${escapeHtml(row.draftReply)}`
					: "",
			"",
			"Reply to this message with your own answer to send it.",
			`<i>${formatRef(row.id, "comment")}</i>`,
		]
			.filter((line) => line !== "")
			.join("\n"),
	);
	const telegram = getTelegram();
	for (const chatId of chats) {
		await telegram
			.sendMessage({ chatId, text, replyMarkup: commentKeyboard(row, kind) })
			.catch(() => {});
	}
}

export async function loadComment(
	orgId: string,
	idOrRef: string,
): Promise<SocialComment | null> {
	const [row] = await getDb()
		.select()
		.from(socialComment)
		.where(
			and(
				eq(socialComment.orgId, orgId),
				idOrRef.length === 36
					? eq(socialComment.id, idOrRef)
					: sql`replace(${socialComment.id}::text, '-', '') like ${`${idOrRef}%`}`,
			),
		)
		.limit(1);
	return row ?? null;
}

const OPEN = ["pending", "held", "failed"] as const;

/**
 * A person's reply: the suggested one, edited or their own. Works for a
 * comment still waiting, and for one that only got "we'll get back to you".
 */
export async function replyAsPerson(input: {
	orgId: string;
	commentRef: string;
	message: string;
	memberId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
	const row = await loadComment(input.orgId, input.commentRef);
	if (!row) return { ok: false, error: "That comment is gone." };
	if (!OPEN.includes(row.status as (typeof OPEN)[number])) {
		return { ok: false, error: "That comment is already dealt with." };
	}
	const channel = await loadMetaChannel(input.orgId);
	if (!channel) {
		return { ok: false, error: "Facebook isn't connected any more." };
	}
	const message = input.message.trim().slice(0, 1000);
	if (!message) return { ok: false, error: "The reply is empty." };
	return send(row, channel, message, {
		auto: false,
		reviewedBy: input.memberId,
	});
}

/** "Leave it" / "Done": nothing more to send. */
export async function closeComment(input: {
	orgId: string;
	commentRef: string;
	memberId: string;
}): Promise<boolean> {
	const row = await loadComment(input.orgId, input.commentRef);
	if (!row) return false;
	await getDb()
		.update(socialComment)
		.set({
			// A held comment did get a reply; it stays counted as replied.
			status: row.status === "held" ? "replied" : "ignored",
			reviewedBy: input.memberId,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(socialComment.id, row.id),
				inArray(socialComment.status, [...OPEN]),
			),
		);
	return true;
}

export async function commentDraft(
	orgId: string,
	commentRef: string,
): Promise<SocialComment | null> {
	return loadComment(orgId, commentRef);
}

/** Comments waiting for a person, for the nav badge. */
export async function commentsWaiting(orgId: string): Promise<number> {
	const [row] = await getDb()
		.select({ count: sql<number>`count(*)::int` })
		.from(socialComment)
		.where(
			and(
				eq(socialComment.orgId, orgId),
				inArray(socialComment.status, ["pending", "held", "failed"]),
			),
		);
	return row?.count ?? 0;
}

/** Runs `receiveComment` after the webhook has answered Meta. */
export function receiveLater(events: IncomingComment[]): Promise<void> {
	const work = (async () => {
		for (const event of events) await receiveComment(event);
	})();
	if (deferWork(work)) return Promise.resolve();
	return work;
}
