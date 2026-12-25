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

/**
 * Ads Insights reads ad results. Asked for only once the permission is added
 * to the Meta app (`META_ADS=on`): asking for a scope the app doesn't have
 * makes Facebook refuse the whole sign-in.
 */
export function metaAdsEnabled(): boolean {
	return process.env.META_ADS === "on";
}

/**
 * Boosting posts creates ads, which needs `ads_management`. Separate switch
 * (`META_BOOST=on`), for the same reason as `META_ADS`.
 */
export function metaBoostEnabled(): boolean {
	return metaAdsEnabled() && process.env.META_BOOST === "on";
}

/** The scopes to ask for, including ads when they are switched on. */
export function metaScopes(): string[] {
	return [
		...META_SCOPES,
		...(metaAdsEnabled() ? ["ads_read"] : []),
		...(metaBoostEnabled() ? ["ads_management"] : []),
	];
}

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
	else params.set("scope", metaScopes().join(","));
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

// ——— Ads ———

export type MetaAdAccount = {
	/** `act_…` */
	id: string;
	name: string;
	currency: string;
	timezone: string | null;
	/** 1 is active; anything else is disabled, closed or unsettled. */
	active: boolean;
};

/** The ad accounts the person can see. Empty when ads aren't allowed. */
export async function listAdAccounts(
	userToken: string,
): Promise<MetaAdAccount[]> {
	const result = await graph<{
		data: {
			id: string;
			name?: string;
			currency?: string;
			timezone_name?: string;
			account_status?: number;
		}[];
	}>("/me/adaccounts", {
		token: userToken,
		params: {
			fields: "id,name,currency,timezone_name,account_status",
			limit: "100",
		},
	});
	return result.data.map((account) => ({
		id: account.id,
		name: account.name || account.id,
		currency: account.currency ?? "USD",
		timezone: account.timezone_name ?? null,
		active: account.account_status === 1,
	}));
}

/** The slices insights are read in, and Meta's breakdown for each. */
export const AD_BREAKDOWNS = {
	total: null,
	age_gender: "age,gender",
	country: "country",
	region: "region",
	placement: "publisher_platform,platform_position",
	device: "impression_device",
} as const;
export type AdBreakdownKey = keyof typeof AD_BREAKDOWNS;

/** One campaign, one day, one slice. */
export type AdInsightRow = {
	breakdown: AdBreakdownKey;
	key: string;
	campaignId: string;
	campaignName: string | null;
	objective: string | null;
	day: string;
	impressions: number;
	reach: number;
	clicks: number;
	spend: number;
	actions: Record<string, number>;
};

type RawInsight = {
	campaign_id?: string;
	campaign_name?: string;
	objective?: string;
	date_start?: string;
	impressions?: string;
	reach?: string;
	inline_link_clicks?: string;
	spend?: string;
	actions?: { action_type: string; value: string }[];
	age?: string;
	gender?: string;
	country?: string;
	region?: string;
	publisher_platform?: string;
	platform_position?: string;
	impression_device?: string;
};

type InsightPage = { data?: RawInsight[]; paging?: { next?: string } };

function sliceKey(breakdown: AdBreakdownKey, raw: RawInsight): string {
	switch (breakdown) {
		case "total":
			return "";
		case "age_gender":
			return `${raw.age ?? "unknown"}|${raw.gender ?? "unknown"}`;
		case "country":
			return raw.country ?? "unknown";
		case "region":
			return raw.region ?? "unknown";
		case "placement":
			return `${raw.publisher_platform ?? "unknown"}|${raw.platform_position ?? "unknown"}`;
		case "device":
			return raw.impression_device ?? "unknown";
	}
}

function toRow(
	breakdown: AdBreakdownKey,
	raw: RawInsight,
): AdInsightRow | null {
	if (!raw.campaign_id || !raw.date_start) return null;
	const actions: Record<string, number> = {};
	for (const action of raw.actions ?? []) {
		const value = Number(action.value);
		if (Number.isFinite(value)) actions[action.action_type] = value;
	}
	return {
		breakdown,
		key: sliceKey(breakdown, raw),
		campaignId: raw.campaign_id,
		campaignName: raw.campaign_name ?? null,
		objective: raw.objective ?? null,
		day: raw.date_start,
		impressions: Number(raw.impressions ?? 0) || 0,
		reach: Number(raw.reach ?? 0) || 0,
		clicks: Number(raw.inline_link_clicks ?? 0) || 0,
		spend: Number(raw.spend ?? 0) || 0,
		actions,
	};
}

/**
 * Daily campaign results for an ad account, whole and in every slice.
 *
 * All slices go in one batch request, so an account costs one subrequest
 * plus one per extra page (capped by `maxExtraPages`; a slice that needs
 * more is cut short and says so).
 */
export async function fetchAdInsights(input: {
	accountId: string;
	userToken: string;
	since: string;
	until: string;
	maxExtraPages?: number;
	/**
	 * "day": one row per day (the default). "whole": one row for the whole
	 * range, dated its first day, for reading history.
	 */
	per?: "day" | "whole";
}): Promise<{ rows: AdInsightRow[]; truncated: boolean }> {
	const fields = [
		"campaign_id",
		"campaign_name",
		"objective",
		"impressions",
		"reach",
		"inline_link_clicks",
		"spend",
		"actions",
	].join(",");
	const keys = Object.keys(AD_BREAKDOWNS) as AdBreakdownKey[];
	const batch = keys.map((breakdown) => {
		const params = new URLSearchParams({
			level: "campaign",
			time_increment: input.per === "whole" ? "all_days" : "1",
			time_range: JSON.stringify({ since: input.since, until: input.until }),
			fields,
			limit: "500",
		});
		const meta = AD_BREAKDOWNS[breakdown];
		if (meta) params.set("breakdowns", meta);
		return {
			method: "GET",
			relative_url: `${input.accountId}/insights?${params}`,
		};
	});

	const answers = await graph<({ code: number; body: string } | null)[]>("/", {
		token: input.userToken,
		method: "POST",
		params: { batch: JSON.stringify(batch), include_headers: "false" },
	});

	const rows: AdInsightRow[] = [];
	const more: { breakdown: AdBreakdownKey; next: string }[] = [];
	answers.forEach((answer, index) => {
		const breakdown = keys[index];
		if (!breakdown || !answer) return;
		const body = JSON.parse(answer.body || "{}") as InsightPage &
			GraphErrorBody;
		if (answer.code !== 200 || body.error) {
			const code = body.error?.code ?? 0;
			throw new MetaError(
				body.error?.message ?? `Meta answered ${answer.code}.`,
				code === 190 ||
					code === 102 ||
					code === 10 ||
					(code >= 200 && code < 300),
			);
		}
		for (const raw of body.data ?? []) {
			const row = toRow(breakdown, raw);
			if (row) rows.push(row);
		}
		if (body.paging?.next) more.push({ breakdown, next: body.paging.next });
	});

	let budget = input.maxExtraPages ?? 4;
	let truncated = false;
	while (more.length > 0) {
		const page = more.shift();
		if (!page) break;
		if (budget <= 0) {
			truncated = true;
			break;
		}
		budget--;
		const response = await fetch(page.next);
		const body = (await response.json().catch(() => ({}))) as InsightPage;
		for (const raw of body.data ?? []) {
			const row = toRow(page.breakdown, raw);
			if (row) rows.push(row);
		}
		if (body.paging?.next) more.push({ ...page, next: body.paging.next });
	}
	return { rows, truncated };
}

// ——— Boosting ———

/** Currencies Meta counts in whole units; every other is in hundredths. */
const WHOLE_UNIT_CURRENCIES = new Set([
	"CLP",
	"COP",
	"CRC",
	"HUF",
	"ISK",
	"IDR",
	"JPY",
	"KRW",
	"PYG",
	"TWD",
	"VND",
]);

/** A budget in the account currency's smallest unit, as Meta wants it. */
export function toMinorUnits(amount: number, currency: string): string {
	const factor = WHOLE_UNIT_CURRENCIES.has(currency.toUpperCase()) ? 1 : 100;
	return String(Math.round(amount * factor));
}

export type BoostTargeting = {
	countries: string[];
	/** Area names inside those countries; looked up on Meta when launching. */
	regions?: string[];
	ageMin: number;
	ageMax: number;
	genders: "all" | "female" | "male";
	platforms: ("facebook" | "instagram")[];
	advantage: boolean;
};

/**
 * Meta's targeting spec. With Advantage+ audience on, ages and gender are
 * suggestions: Meta takes a youngest age of 18–25 and no oldest age.
 * Countries are always a hard limit.
 */
export function targetingSpec(
	audience: BoostTargeting,
	regions: readonly MetaRegion[] = [],
): Record<string, unknown> {
	// Meta refuses a country and an area inside it together: a country with
	// areas picked is covered by those areas alone.
	const narrowed = new Set(regions.map((r) => r.country));
	const countries = audience.countries.filter((c) => !narrowed.has(c));
	const geo: Record<string, unknown> = {};
	if (countries.length > 0) geo.countries = countries;
	const of = (type: MetaRegion["type"]) =>
		regions.filter((r) => r.type === type).map((r) => ({ key: r.key }));
	if (of("region").length > 0) geo.regions = of("region");
	if (of("city").length > 0) geo.cities = of("city");
	const spec: Record<string, unknown> = {
		geo_locations: geo,
		publisher_platforms: audience.platforms,
		targeting_automation: { advantage_audience: audience.advantage ? 1 : 0 },
	};
	if (audience.genders !== "all") {
		spec.genders = [audience.genders === "male" ? 1 : 2];
	}
	if (audience.advantage) {
		spec.age_min = Math.min(25, Math.max(18, audience.ageMin));
	} else {
		spec.age_min = audience.ageMin;
		spec.age_max = audience.ageMax;
	}
	return spec;
}

export type MetaRegion = {
	key: string;
	name: string;
	country: string;
	type: "region" | "city";
};

/**
 * Meta's ids for area names (regions or cities) (ad results name areas, targeting needs ids).
 * An area counts only if its name matches and it lies in one of the
 * audience's countries; anything else is left out and reported, so a boost
 * never runs somewhere nobody picked.
 */
export async function resolveMetaRegions(
	names: readonly string[],
	countries: readonly string[],
	token: string,
): Promise<{ regions: MetaRegion[]; dropped: string[] }> {
	const regions: MetaRegion[] = [];
	const dropped: string[] = [];
	for (const name of names.slice(0, 3)) {
		const found = await graph<{
			data?: {
				key?: string;
				name?: string;
				type?: string;
				country_code?: string;
			}[];
		}>("/search", {
			token,
			params: {
				type: "adgeolocation",
				location_types: JSON.stringify(["region", "city"]),
				q: name,
				limit: "10",
			},
		}).catch(() => null);
		const wanted = name.trim().toLowerCase();
		// A region beats a city of the same name (Addis Ababa is both).
		const rows = [...(found?.data ?? [])].sort(
			(a, b) => Number(b.type === "region") - Number(a.type === "region"),
		);
		const match = rows.find(
			(row) =>
				row.key &&
				(row.type === "region" || row.type === "city") &&
				row.name?.trim().toLowerCase() === wanted &&
				row.country_code &&
				countries.includes(row.country_code.toUpperCase()),
		);
		if (match?.key && match.country_code) {
			regions.push({
				key: match.key,
				name,
				country: match.country_code.toUpperCase(),
				type: match.type === "city" ? "city" : "region",
			});
		} else dropped.push(name);
	}
	return { regions, dropped };
}

/**
 * The story id ads need (`{page_id}_{post_id}`). Photo and text posts are
 * stored that way already; a video is stored by its video id, so its post is
 * looked up (Meta doesn't document one way to do this, so two are tried).
 */
async function storyIdFor(
	postExternalId: string,
	pageId: string,
	token: string,
): Promise<string> {
	if (postExternalId.includes("_")) return postExternalId;
	const direct = await graph<{ post_id?: string }>(`/${postExternalId}`, {
		token,
		params: { fields: "post_id" },
	}).catch(() => null);
	if (direct?.post_id) {
		return direct.post_id.includes("_")
			? direct.post_id
			: `${pageId}_${direct.post_id}`;
	}
	const posts = await graph<{
		data: {
			id: string;
			attachments?: { data?: { target?: { id?: string } }[] };
		}[];
	}>(`/${pageId}/posts`, {
		token,
		params: { fields: "id,attachments{target{id}}", limit: "50" },
	});
	const match = posts.data.find((post) =>
		post.attachments?.data?.some((a) => a.target?.id === postExternalId),
	);
	if (!match) {
		throw new MetaError(
			"Couldn't find that video's post on the Page. Boost it from Meta Ads Manager.",
			false,
		);
	}
	return match.id;
}

export type BoostIds = {
	campaignId?: string;
	adSetId?: string;
	creativeId?: string;
	adId?: string;
};

/**
 * Boosts a published post: a campaign, one ad set with the budget and
 * audience, a creative that reuses the post, and an ad. Everything is made
 * paused; the campaign is switched on last, so a failure part-way never
 * spends. A failure removes the campaign it made.
 */
export async function createMetaBoost(input: {
	accountId: string;
	userToken: string;
	name: string;
	objective: "reach" | "engagement";
	postTarget: "facebook" | "instagram";
	postExternalId: string;
	pageId: string;
	instagramId: string | null;
	dailyBudget: number;
	currency: string;
	startsAt: Date;
	endsAt: Date;
	audience: BoostTargeting;
	onCreated?: (ids: BoostIds) => Promise<void>;
}): Promise<
	Required<BoostIds> & { droppedInstagram: boolean; droppedRegions: string[] }
> {
	const token = input.userToken;
	const act = input.accountId;
	const ids: BoostIds = {};
	const record = async (part: BoostIds) => {
		Object.assign(ids, part);
		await input.onCreated?.({ ...ids });
	};

	try {
		// Which post, and whether a Facebook post may also run on Instagram.
		let creative: Record<string, string>;
		let audience = input.audience;
		let droppedInstagram = false;
		if (input.postTarget === "instagram") {
			if (!input.instagramId) {
				throw new MetaError(
					"No Instagram account is linked to the Page.",
					false,
				);
			}
			creative = {
				object_id: input.pageId,
				instagram_user_id: input.instagramId,
				source_instagram_media_id: input.postExternalId,
			};
		} else {
			const storyId = await storyIdFor(
				input.postExternalId,
				input.pageId,
				token,
			);
			creative = { object_story_id: storyId };
			if (audience.platforms.includes("instagram")) {
				const check = await graph<{ is_instagram_eligible?: boolean }>(
					`/${storyId}`,
					{ token, params: { fields: "is_instagram_eligible" } },
				).catch(() => ({ is_instagram_eligible: false }));
				if (check.is_instagram_eligible && input.instagramId) {
					creative.instagram_user_id = input.instagramId;
				} else {
					droppedInstagram = true;
					audience = { ...audience, platforms: ["facebook"] };
				}
			}
		}

		// Looked up before anything is created, so a miss costs nothing. An
		// area that isn't found leaves its whole country in.
		const areas = await resolveMetaRegions(
			audience.regions ?? [],
			audience.countries,
			token,
		);

		const campaign = await graph<{ id: string }>(`/${act}/campaigns`, {
			token,
			method: "POST",
			params: {
				name: input.name,
				objective:
					input.objective === "reach"
						? "OUTCOME_AWARENESS"
						: "OUTCOME_ENGAGEMENT",
				status: "PAUSED",
				special_ad_categories: "[]",
				is_adset_budget_sharing_enabled: "false",
			},
		});
		await record({ campaignId: campaign.id });

		const adSet = await graph<{ id: string }>(`/${act}/adsets`, {
			token,
			method: "POST",
			params: {
				name: input.name,
				campaign_id: campaign.id,
				status: "ACTIVE",
				daily_budget: toMinorUnits(input.dailyBudget, input.currency),
				billing_event: "IMPRESSIONS",
				bid_strategy: "LOWEST_COST_WITHOUT_CAP",
				start_time: input.startsAt.toISOString(),
				end_time: input.endsAt.toISOString(),
				targeting: JSON.stringify(targetingSpec(audience, areas.regions)),
				...(input.objective === "reach"
					? {
							optimization_goal: "REACH",
							promoted_object: JSON.stringify({ page_id: input.pageId }),
						}
					: {
							optimization_goal: "POST_ENGAGEMENT",
							destination_type: "ON_POST",
						}),
			},
		});
		await record({ adSetId: adSet.id });

		const made = await graph<{ id: string }>(`/${act}/adcreatives`, {
			token,
			method: "POST",
			params: { name: input.name, ...creative },
		});
		await record({ creativeId: made.id });

		const ad = await graph<{ id: string }>(`/${act}/ads`, {
			token,
			method: "POST",
			params: {
				name: input.name,
				adset_id: adSet.id,
				creative: JSON.stringify({ creative_id: made.id }),
				status: "ACTIVE",
			},
		});
		await record({ adId: ad.id });

		await setMetaCampaignStatus({
			campaignId: campaign.id,
			userToken: token,
			status: "ACTIVE",
		});
		return {
			campaignId: campaign.id,
			adSetId: adSet.id,
			creativeId: made.id,
			adId: ad.id,
			droppedInstagram,
			droppedRegions: areas.dropped,
		};
	} catch (error) {
		if (ids.campaignId) {
			await graph(`/${ids.campaignId}`, {
				token,
				method: "POST",
				params: { status: "DELETED" },
			}).catch(() => {});
		}
		throw error;
	}
}

export async function setMetaCampaignStatus(input: {
	campaignId: string;
	userToken: string;
	status: "ACTIVE" | "PAUSED";
}): Promise<void> {
	await graph(`/${input.campaignId}`, {
		token: input.userToken,
		method: "POST",
		params: { status: input.status },
	});
}

/** The ad's delivery status, and Meta's reason when it rejected it. */
export async function readMetaBoost(input: {
	adId: string;
	userToken: string;
}): Promise<{ status: string; problem: string | null }> {
	const ad = await graph<{
		effective_status?: string;
		ad_review_feedback?: { global?: Record<string, string> };
		issues_info?: { error_message?: string; error_summary?: string }[];
	}>(`/${input.adId}`, {
		token: input.userToken,
		params: { fields: "effective_status,ad_review_feedback,issues_info" },
	});
	const review = Object.values(ad.ad_review_feedback?.global ?? {})[0];
	const issue = ad.issues_info?.[0];
	return {
		status: ad.effective_status ?? "UNKNOWN",
		problem: review ?? issue?.error_summary ?? issue?.error_message ?? null,
	};
}
