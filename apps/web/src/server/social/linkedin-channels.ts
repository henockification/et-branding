import { and, eq, getDb, integration, sql } from "@et/db";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAccess } from "#/server/access";
import { fail } from "#/server/errors";
import {
	type LinkedInApp,
	type LinkedInOrganization,
	type LinkedInTokens,
	linkedInConfigured,
	linkedInOrganizations,
	refreshLinkedInToken,
} from "#/server/social/linkedin";
import {
	decryptCredentials,
	encryptCredentials,
} from "#/server/social/secrets";

/**
 * The workspace's LinkedIn connection, in `integrations` (provider
 * `linkedin`), as two kinds of row:
 * - `target`: who posts go out as — the person, or one company Page — with
 *   the token to do it. One per workspace.
 * - `login`: a Page admin's sign-in and the Pages they could pick from, kept
 *   so another Page can be chosen without signing in again.
 */

type StoredTokens = {
	token: string;
	expiresAt: string;
	refreshToken: string | null;
	refreshExpiresAt: string | null;
};

type TargetMetadata = {
	kind: "target";
	app: LinkedInApp;
	authorType: "person" | "organization";
};

type LoginMetadata = {
	kind: "login";
	userName: string;
	organizations: LinkedInOrganization[];
};

/** What publishing needs to post for a workspace. */
export type LinkedInChannel = {
	integrationId: string;
	author: string;
	name: string;
	authorType: "person" | "organization";
	token: string;
};

/** Renew this close to expiry, when LinkedIn gave a refresh token. */
const REFRESH_MARGIN_MS = 3 * 24 * 60 * 60 * 1000;

function stored(tokens: LinkedInTokens): StoredTokens {
	return {
		token: tokens.token,
		expiresAt: tokens.expiresAt.toISOString(),
		refreshToken: tokens.refreshToken,
		refreshExpiresAt: tokens.refreshExpiresAt?.toISOString() ?? null,
	};
}

async function saveTarget(input: {
	orgId: string;
	app: LinkedInApp;
	author: string;
	name: string;
	authorType: "person" | "organization";
	tokens: LinkedInTokens;
}): Promise<void> {
	const db = getDb();
	// One destination per workspace: connecting another replaces it.
	await db
		.delete(integration)
		.where(
			and(
				eq(integration.orgId, input.orgId),
				eq(integration.provider, "linkedin"),
				sql`${integration.metadata}->>'kind' = 'target'`,
				sql`${integration.externalId} <> ${input.author}`,
			),
		);
	const metadata: TargetMetadata = {
		kind: "target",
		app: input.app,
		authorType: input.authorType,
	};
	const values = {
		orgId: input.orgId,
		provider: "linkedin" as const,
		externalId: input.author,
		displayName: input.name,
		credentials: await encryptCredentials(stored(input.tokens)),
		metadata,
		status: "connected" as const,
		expiresAt: input.tokens.refreshExpiresAt ?? input.tokens.expiresAt,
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

/** After signing in with the personal-profile app: posts go out as them. */
export async function saveLinkedInMember(input: {
	orgId: string;
	member: { id: string; name: string };
	tokens: LinkedInTokens;
}): Promise<"connected"> {
	await saveTarget({
		orgId: input.orgId,
		app: "member",
		author: `urn:li:person:${input.member.id}`,
		name: input.member.name,
		authorType: "person",
		tokens: input.tokens,
	});
	return "connected";
}

/** After signing in with the Pages app: one Page connects straight away. */
export async function saveLinkedInPagesLogin(input: {
	orgId: string;
	tokens: LinkedInTokens;
	organizations: LinkedInOrganization[];
}): Promise<"connected" | "choose" | "no_pages"> {
	const db = getDb();
	await db
		.delete(integration)
		.where(
			and(
				eq(integration.orgId, input.orgId),
				eq(integration.provider, "linkedin"),
				sql`${integration.metadata}->>'kind' = 'login'`,
			),
		);
	const metadata: LoginMetadata = {
		kind: "login",
		userName: "LinkedIn Page admin",
		organizations: input.organizations,
	};
	await db.insert(integration).values({
		orgId: input.orgId,
		provider: "linkedin",
		externalId: "login",
		displayName: "LinkedIn Page admin",
		credentials: await encryptCredentials(stored(input.tokens)),
		metadata,
		status: "connected",
		expiresAt: input.tokens.refreshExpiresAt ?? input.tokens.expiresAt,
	});

	if (input.organizations.length === 0) return "no_pages";
	const [only] = input.organizations;
	if (input.organizations.length === 1 && only) {
		await saveTarget({
			orgId: input.orgId,
			app: "org",
			author: `urn:li:organization:${only.id}`,
			name: only.name,
			authorType: "organization",
			tokens: input.tokens,
		});
		return "connected";
	}
	return "choose";
}

function revive(tokens: StoredTokens): LinkedInTokens {
	return {
		token: tokens.token,
		expiresAt: new Date(tokens.expiresAt),
		refreshToken: tokens.refreshToken,
		refreshExpiresAt: tokens.refreshExpiresAt
			? new Date(tokens.refreshExpiresAt)
			: null,
	};
}

/**
 * The connected profile or Page, decrypted and with a live token, or null
 * when there is none, it lapsed, or LinkedIn's token ran out.
 */
export async function loadLinkedInChannel(
	orgId: string,
): Promise<LinkedInChannel | null> {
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
				eq(integration.provider, "linkedin"),
				eq(integration.status, "connected"),
				sql`${integration.metadata}->>'kind' = 'target'`,
			),
		)
		.limit(1);
	if (!row?.externalId || !row.credentials) return null;
	const metadata = row.metadata as TargetMetadata;

	let tokens = revive(await decryptCredentials<StoredTokens>(row.credentials));
	const now = Date.now();
	if (tokens.expiresAt.getTime() - now < REFRESH_MARGIN_MS) {
		if (
			tokens.refreshToken &&
			(!tokens.refreshExpiresAt || tokens.refreshExpiresAt.getTime() > now)
		) {
			try {
				const fresh = await refreshLinkedInToken(
					metadata.app,
					tokens.refreshToken,
				);
				tokens = {
					...fresh,
					refreshToken: fresh.refreshToken ?? tokens.refreshToken,
					refreshExpiresAt: fresh.refreshExpiresAt ?? tokens.refreshExpiresAt,
				};
				await getDb()
					.update(integration)
					.set({
						credentials: await encryptCredentials(stored(tokens)),
						expiresAt: tokens.refreshExpiresAt ?? tokens.expiresAt,
						updatedAt: new Date(),
					})
					.where(eq(integration.id, row.id));
			} catch (error) {
				console.error(`linkedin refresh for ${orgId} failed`, error);
			}
		}
		if (tokens.expiresAt.getTime() <= now) {
			await markLinkedInExpired(row.id);
			return null;
		}
	}

	return {
		integrationId: row.id,
		author: row.externalId,
		name: row.displayName ?? "LinkedIn",
		authorType: metadata.authorType,
		token: tokens.token,
	};
}

export async function markLinkedInExpired(
	integrationId: string,
): Promise<void> {
	await getDb()
		.update(integration)
		.set({ status: "expired", updatedAt: new Date() })
		.where(eq(integration.id, integrationId));
}

export type LinkedInView = {
	/** The personal-profile app's keys are set. */
	memberAvailable: boolean;
	/** The company Pages app's keys are set (LinkedIn approved it). */
	pagesAvailable: boolean;
	target: {
		name: string;
		authorType: "person" | "organization";
		status: "connected" | "expired" | "revoked";
		/** When it stops working unless reconnected. */
		expiresAt: string | null;
	} | null;
	choices: LinkedInOrganization[];
};

export async function linkedInView(
	orgId: string,
	isOwner: boolean,
): Promise<LinkedInView> {
	const rows = await getDb()
		.select({
			displayName: integration.displayName,
			metadata: integration.metadata,
			status: integration.status,
			expiresAt: integration.expiresAt,
		})
		.from(integration)
		.where(
			and(eq(integration.orgId, orgId), eq(integration.provider, "linkedin")),
		);
	const target = rows.find((row) => row.metadata?.kind === "target");
	const login = rows.find((row) => row.metadata?.kind === "login");
	return {
		memberAvailable: linkedInConfigured("member"),
		pagesAvailable: linkedInConfigured("org"),
		target: target
			? {
					name: target.displayName ?? "LinkedIn",
					authorType: (target.metadata as TargetMetadata).authorType,
					status: target.status,
					expiresAt: target.expiresAt?.toISOString() ?? null,
				}
			: null,
		choices:
			isOwner && login
				? ((login.metadata as LoginMetadata).organizations ?? [])
				: [],
	};
}

const orgSchema = z.object({ orgId: z.string().uuid() });

/** Picks which of the signed-in admin's Pages posts go out as. */
export const chooseLinkedInPage = createServerFn({ method: "POST" })
	.validator(orgSchema.extend({ organizationId: z.string().min(1).max(32) }))
	.handler(async ({ data }) => {
		await requireAccess(data.orgId, "manage");
		const [login] = await getDb()
			.select({ credentials: integration.credentials })
			.from(integration)
			.where(
				and(
					eq(integration.orgId, data.orgId),
					eq(integration.provider, "linkedin"),
					sql`${integration.metadata}->>'kind' = 'login'`,
				),
			)
			.limit(1);
		if (!login?.credentials) fail("Sign in with LinkedIn first.", 409);
		const tokens = revive(
			await decryptCredentials<StoredTokens>(login.credentials),
		);
		// Asked again rather than trusting the stored list.
		const organizations = await linkedInOrganizations(tokens.token).catch(() =>
			fail("LinkedIn sign-in has lapsed. Connect again.", 409),
		);
		const chosen = organizations.find((o) => o.id === data.organizationId);
		if (!chosen) fail("That Page isn't available to this sign-in.", 404);
		await saveTarget({
			orgId: data.orgId,
			app: "org",
			author: `urn:li:organization:${chosen.id}`,
			name: chosen.name,
			authorType: "organization",
			tokens,
		});
		return { connected: chosen.name };
	});

/** Removes the LinkedIn connection. Posts go back to Telegram. */
export const disconnectLinkedIn = createServerFn({ method: "POST" })
	.validator(orgSchema)
	.handler(async ({ data }) => {
		await requireAccess(data.orgId, "manage");
		await getDb()
			.delete(integration)
			.where(
				and(
					eq(integration.orgId, data.orgId),
					eq(integration.provider, "linkedin"),
				),
			);
		return { disconnected: true };
	});
