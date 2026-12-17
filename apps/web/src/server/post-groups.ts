import { and, contentItem, eq, getDb, inArray, ne, sql } from "@et/db";
import { afterApproval } from "#/server/social/publish";

/**
 * One idea on several channels is one post per channel sharing `group_id`.
 * Each keeps its own caption, status and publishing record; these helpers
 * make the group act as one where a person expects it to: a decision, a
 * picture or an edit made on one reaches the others.
 *
 * Called after the change to the one post, so every existing path (web,
 * Telegram, scheduler) stays exactly as it was for a post on its own.
 */

/** The other posts in the post's group that are still open. */
async function openSiblings(
	itemId: string,
	statuses: ("draft" | "approved")[] = ["draft", "approved"],
): Promise<string[]> {
	const rows = await getDb()
		.select({ id: contentItem.id })
		.from(contentItem)
		.where(
			and(
				sql`${contentItem.groupId} = (select group_id from content_items where id = ${itemId})`,
				ne(contentItem.id, itemId),
				inArray(contentItem.status, statuses),
			),
		);
	return rows.map((row) => row.id);
}

/**
 * Approving or rejecting one decides the rest of the group still waiting.
 * Approved ones then go out like any approved post.
 */
export async function spreadDecision(
	itemId: string,
	decision: {
		status: "approved" | "rejected";
		reviewedBy: string;
	},
): Promise<string[]> {
	const siblings = await openSiblings(itemId, ["draft"]);
	if (siblings.length === 0) return [];
	const decided = await getDb()
		.update(contentItem)
		.set({
			status: decision.status,
			reviewedBy: decision.reviewedBy,
			reviewedAt: new Date(),
			updatedAt: new Date(),
		})
		.where(
			and(inArray(contentItem.id, siblings), eq(contentItem.status, "draft")),
		)
		.returning({ id: contentItem.id });
	if (decision.status === "approved") {
		for (const { id } of decided) await afterApproval(id);
	}
	return decided.map((row) => row.id);
}

/** The post's picture or video, and its format, on the rest of the group. */
export async function spreadMedia(itemId: string): Promise<void> {
	const siblings = await openSiblings(itemId);
	if (siblings.length === 0) return;
	await getDb()
		.update(contentItem)
		.set({
			media: sql`(select media from content_items where id = ${itemId})`,
			format: sql`(select format from content_items where id = ${itemId})`,
			updatedAt: new Date(),
		})
		.where(inArray(contentItem.id, siblings));
}

/**
 * A new caption reaches the channels that had the same caption as before.
 * Captions written for a channel of their own are left alone.
 */
export async function spreadBody(
	itemId: string,
	previousBody: string,
	body: string,
	/** A person's edit, kept so the agents learn; not for an AI rewrite. */
	correction: boolean,
): Promise<void> {
	const siblings = await openSiblings(itemId);
	if (siblings.length === 0) return;
	await getDb()
		.update(contentItem)
		.set({
			body,
			...(correction
				? {
						originalBody: sql`coalesce(${contentItem.originalBody}, ${contentItem.body})`,
					}
				: {}),
			updatedAt: new Date(),
		})
		.where(
			and(
				inArray(contentItem.id, siblings),
				eq(contentItem.body, previousBody),
			),
		);
}
