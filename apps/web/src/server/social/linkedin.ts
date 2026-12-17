/**
 * LinkedIn: sign in, find who can be posted as, and post.
 *
 * Two LinkedIn apps, because LinkedIn requires it:
 * - `member`: "Share on LinkedIn" + "Sign In with LinkedIn using OpenID
 *   Connect". Self-serve, no review. Posts as the person who signed in.
 * - `org`: the Community Management API, which LinkedIn only grants to an
 *   app with no other products, after review. Posts as a company Page the
 *   person administers. Optional: without its keys, Pages simply aren't
 *   offered.
 *
 * Plain fetch, like meta.ts, so every call is visible and counted.
 */

import { appOrigin } from "#/server/social/secrets";

export type LinkedInApp = "member" | "org";

const AUTH = "https://www.linkedin.com/oauth/v2";
const API = "https://api.linkedin.com";

const SCOPES: Record<LinkedInApp, string> = {
	// Who they are, and posting as them.
	member: "openid profile w_member_social",
	// Which Pages they administer, and posting as those Pages.
	org: "rw_organization_admin w_organization_social",
};

/** LinkedIn's versioned API wants a YYYYMM version on every REST call. */
function apiVersion(): string {
	return process.env.LINKEDIN_API_VERSION || "202606";
}

/** A LinkedIn refusal, with whether reconnecting is the fix. */
export class LinkedInError extends Error {
	constructor(
		message: string,
		readonly tokenInvalid: boolean,
	) {
		super(message);
		this.name = "LinkedInError";
	}
}

function credentials(app: LinkedInApp): { id: string; secret: string } | null {
	const id =
		app === "member"
			? process.env.LINKEDIN_CLIENT_ID
			: process.env.LINKEDIN_ORG_CLIENT_ID;
	const secret =
		app === "member"
			? process.env.LINKEDIN_CLIENT_SECRET
			: process.env.LINKEDIN_ORG_CLIENT_SECRET;
	return id && secret ? { id, secret } : null;
}

export function linkedInConfigured(app: LinkedInApp): boolean {
	return credentials(app) !== null;
}

/** Must be listed under "Authorized redirect URLs" in both LinkedIn apps. */
export function linkedInRedirectUri(): string {
	return `${appOrigin()}/api/integrations/linkedin/callback`;
}

export function linkedInAuthorizeUrl(app: LinkedInApp, state: string): string {
	const keys = credentials(app);
	if (!keys) throw new Error(`LinkedIn ${app} app keys are not set.`);
	const params = new URLSearchParams({
		response_type: "code",
		client_id: keys.id,
		redirect_uri: linkedInRedirectUri(),
		state,
		scope: SCOPES[app],
	});
	return `${AUTH}/authorization?${params}`;
}

export type LinkedInTokens = {
	token: string;
	expiresAt: Date;
	refreshToken: string | null;
	refreshExpiresAt: Date | null;
};

type TokenBody = {
	access_token?: string;
	expires_in?: number;
	refresh_token?: string;
	refresh_token_expires_in?: number;
	error?: string;
	error_description?: string;
};

async function tokenRequest(
	app: LinkedInApp,
	params: Record<string, string>,
): Promise<LinkedInTokens> {
	const keys = credentials(app);
	if (!keys) throw new Error(`LinkedIn ${app} app keys are not set.`);
	const response = await fetch(`${AUTH}/accessToken`, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			...params,
			client_id: keys.id,
			client_secret: keys.secret,
		}),
	});
	const body = (await response.json().catch(() => ({}))) as TokenBody;
	if (!response.ok || !body.access_token) {
		throw new LinkedInError(
			body.error_description ?? body.error ?? "LinkedIn sign-in failed.",
			params.grant_type === "refresh_token",
		);
	}
	const now = Date.now();
	return {
		token: body.access_token,
		expiresAt: new Date(now + (body.expires_in ?? 60 * 24 * 3600) * 1000),
		refreshToken: body.refresh_token ?? null,
		refreshExpiresAt: body.refresh_token_expires_in
			? new Date(now + body.refresh_token_expires_in * 1000)
			: null,
	};
}

export function exchangeLinkedInCode(
	app: LinkedInApp,
	code: string,
): Promise<LinkedInTokens> {
	return tokenRequest(app, {
		grant_type: "authorization_code",
		code,
		redirect_uri: linkedInRedirectUri(),
	});
}

/** Only apps LinkedIn has approved for it get refresh tokens. */
export function refreshLinkedInToken(
	app: LinkedInApp,
	refreshToken: string,
): Promise<LinkedInTokens> {
	return tokenRequest(app, {
		grant_type: "refresh_token",
		refresh_token: refreshToken,
	});
}

type ErrorBody = { message?: string; serviceErrorCode?: number };

async function api<T>(
	path: string,
	token: string,
	init: { method?: string; body?: unknown; versioned?: boolean } = {},
): Promise<{ data: T; headers: Headers }> {
	const headers: Record<string, string> = {
		authorization: `Bearer ${token}`,
		"x-restli-protocol-version": "2.0.0",
	};
	if (init.versioned !== false) headers["linkedin-version"] = apiVersion();
	if (init.body !== undefined) headers["content-type"] = "application/json";
	const response = await fetch(`${API}${path}`, {
		method: init.method ?? "GET",
		headers,
		body: init.body === undefined ? undefined : JSON.stringify(init.body),
	});
	const text = await response.text();
	let data = {} as T;
	try {
		if (text) data = JSON.parse(text) as T;
	} catch {
		// An HTML error page: the status says enough.
	}
	if (!response.ok) {
		const message = (data as ErrorBody).message ?? `HTTP ${response.status}`;
		throw new LinkedInError(
			`LinkedIn: ${message}`,
			response.status === 401 ||
				/revoked|expired|invalid access token/i.test(message),
		);
	}
	return { data, headers: response.headers };
}

/** The person who signed in, through OpenID Connect. */
export async function linkedInMember(
	token: string,
): Promise<{ id: string; name: string }> {
	const { data } = await api<{ sub: string; name?: string }>(
		"/v2/userinfo",
		token,
		{ versioned: false },
	);
	return { id: data.sub, name: data.name ?? "LinkedIn member" };
}

export type LinkedInOrganization = { id: string; name: string };

/** Company Pages the person administers. */
export async function linkedInOrganizations(
	token: string,
): Promise<LinkedInOrganization[]> {
	const { data } = await api<{
		elements?: { organization?: string; state?: string }[];
	}>(
		"/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&count=50",
		token,
	);
	const ids = (data.elements ?? [])
		.map((acl) => acl.organization?.split(":").pop())
		.filter((id): id is string => Boolean(id));
	const organizations: LinkedInOrganization[] = [];
	for (const id of ids.slice(0, 10)) {
		const { data: org } = await api<{ localizedName?: string }>(
			`/rest/organizations/${id}`,
			token,
		).catch(() => ({ data: {} as { localizedName?: string } }));
		organizations.push({ id, name: org.localizedName ?? `Page ${id}` });
	}
	return organizations;
}

const RESERVED = /[\\|{}@[\]()<>#*_~]/g;
const HASHTAG = /#([\p{L}\p{M}\p{N}]+)/gu;

function escapeLittleText(text: string): string {
	return text.replace(RESERVED, (char) => `\\${char}`);
}

/**
 * LinkedIn's "little text" format treats several characters as markup;
 * unescaped, a caption with brackets or an @ can be cut short or rejected.
 * Hashtags are kept as real hashtags in the form LinkedIn documents.
 */
export function escapeCommentary(text: string): string {
	let out = "";
	let last = 0;
	for (const match of text.matchAll(HASHTAG)) {
		const index = match.index ?? 0;
		out += escapeLittleText(text.slice(last, index));
		out += `{hashtag|\\#|${match[1]}}`;
		last = index + match[0].length;
	}
	return out + escapeLittleText(text.slice(last));
}

/** The largest part LinkedIn hands out is 4 MB; this bounds a video's uploads. */
const MAX_VIDEO_PARTS = 30;

async function uploadImage(
	token: string,
	owner: string,
	bytes: Uint8Array<ArrayBuffer>,
): Promise<string> {
	const { data } = await api<{
		value: { uploadUrl: string; image: string };
	}>("/rest/images?action=initializeUpload", token, {
		method: "POST",
		body: { initializeUploadRequest: { owner } },
	});
	const put = await fetch(data.value.uploadUrl, {
		method: "PUT",
		headers: {
			authorization: `Bearer ${token}`,
			"content-type": "image/jpeg",
		},
		body: bytes,
	});
	if (!put.ok)
		throw new LinkedInError("LinkedIn didn't take the image.", false);
	return data.value.image;
}

/** Reads a stored video in pieces, so the Worker never holds all of it. */
export type VideoSource = {
	size: number;
	read: (offset: number, length: number) => Promise<ArrayBuffer>;
};

/** A video goes up in the parts LinkedIn asks for, each read as a range. */
async function uploadVideo(
	token: string,
	owner: string,
	video: VideoSource,
): Promise<string> {
	const { data } = await api<{
		value: {
			video: string;
			uploadToken?: string;
			uploadInstructions: {
				uploadUrl: string;
				firstByte: number;
				lastByte: number;
			}[];
		};
	}>("/rest/videos?action=initializeUpload", token, {
		method: "POST",
		body: {
			initializeUploadRequest: {
				owner,
				fileSizeBytes: video.size,
				uploadCaptions: false,
				uploadThumbnail: false,
			},
		},
	});
	const parts = data.value.uploadInstructions;
	if (parts.length > MAX_VIDEO_PARTS) {
		throw new Error("The video is too large to post to LinkedIn from here.");
	}

	const etags: string[] = [];
	for (const part of parts) {
		const chunk = await video.read(
			part.firstByte,
			part.lastByte - part.firstByte + 1,
		);
		const put = await fetch(part.uploadUrl, {
			method: "PUT",
			headers: { "content-type": "application/octet-stream" },
			body: chunk,
		});
		const etag = put.headers.get("etag");
		if (!put.ok || !etag) {
			throw new LinkedInError("LinkedIn didn't take the video.", false);
		}
		etags.push(etag);
	}

	await api("/rest/videos?action=finalizeUpload", token, {
		method: "POST",
		body: {
			finalizeUploadRequest: {
				video: data.value.video,
				uploadToken: data.value.uploadToken ?? "",
				uploadedPartIds: etags,
			},
		},
	});
	return data.value.video;
}

/** Waits briefly for LinkedIn to process a video before it is posted. */
async function videoReady(token: string, urn: string): Promise<void> {
	for (let poll = 0; poll < 6; poll++) {
		const { data } = await api<{ status?: string }>(
			`/rest/videos/${encodeURIComponent(urn)}`,
			token,
		);
		if (data.status === "AVAILABLE") return;
		if (data.status === "PROCESSING_FAILED") {
			throw new Error("LinkedIn couldn't process the video.");
		}
		await new Promise((resolve) => setTimeout(resolve, 3000));
	}
}

export type LinkedInMedia =
	| { kind: "image"; bytes: Uint8Array<ArrayBuffer> }
	| { kind: "video"; source: VideoSource };

/** Posts to the feed as `author` (a person or organization URN). */
export async function publishToLinkedIn(input: {
	token: string;
	author: string;
	text: string;
	media: LinkedInMedia | null;
}): Promise<{ externalId: string; permalink: string | null }> {
	let content: { media: { id: string } } | undefined;
	if (input.media?.kind === "image") {
		const id = await uploadImage(input.token, input.author, input.media.bytes);
		content = { media: { id } };
	} else if (input.media?.kind === "video") {
		const id = await uploadVideo(input.token, input.author, input.media.source);
		await videoReady(input.token, id);
		content = { media: { id } };
	}

	const { headers } = await api("/rest/posts", input.token, {
		method: "POST",
		body: {
			author: input.author,
			commentary: escapeCommentary(input.text),
			visibility: "PUBLIC",
			distribution: {
				feedDistribution: "MAIN_FEED",
				targetEntities: [],
				thirdPartyDistributionChannels: [],
			},
			...(content ? { content } : {}),
			lifecycleState: "PUBLISHED",
			isReshareDisabledByAuthor: false,
		},
	});
	const id = headers.get("x-restli-id") ?? headers.get("x-linkedin-id") ?? "";
	return {
		externalId: id,
		permalink: id ? `https://www.linkedin.com/feed/update/${id}/` : null,
	};
}
