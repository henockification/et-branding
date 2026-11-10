import { eq, getDb, orgMember } from "@et/db";
import {
	createInviteToken,
	createLinkToken,
	INVITE_TTL_MINUTES,
	inviteLink,
	LINK_TTL_MINUTES,
} from "@et/telegram";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAccess } from "#/server/access";
import { fail } from "#/server/errors";
import { seatUsage } from "#/server/invite-core";
import { inviteSecret } from "#/server/telegram/client";

/**
 * Mints a Telegram invite for a workspace.
 *
 * Owners only, like web invites, and within the same limits the platform admin
 * sets: the team-invite switch and the seat limit. The link can be opened by
 * several people within its day, so the seat limit is checked again when each
 * one joins — see `handleStart`.
 */
export const createTelegramInvite = createServerFn({ method: "POST" })
	.validator(z.object({ orgId: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireAccess(data.orgId, "manage");

		const seats = await seatUsage(data.orgId);
		if (!seats.teamInvitesEnabled) {
			fail(
				"Team invites are turned off for this workspace. Contact your account manager.",
				403,
			);
		}
		if (seats.limit !== null && seats.used >= seats.limit) {
			fail(`This workspace has used all ${seats.limit} seats.`, 403);
		}

		const token = await createInviteToken({
			orgId: data.orgId,
			secret: inviteSecret(),
		});

		const botUsername = process.env.TELEGRAM_BOT_USERNAME;

		return {
			token,
			expiresInHours: INVITE_TTL_MINUTES / 60,
			/** Null until the bot's username is configured; the token still works. */
			link: botUsername ? inviteLink(botUsername, token) : null,
		};
	});

/**
 * A personal link that connects the caller's own Telegram account to their
 * existing membership, so they keep their role there.
 *
 * Any member may ask, for themselves only: the token names the caller's own
 * membership row, never one chosen by the client. It takes no seat, so the
 * team-invite switch and the seat limit do not apply.
 */
export const createTelegramLink = createServerFn({ method: "POST" })
	.validator(z.object({ orgId: z.string().uuid() }))
	.handler(async ({ data }) => {
		const access = await requireAccess(data.orgId, "read");

		const [member] = await getDb()
			.select({ telegramUserId: orgMember.telegramUserId })
			.from(orgMember)
			.where(eq(orgMember.id, access.memberId))
			.limit(1);

		const token = await createLinkToken({
			memberId: access.memberId,
			secret: inviteSecret(),
		});
		const botUsername = process.env.TELEGRAM_BOT_USERNAME;

		return {
			token,
			expiresInMinutes: LINK_TTL_MINUTES,
			/** Already connected: opening the link moves it to another account. */
			alreadyConnected: Boolean(member?.telegramUserId),
			link: botUsername ? inviteLink(botUsername, token) : null,
		};
	});
