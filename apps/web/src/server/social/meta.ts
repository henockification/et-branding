/**
 * Facebook Pages and Instagram through Meta's Graph API.
 *
 * Only what publishing needs: sign in, list the Pages the person manages
 * (with the Instagram professional account linked to each), and post to them.
 * No SDK, plain fetch, so every call is visible and counts against the
 * Worker's subrequest budget in the obvious way.
 */

import { appOrigin } from "#/server/social/secrets";

const GRAPH_VERSION = "v24.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;

/** What the app asks for. Each one is for one thing it does, nothing more. */
export const META_SCOPES = [
	"pages_show_list", // which Pages they manage
	"pages_read_engagement", // a Page's linked Instagram account
	"pages_manage_posts", // posting to the Page
	"business_management", // Pages owned through a Business portfolio
	"instagram_basic", // the Instagram account's name
	"instagram_content_publish", // posting to Instagram
	// Comment replies:
	"pages_manage_metadata", // being told when a comment arrives
	"pages_read_user_content", // reading comments on the Page's posts
	"pages_manage_engagement", // replying to and hiding comments
	"instagram_manage_comments", // the same on Instagram
];

/** A Graph API refusal, with whether reconnecting is the fix. */
export class MetaError extends Error {
	constructor(
		message: string,
		/** The token is dead: revoked, password changed, permission removed. */
		readonly tokenInvalid: boolean,
	) {
		super(message);
		this.name = "MetaError";
	}
}

function appCredentials(): { id: string; secret: string } {
	const id = process.env.META_APP_ID;
	const secret = process.env.META_APP_SECRET;
	if (!id || !secret) {
		throw new Error("META_APP_ID and META_APP_SECRET are not set.");
	}
	return { id, secret };
}

/** Must be listed under "Valid OAuth Redirect URIs" in the Meta app. */
export function metaRedirectUri(): string {
	return `${appOrigin()}/api/integrations/meta/callback`;
}

export function metaConfigured(): boolean {
	return Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET);
}

type GraphErrorBody = {
	error?: {
		message?: string;
		code?: number;
		error_subcode?: number;
		error_user_msg?: string;
	};
};

async function graph<T>(
	path: string,
	options: {
		token?: string;
		method?: "GET" | "POST";
		params?: Record<string, string | undefined>;
	} = {},
): Promise<T> {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(options.params ?? {})) {
		if (value !== undefined) params.set(key, value);
	}
	if (options.token) params.set("access_token", options.token);

	const method = options.method ?? "GET";
	const url = `${GRAPH}${path}`;
	const response =
		method === "GET"
			? await fetch(`${url}?${params}`)
			: await fetch(url, { method, body: params });

	const body = (await response.json().catch(() => ({}))) as T & GraphErrorBody;
	if (!response.ok || body.error) {
		const error = body.error ?? {};
		// 190: invalid or expired token. 102: session invalid. 10/200-299:
		// a permission was removed.
		const code = error.code ?? 0;
		const tokenInvalid =
			code === 190 ||
			code === 102 ||
			code === 10 ||
			(code >= 200 && code < 300);
		throw new MetaError(
			error.error_user_msg ||
				error.message ||
				`Meta answered ${response.status}.`,
			tokenInvalid,
		);
	}
	return body;
}

/** Where the person is sent to sign in to Facebook and pick what to share. */
export function authorizeUrl(redirectUri: string, state: string): string {
	const params = new URLSearchParams({
		client_id: appCredentials().id,
		redirect_uri: redirectUri,
		state,
		response_type: "code",
	});
	// Apps using Facebook Login for Business name a saved configuration
	// (which lists the permissions) instead of passing scopes.
	const configId = process.env.META_LOGIN_CONFIG_ID;
	if (configId) params.set("config_id", configId);
	else params.set("scope", META_SCOPES.join(","));
	return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params}`;
}

/**
 * The code from the sign-in, turned into a long-lived user token (about 60
 * days). Page tokens obtained with it do not expire, which is what posting
 * runs on; the user token is kept only to list Pages again later.
 */
export async function exchangeCode(
	code: string,
	redirectUri: string,
): Promise<{ token: string; expiresAt: Date | null }> {
	const app = appCredentials();
	const short = await graph<{ access_token: string }>("/oauth/access_token", {
		params: {
			client_id: app.id,
			client_secret: app.secret,
			redirect_uri: redirectUri,
			code,
		},
	});
	const long = await graph<{ access_token: string; expires_in?: number }>(
		"/oauth/access_token",
		{
			params: {
				grant_type: "fb_exchange_token",
				client_id: app.id,
				client_secret: app.secret,
				fb_exchange_token: short.access_token,
			},
		},
	);
	return {
		token: long.access_token,
		expiresAt: long.expires_in
			? new Date(Date.now() + long.expires_in * 1000)
			: null,
	};
}

export async function whoAmI(
	userToken: string,
): Promise<{ id: string; name: string }> {
	return graph("/me", { token: userToken, params: { fields: "id,name" } });
}

export type MetaPage = {
	id: string;
	name: string;
	/** Never expires while the person keeps their role and the app. */
	token: string;
	instagram: { id: string; username: string | null } | null;
};

/** Every Page the person can post to, with its linked Instagram account. */
export async function listPages(userToken: string): Promise<MetaPage[]> {
	const result = await graph<{
		data: {
			id: string;
			name: string;
			access_token: string;
			tasks?: string[];
			instagram_business_account?: { id: string; username?: string };
		}[];
	}>("/me/accounts", {
		token: userToken,
		params: {
			fields:
				"id,name,access_token,tasks,instagram_business_account{id,username}",
			limit: "100",
		},
	});
	return result.data
		.filter((page) => !page.tasks || page.tasks.includes("CREATE_CONTENT"))
		.map((page) => ({
			id: page.id,
			name: page.name,
			token: page.access_token,
			instagram: page.instagram_business_account
				? {
						id: page.instagram_business_account.id,
						username: page.instagram_business_account.username ?? null,
					}
				: null,
		}));
}

function absolute(permalink: string | undefined): string | null {
	if (!permalink) return null;
	return permalink.startsWith("http")
		? permalink
		: `https://www.facebook.com${permalink}`;
}

export type Published = { externalId: string; permalink: string | null };

/**
 * Posts to a Facebook Page. `mediaUrl` must be publicly fetchable; Facebook
 * downloads it during the call (a video is processed afterwards, but the post
 * already exists).
 */
export async function publishToFacebook(input: {
	pageId: string;
	pageToken: string;
	message: string;
	media: { kind: "image" | "video"; url: string } | null;
}): Promise<Published> {
	const { pageId, pageToken: token, message, media } = input;

	if (media?.kind === "video") {
		const video = await graph<{ id: string }>(`/${pageId}/videos`, {
			token,
			method: "POST",
			params: { file_url: media.url, description: message },
		});
		const details = await graph<{ permalink_url?: string }>(`/${video.id}`, {
			token,
			params: { fields: "permalink_url" },
		}).catch(() => ({ permalink_url: undefined }));
		return { externalId: video.id, permalink: absolute(details.permalink_url) };
	}

	const created = await graph<{ id: string; post_id?: string }>(
		media?.kind === "image" ? `/${pageId}/photos` : `/${pageId}/feed`,
		{
			token,
			method: "POST",
			params:
				media?.kind === "image" ? { url: media.url, message } : { message },
		},
	);
	// A photo answers with the photo's id and the feed post's; the post is
	// what has a permalink.
	const postId = created.post_id ?? created.id;
	const details = await graph<{ permalink_url?: string }>(`/${postId}`, {
		token,
		params: { fields: "permalink_url" },
	}).catch(() => ({ permalink_url: undefined }));
	return { externalId: postId, permalink: absolute(details.permalink_url) };
}

/**
 * Instagram posting is two steps: a media container that Instagram fills by
 * downloading the file, then publishing it. Pictures are ready almost at
 * once; a Reel can take a minute or more, so the container id is kept and
 * the post finished later when it is not ready in time.
 */
export async function createInstagramContainer(input: {
	igUserId: string;
	pageToken: string;
	caption: string;
	media: { kind: "image" | "video"; url: string };
}): Promise<string> {
	const params: Record<string, string> =
		input.media.kind === "video"
			? {
					media_type: "REELS",
					video_url: input.media.url,
					share_to_feed: "true",
					caption: input.caption,
				}
			: { image_url: input.media.url, caption: input.caption };
	const container = await graph<{ id: string }>(`/${input.igUserId}/media`, {
		token: input.pageToken,
		method: "POST",
		params,
	});
	return container.id;
}

export type ContainerState = "ready" | "processing" | "failed";

export async function instagramContainerState(
	containerId: string,
	pageToken: string,
): Promise<{ state: ContainerState; detail: string | null }> {
	const result = await graph<{ status_code?: string; status?: string }>(
		`/${containerId}`,
		{ token: pageToken, params: { fields: "status_code,status" } },
	);
	switch (result.status_code) {
		case "FINISHED":
		case "PUBLISHED":
			return { state: "ready", detail: null };
		case "ERROR":
		case "EXPIRED":
			return {
				state: "failed",
				detail: result.status ?? "Instagram couldn't process the file.",
			};
		default:
			return { state: "processing", detail: null };
	}
}

export async function publishInstagramContainer(input: {
	igUserId: string;
	pageToken: string;
	containerId: string;
}): Promise<Published> {
	const media = await graph<{ id: string }>(
		`/${input.igUserId}/media_publish`,
		{
			token: input.pageToken,
			method: "POST",
			params: { creation_id: input.containerId },
		},
	);
	const details = await graph<{ permalink?: string }>(`/${media.id}`, {
		token: input.pageToken,
		params: { fields: "permalink" },
	}).catch(() => ({ permalink: undefined }));
	return { externalId: media.id, permalink: details.permalink ?? null };
}

/**
 * Asks Meta to tell the app about new comments on the Page (and, through
 * it, its Instagram account). Needs the comment permissions; false when the
 * person connected before those were asked for.
 */
export async function subscribeToComments(
	pageId: string,
	pageToken: string,
): Promise<boolean> {
	try {
		await graph(`/${pageId}/subscribed_apps`, {
			token: pageToken,
			method: "POST",
			params: { subscribed_fields: "feed" },
		});
		return true;
	} catch (error) {
		console.error(`meta: subscribing page ${pageId} to comments failed`, error);
		return false;
	}
}

/** Answers a comment in its thread. Returns the reply's id. */
export async function replyToComment(input: {
	platform: "facebook" | "instagram";
	commentId: string;
	message: string;
	pageToken: string;
}): Promise<string> {
	const path =
		input.platform === "facebook"
			? `/${input.commentId}/comments`
			: `/${input.commentId}/replies`;
	const created = await graph<{ id: string }>(path, {
		token: input.pageToken,
		method: "POST",
		params: { message: input.message },
	});
	return created.id;
}

/** Hides a comment from the public, or shows it again. */
export async function setCommentHidden(input: {
	platform: "facebook" | "instagram";
	commentId: string;
	hidden: boolean;
	pageToken: string;
}): Promise<void> {
	await graph(`/${input.commentId}`, {
		token: input.pageToken,
		method: "POST",
		params:
			input.platform === "facebook"
				? { is_hidden: String(input.hidden) }
				: { hide: String(input.hidden) },
	});
}

/** The text of a post or comment, for context. Null when Meta won't say. */
export async function fetchText(
	objectId: string,
	pageToken: string,
	platform: "facebook" | "instagram",
): Promise<string | null> {
	try {
		const field = platform === "facebook" ? "message" : "caption";
		const result = await graph<Record<string, string | undefined>>(
			`/${objectId}`,
			{ token: pageToken, params: { fields: field } },
		);
		return result[field] ?? null;
	} catch {
		return null;
	}
}
