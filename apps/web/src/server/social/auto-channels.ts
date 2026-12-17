import { and, eq, getDb, integration, sql } from "@et/db";
import { isPostingPilot } from "#/server/pilot";
import { loadMetaChannel } from "#/server/social/channels";

/**
 * The channels the app posts to by itself for a workspace; everything else
 * is handed over on Telegram to post by hand. Only pilot workspaces post.
 */
export async function autoChannels(orgId: string): Promise<string[]> {
	if (!isPostingPilot(orgId)) return [];
	const [meta, linkedin] = await Promise.all([
		loadMetaChannel(orgId).catch(() => null),
		getDb()
			.select({ id: integration.id })
			.from(integration)
			.where(
				and(
					eq(integration.orgId, orgId),
					eq(integration.provider, "linkedin"),
					eq(integration.status, "connected"),
					sql`${integration.metadata}->>'kind' = 'target'`,
				),
			)
			.limit(1),
	]);
	const channels: string[] = [];
	if (meta) channels.push("facebook");
	if (meta?.instagram) channels.push("instagram");
	if (linkedin.length > 0) channels.push("linkedin");
	return channels;
}
