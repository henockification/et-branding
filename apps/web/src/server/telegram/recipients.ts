import { and, eq, getDb, inArray, isNotNull, orgMember } from "@et/db";

/**
 * The Telegram chats of the people who can act on a brand's posts. A
 * `member` cannot approve or edit, so they are left out.
 */
export async function approverChats(orgId: string): Promise<number[]> {
	const rows = await getDb()
		.select({ telegramUserId: orgMember.telegramUserId })
		.from(orgMember)
		.where(
			and(
				eq(orgMember.orgId, orgId),
				isNotNull(orgMember.telegramUserId),
				inArray(orgMember.role, ["owner", "approver"]),
			),
		);
	return rows.map((row) => Number(row.telegramUserId));
}

/** The owners' Telegram chats: decisions that spend money are theirs. */
export async function ownerChats(orgId: string): Promise<number[]> {
	const rows = await getDb()
		.select({ telegramUserId: orgMember.telegramUserId })
		.from(orgMember)
		.where(
			and(
				eq(orgMember.orgId, orgId),
				isNotNull(orgMember.telegramUserId),
				eq(orgMember.role, "owner"),
			),
		);
	return rows.map((row) => Number(row.telegramUserId));
}
