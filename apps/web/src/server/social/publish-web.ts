import { and, contentItem, eq, getDb } from "@et/db";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { fail } from "#/server/errors";
import { requireModule } from "#/server/modules";
import { spreadDecision } from "#/server/post-groups";
import { publishItem } from "#/server/social/publish";

const SKIP_REASONS: Record<string, string> = {
	"not connected":
		"This channel isn't connected for this workspace. An owner can connect it on the Channels page.",
	"no Instagram account":
		"The connected Facebook Page has no Instagram account linked to it.",
	"not in the pilot":
		"Automatic posting isn't switched on for this workspace yet.",
	"not a social channel": "This post's channel isn't one the app can post to.",
	"not approved": "Only an approved post can go out.",
	"not found": "Not found.",
};

/**
 * "Post now" and "Retry" from the web. Approves a draft in the same act —
 * pressing it is the approval — then posts while the person waits.
 */
export const publishPostNow = createServerFn({ method: "POST" })
	.validator(z.object({ orgId: z.string().uuid(), itemId: z.string().uuid() }))
	.handler(async ({ data }) => {
		const { access } = await requireModule(data.orgId, "content", "edit");
		const db = getDb();
		const [item] = await db
			.select({ status: contentItem.status })
			.from(contentItem)
			.where(
				and(eq(contentItem.id, data.itemId), eq(contentItem.orgId, data.orgId)),
			)
			.limit(1);
		if (!item) fail("Not found.", 404);
		if (item.status === "published") fail("That post is already out.", 409);
		if (item.status === "rejected") fail("That post was rejected.", 409);

		if (item.status === "draft") {
			await db
				.update(contentItem)
				.set({
					status: "approved",
					reviewedBy: access.memberId,
					reviewedAt: new Date(),
					updatedAt: new Date(),
				})
				.where(
					and(eq(contentItem.id, data.itemId), eq(contentItem.status, "draft")),
				);
			// Approving is for the whole post; the other channels go out on
			// their own schedule.
			await spreadDecision(data.itemId, {
				status: "approved",
				reviewedBy: access.memberId,
			});
		}

		const outcome = await publishItem(data.itemId);
		switch (outcome.status) {
			case "skipped":
				fail(
					SKIP_REASONS[outcome.reason] ?? "This post can't be published.",
					409,
				);
				break;
			case "busy":
				fail("It's already posted, or being posted right now.", 409);
				break;
			case "failed":
				fail(outcome.error, 502);
				break;
		}
		return outcome;
	});
