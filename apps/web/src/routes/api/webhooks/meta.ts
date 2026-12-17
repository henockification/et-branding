import { createFileRoute } from "@tanstack/react-router";
import { type IncomingComment, receiveLater } from "#/server/comments";

/**
 * Meta's webhook: new comments on connected Facebook Pages and their
 * Instagram accounts.
 *
 * GET is Meta checking the URL (it echoes a challenge when the verify token
 * matches). POST is an event, signed with the app secret; anything unsigned
 * or mis-signed is refused. The answer goes back at once and the work runs
 * after, because Meta retries slow endpoints and then disables them.
 */

async function validSignature(
	body: string,
	header: string | null,
): Promise<boolean> {
	const secret = process.env.META_APP_SECRET;
	if (!secret || !header?.startsWith("sha256=")) return false;
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = new Uint8Array(
		await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)),
	);
	const expected = [...mac]
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
	const given = header.slice("sha256=".length).toLowerCase();
	if (given.length !== expected.length) return false;
	let diff = 0;
	for (let i = 0; i < expected.length; i++) {
		diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
	}
	return diff === 0;
}

type FeedValue = {
	item?: string;
	verb?: string;
	comment_id?: string;
	post_id?: string;
	parent_id?: string;
	message?: string;
	created_time?: number;
	from?: { id?: string; name?: string };
};

type InstagramValue = {
	id?: string;
	text?: string;
	parent_id?: string;
	media?: { id?: string };
	from?: { id?: string; username?: string };
};

type Payload = {
	object?: string;
	entry?: {
		id?: string;
		changes?: { field?: string; value?: FeedValue & InstagramValue }[];
	}[];
};

/** The new comments in a delivery; edits, deletions and posts are skipped. */
function commentsIn(payload: Payload): IncomingComment[] {
	const found: IncomingComment[] = [];
	for (const entry of payload.entry ?? []) {
		if (!entry.id) continue;
		for (const change of entry.changes ?? []) {
			const value = change.value;
			if (!value) continue;
			if (
				payload.object === "page" &&
				change.field === "feed" &&
				value.item === "comment" &&
				value.verb === "add" &&
				value.comment_id &&
				value.message
			) {
				found.push({
					platform: "facebook",
					accountId: entry.id,
					commentId: value.comment_id,
					postId: value.post_id ?? null,
					parentId: value.parent_id ?? null,
					authorId: value.from?.id ?? null,
					authorName: value.from?.name ?? null,
					message: value.message,
					createdAt: value.created_time
						? new Date(value.created_time * 1000)
						: null,
				});
			}
			if (
				payload.object === "instagram" &&
				change.field === "comments" &&
				value.id &&
				value.text
			) {
				found.push({
					platform: "instagram",
					accountId: entry.id,
					commentId: value.id,
					postId: value.media?.id ?? null,
					parentId: value.parent_id ?? null,
					authorId: value.from?.id ?? null,
					authorName: value.from?.username ?? null,
					message: value.text,
					createdAt: new Date(),
				});
			}
		}
	}
	return found;
}

export const Route = createFileRoute("/api/webhooks/meta")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const search = new URL(request.url).searchParams;
				const token = process.env.META_WEBHOOK_VERIFY_TOKEN;
				if (
					token &&
					search.get("hub.mode") === "subscribe" &&
					search.get("hub.verify_token") === token
				) {
					return new Response(search.get("hub.challenge") ?? "", {
						status: 200,
					});
				}
				return new Response("Forbidden", { status: 403 });
			},
			POST: async ({ request }) => {
				const body = await request.text();
				if (
					!(await validSignature(
						body,
						request.headers.get("x-hub-signature-256"),
					))
				) {
					return new Response("Bad signature", { status: 401 });
				}
				let payload: Payload;
				try {
					payload = JSON.parse(body) as Payload;
				} catch {
					return new Response("Bad payload", { status: 400 });
				}
				const comments = commentsIn(payload);
				if (comments.length > 0) await receiveLater(comments);
				return new Response("OK", { status: 200 });
			},
		},
	},
});
