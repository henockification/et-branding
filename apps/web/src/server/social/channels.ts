import { and, eq, getDb, integration, sql } from "@et/db";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAccess } from "#/server/access";
import type { AdAccountChoice } from "#/server/ads/accounts";
import { fail } from "#/server/errors";
import { isPostingPilot } from "#/server/pilot";
import {
	type LinkedInView,
	linkedInView,
} from "#/server/social/linkedin-channels";
import {
	listPages,
	type MetaAdAccount,
	type MetaPage,
	metaConfigured,
	subscribeToComments,
} from "#/server/social/meta";
import {
	decryptCredentials,
	encryptCredentials,
} from "#/server/social/secrets";

/**
 * Which social accounts a workspace has connected, kept in `integrations`.
 *
 * Meta is two kinds of row (three with Ads Insights, see `ads/accounts.ts`):
 * - `user`: the person who signed in, with their long-lived token and the
 *   Pages they could pick from. Kept so a different Page can be chosen later
 *   without signing in again.
 * - `page`: the one Page (and its linked Instagram account) posts go to. Its
 *   token is what publishing uses. One per workspace.
 *
 * Tokens are only ever in `credentials`, encrypted.
 */

type PageChoice = {
	id: string;
	name: string;
	instagram: { id: string; username: string | null } | null;
};

type UserMetadata = {
	kind: "user";
	userName: string;
	pages: PageChoice[];
	/** Ad accounts they can read, for Ads Insights. Empty without `ads_read`. */
	adAccounts?: AdAccountChoice[];
};
type PageMetadata = {
	kind: "page";
	instagramId: string | null;
	instagramUsername: string | null;
	/** Meta tells the app about new comments; false before reconnecting. */
	commentsReady?: boolean;
};

/** What publishing needs to post for a workspace. */
export type MetaChannel = {
	integrationId: string;
	pageId: string;
	pageName: string;
	pageToken: string;
	instagram: { id: string; username: string | null } | null;
};

const USER_PREFIX = "user:";

async function savePage(orgId: string, page: MetaPage): Promise<void> {
	const db = getDb();
	const metadata: PageMetadata = {
		kind: "page",
		instagramId: page.instagram?.id ?? null,
		instagramUsername: page.instagram?.username ?? null,
		commentsReady: await subscribeToComments(page.id, page.token),
	};
	// One Page per workspace: connecting another replaces it.
	await db
		.delete(integration)
		.where(
			and(
				eq(integration.orgId, orgId),
				eq(integration.provider, "meta"),
				sql`${integration.metadata}->>'kind' = 'page'`,
				sql`${integration.externalId} <> ${page.id}`,
			),
		);
	const values = {
		orgId,
		provider: "meta" as const,
		externalId: page.id,
		displayName: page.name,
		credentials: await encryptCredentials({ token: page.token }),
		metadata,
		status: "connected" as const,
		expiresAt: null,
		updatedAt: new Date(),
	};
	await db
		.insert(integration)
		.values(values)
		.onConflictDoUpdate({
			target: [integration.orgId, integration.provider, integration.externalId],
			set: values,
		});
}

/**
 * After the Facebook sign-in. Connects the Page straight away when there is
 * only one to choose; otherwise the Channels page asks which.
 */
export async function saveMetaLogin(input: {
	orgId: string;
	user: { id: string; name: string };
	token: string;
	expiresAt: Date | null;
	pages: MetaPage[];
	adAccounts?: MetaAdAccount[];
}): Promise<"connected" | "choose" | "no_pages"> {
	const db = getDb();
	const metadata: UserMetadata = {
		kind: "user",
		userName: input.user.name,
		pages: input.pages.map(({ id, name, instagram }) => ({
			id,
			name,
			instagram,
		})),
		adAccounts: (input.adAccounts ?? []).map(
			({ id, name, currency, active }) => ({ id, name, currency, active }),
		),
	};
	// Only the latest sign-in is kept.
	await db
		.delete(integration)
		.where(
			and(
				eq(integration.orgId, input.orgId),
				eq(integration.provider, "meta"),
				sql`${integration.metadata}->>'kind' = 'user'`,
			),
		);
	await db.insert(integration).values({
		orgId: input.orgId,
		provider: "meta",
		externalId: `${USER_PREFIX}${input.user.id}`,
		displayName: input.user.name,
		credentials: await encryptCredentials({ token: input.token }),
		metadata,
		status: "connected",
		expiresAt: input.expiresAt,
	});

	if (input.pages.length === 0) return "no_pages";
	const [only] = input.pages;
	if (input.pages.length === 1 && only) {
		await savePage(input.orgId, only);
		return "connected";
	}
	return "choose";
}

/** The connected Page, decrypted, or null when there is none or it lapsed. */
export async function loadMetaChannel(
	orgId: string,
): Promise<MetaChannel | null> {
	const [row] = await getDb()
		.select({
			id: integration.id,
			externalId: integration.externalId,
			displayName: integration.displayName,
			credentials: integration.credentials,
			metadata: integration.metadata,
		})
		.from(integration)
		.where(
			and(
				eq(integration.orgId, orgId),
				eq(integration.provider, "meta"),
				eq(integration.status, "connected"),
				sql`${integration.metadata}->>'kind' = 'page'`,
			),
		)
		.limit(1);
	if (!row?.externalId || !row.credentials) return null;

	const { token } = await decryptCredentials<{ token: string }>(
		row.credentials,
	);
	const metadata = (row.metadata ?? {}) as Partial<PageMetadata>;
	return {
		integrationId: row.id,
		pageId: row.externalId,
		pageName: row.displayName ?? "Facebook Page",
		pageToken: token,
		instagram: metadata.instagramId
			? {
					id: metadata.instagramId,
					username: metadata.instagramUsername ?? null,
				}
			: null,
	};
}

/** Meta said the token is dead; posting stops until someone reconnects. */
export async function markChannelExpired(integrationId: string): Promise<void> {
	await getDb()
		.update(integration)
		.set({ status: "expired", updatedAt: new Date() })
		.where(eq(integration.id, integrationId));
}

const orgSchema = z.object({ orgId: z.string().uuid() });

export type ChannelsView = {
	canManage: boolean;
	/** The app's Meta keys are set; without them nothing can connect. */
	configured: boolean;
	/** Automatic posting is switched on for this workspace. */
	pilot: boolean;
	page: {
		name: string;
		id: string;
		status: "connected" | "expired" | "revoked";
		instagram: string | null;
		hasInstagram: boolean;
		/** Comment replies can work: connected since they were added. */
		commentsReady: boolean;
	} | null;
	signedInAs: string | null;
	choices: PageChoice[];
	linkedin: LinkedInView;
};

export const fetchChannels = createServerFn({ method: "GET" })
	.validator(orgSchema)
	.handler(async ({ data }): Promise<ChannelsView> => {
		const access = await requireAccess(data.orgId, "read");
		const rows = await getDb()
			.select({
				externalId: integration.externalId,
				displayName: integration.displayName,
				metadata: integration.metadata,
				status: integration.status,
			})
			.from(integration)
			.where(
				and(
					eq(integration.orgId, data.orgId),
					eq(integration.provider, "meta"),
				),
			);

		const pageRow = rows.find((row) => row.metadata?.kind === "page");
		const userRow = rows.find((row) => row.metadata?.kind === "user");
		const pageMeta = (pageRow?.metadata ?? {}) as Partial<PageMetadata>;
		const userMeta = (userRow?.metadata ?? {}) as Partial<UserMetadata>;

		return {
			canManage: access.role === "owner",
			configured: metaConfigured(),
			pilot: isPostingPilot(data.orgId),
			page: pageRow?.externalId
				? {
						id: pageRow.externalId,
						name: pageRow.displayName ?? "Facebook Page",
						status: pageRow.status,
						instagram: pageMeta.instagramUsername ?? null,
						hasInstagram: Boolean(pageMeta.instagramId),
						commentsReady: pageMeta.commentsReady === true,
					}
				: null,
			signedInAs: userRow?.displayName ?? null,
			// Only owners pick; nobody else needs the list of someone's Pages.
			choices: access.role === "owner" ? (userMeta.pages ?? []) : [],
			linkedin: await linkedInView(data.orgId, access.role === "owner"),
		};
	});

/** Picks which of the signed-in person's Pages posts go to. */
export const chooseMetaPage = createServerFn({ method: "POST" })
	.validator(orgSchema.extend({ pageId: z.string().min(1).max(64) }))
	.handler(async ({ data }) => {
		await requireAccess(data.orgId, "manage");
		const [user] = await getDb()
			.select({ credentials: integration.credentials })
			.from(integration)
			.where(
				and(
					eq(integration.orgId, data.orgId),
					eq(integration.provider, "meta"),
					sql`${integration.metadata}->>'kind' = 'user'`,
				),
			)
			.limit(1);
		if (!user?.credentials) fail("Sign in with Facebook first.", 409);

		const { token } = await decryptCredentials<{ token: string }>(
			user.credentials,
		);
		// Fetched again rather than trusting the stored list: the Page token
		// is only ever read from Meta, never from a request.
		const pages = await listPages(token).catch(() =>
			fail("Facebook sign-in has lapsed. Connect again.", 409),
		);
		const page = pages.find((p) => p.id === data.pageId);
		if (!page) fail("That Page isn't available to this sign-in.", 404);
		await savePage(data.orgId, page);
		return { connected: page.name };
	});

/** Removes the Facebook and Instagram connection. Posts go back to Telegram. */
export const disconnectMeta = createServerFn({ method: "POST" })
	.validator(orgSchema)
	.handler(async ({ data }) => {
		await requireAccess(data.orgId, "manage");
		await getDb()
			.delete(integration)
			.where(
				and(
					eq(integration.orgId, data.orgId),
					eq(integration.provider, "meta"),
				),
			);
		return { disconnected: true };
	});
