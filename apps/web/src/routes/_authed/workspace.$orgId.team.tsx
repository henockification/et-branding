import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { Check, Copy, Send } from "lucide-react";
import { useState } from "react";
import { Page, Panel } from "#/components/page";
import { People } from "#/components/people";
import { SettingsHeader } from "#/components/settings-tabs";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { loadWorkspace, organizationsQuery } from "#/lib/queries";
import { createTelegramInvite, createTelegramLink } from "#/server/invites";
import { fetchPeople } from "#/server/web-invites";

export const Route = createFileRoute("/_authed/workspace/$orgId/team")({
	loader: async ({ context, params }) => {
		// Membership only, like every workspace page: anything else is a 404.
		const org = await loadWorkspace(context.queryClient, params.orgId);
		if (!org || org.status === "suspended") throw notFound();
	},
	component: Team,
});

function Team() {
	const { orgId } = Route.useParams();
	const { data } = useQuery(organizationsQuery);
	const org = data?.organizations.find((o) => o.id === orgId);

	return (
		<Page>
			<SettingsHeader orgId={orgId} active="team">
				Who can see and approve this workspace's posts. One list for the web and
				Telegram.
			</SettingsHeader>

			<div className="grid gap-brand-6 lg:grid-cols-3">
				<div className="lg:col-span-2">
					<People orgId={orgId} />
				</div>
				<aside className="space-y-brand-6">
					<ConnectTelegram orgId={orgId} />
					{org?.role === "owner" ? <TelegramInvite orgId={orgId} /> : null}
				</aside>
			</div>
		</Page>
	);
}

/**
 * Connects the signed-in person's own Telegram account to their membership,
 * keeping their role — unlike the team invite, which adds a new member.
 */
function ConnectTelegram({ orgId }: { orgId: string }) {
	const people = useQuery({
		queryKey: ["people", orgId],
		queryFn: () => fetchPeople({ data: { orgId } }),
	});
	const me = people.data?.found
		? people.data.members.find((m) => m.id === people.data.myMemberId)
		: undefined;

	const link = useMutation({
		mutationFn: () => createTelegramLink({ data: { orgId } }),
	});
	const value = link.data
		? (link.data.link ?? `/start ${link.data.token}`)
		: null;

	return (
		<Panel
			title="Connect your Telegram"
			description="Drafts, the weekly plan and photo polish happen in the bot. Connecting keeps your role there."
			actions={
				me?.onTelegram ? (
					<Badge variant="success">
						<Check aria-hidden /> Connected
					</Badge>
				) : null
			}
		>
			<div className="space-y-brand-4">
				<Button
					className="w-full"
					variant={me?.onTelegram ? "outline" : "default"}
					onClick={() => link.mutate()}
					disabled={link.isPending}
				>
					<Send aria-hidden />
					{link.isPending
						? "Creating…"
						: me?.onTelegram
							? "Connect a different account"
							: "Connect Telegram"}
				</Button>

				{link.isError ? (
					<p className="type-caption text-destructive">{link.error.message}</p>
				) : null}

				{link.data && value ? (
					<div className="space-y-2 rounded-md border border-dashed p-3">
						{link.data.link ? (
							<Button asChild size="sm" className="w-full">
								<a href={link.data.link} target="_blank" rel="noreferrer">
									Open in Telegram
								</a>
							</Button>
						) : (
							<code className="block break-all text-xs">{value}</code>
						)}
						<p className="type-caption text-muted-foreground">
							Open it on the phone or computer where you use Telegram. Works for{" "}
							{link.data.expiresInMinutes} minutes, for you only.
							{link.data.alreadyConnected
								? " It replaces the account connected now."
								: ""}
						</p>
					</div>
				) : null}
			</div>
		</Panel>
	);
}

/**
 * Mints a Telegram invite on demand rather than showing a standing link: the
 * token is short-lived, so one rendered at page load would often be stale by
 * the time anyone sent it.
 */
function TelegramInvite({ orgId }: { orgId: string }) {
	const [copied, setCopied] = useState(false);
	const invite = useMutation({
		mutationFn: () => createTelegramInvite({ data: { orgId } }),
		onSuccess: () => setCopied(false),
	});
	const value = invite.data
		? (invite.data.link ?? `/start ${invite.data.token}`)
		: null;

	return (
		<Panel
			title="Invite to Telegram"
			description="For teammates who only use Telegram. They join as members; change their role in the list. Anyone with a web account should use Connect your Telegram instead."
		>
			<div className="space-y-brand-4">
				<Button
					variant="secondary"
					className="w-full"
					onClick={() => invite.mutate()}
					disabled={invite.isPending}
				>
					<Send aria-hidden />
					{invite.isPending
						? "Creating…"
						: invite.data
							? "Create another invite"
							: "Create Telegram invite"}
				</Button>

				{invite.isError ? (
					<p className="type-caption text-destructive">
						{invite.error.message}
					</p>
				) : null}

				{invite.data && value ? (
					<div className="space-y-2 rounded-md border border-dashed p-3">
						<code className="block break-all text-xs">{value}</code>
						<div className="flex items-center justify-between gap-2">
							<span className="type-caption text-muted-foreground">
								Good for {invite.data.expiresInHours} hours.
							</span>
							<Button
								size="xs"
								variant="ghost"
								onClick={async () => {
									await navigator.clipboard.writeText(value);
									setCopied(true);
								}}
							>
								{copied ? <Check aria-hidden /> : <Copy aria-hidden />}
								{copied ? "Copied" : "Copy"}
							</Button>
						</div>
						{invite.data.link ? null : (
							<p className="type-caption text-muted-foreground">
								Set TELEGRAM_BOT_USERNAME to get a one-tap link instead of a
								command.
							</p>
						)}
					</div>
				) : null}
			</div>
		</Panel>
	);
}
