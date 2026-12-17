import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { cn } from "cn";
import { Unplug } from "lucide-react";
import type { ReactNode } from "react";
import { z } from "zod";
import { Page } from "#/components/page";
import { SettingsHeader } from "#/components/settings-tabs";
import { SocialLogo, type SocialNetwork } from "#/components/social-logo";
import { Button } from "#/components/ui/button";
import { loadWorkspace } from "#/lib/queries";
import {
	chooseMetaPage,
	disconnectMeta,
	fetchChannels,
} from "#/server/social/channels";
import {
	chooseLinkedInPage,
	disconnectLinkedIn,
} from "#/server/social/linkedin-channels";
import { fetchPeople } from "#/server/web-invites";

const OUTCOMES = [
	"connected",
	"choose",
	"no_pages",
	"denied",
	"failed",
	"unavailable",
] as const;

export const Route = createFileRoute("/_authed/workspace/$orgId/channels")({
	validateSearch: z.object({
		meta: z.enum(OUTCOMES).optional(),
		linkedin: z.enum(OUTCOMES).optional(),
	}),
	loader: async ({ context, params }) => {
		const org = await loadWorkspace(context.queryClient, params.orgId);
		if (!org || org.status === "suspended") throw notFound();
	},
	component: Channels,
});

const NOTICES: Record<
	(typeof OUTCOMES)[number],
	{ text: string; ok: boolean }
> = {
	connected: {
		text: "Connected. Approved posts will go out by themselves.",
		ok: true,
	},
	choose: { text: "Signed in. Pick the Page posts should go to.", ok: true },
	no_pages: {
		text: "That Facebook account doesn't manage any Pages, or none were shared with Post Brain. Connect again and tick the Page.",
		ok: false,
	},
	denied: { text: "Facebook sign-in was cancelled.", ok: false },
	failed: {
		text: "Facebook didn't accept the sign-in. Try again in a minute.",
		ok: false,
	},
	unavailable: {
		text: "Connecting Facebook isn't set up on this server yet.",
		ok: false,
	},
};

const LINKEDIN_NOTICES: Record<
	(typeof OUTCOMES)[number],
	{ text: string; ok: boolean }
> = {
	connected: {
		text: "LinkedIn connected. Approved LinkedIn posts will go out by themselves.",
		ok: true,
	},
	choose: {
		text: "Signed in to LinkedIn. Pick the company Page posts should go out as.",
		ok: true,
	},
	no_pages: {
		text: "That LinkedIn account isn't an admin of any company Page.",
		ok: false,
	},
	denied: { text: "LinkedIn sign-in was cancelled.", ok: false },
	failed: {
		text: "LinkedIn didn't accept the sign-in. Try again in a minute.",
		ok: false,
	},
	unavailable: {
		text: "Connecting LinkedIn isn't set up on this server yet.",
		ok: false,
	},
};

function dateLabel(iso: string): string {
	return new Date(iso).toLocaleDateString(undefined, {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
}

function Channels() {
	const { orgId } = Route.useParams();
	const { meta, linkedin: linkedInOutcome } = Route.useSearch();
	const queryClient = useQueryClient();
	const channels = useQuery({
		queryKey: ["channels", orgId],
		queryFn: () => fetchChannels({ data: { orgId } }),
	});
	const people = useQuery({
		queryKey: ["people", orgId],
		queryFn: () => fetchPeople({ data: { orgId } }),
	});
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: ["channels", orgId] });

	const choose = useMutation({
		mutationFn: (pageId: string) => chooseMetaPage({ data: { orgId, pageId } }),
		onSuccess: refresh,
	});
	const disconnect = useMutation({
		mutationFn: () => disconnectMeta({ data: { orgId } }),
		onSuccess: refresh,
	});
	const chooseLinkedIn = useMutation({
		mutationFn: (organizationId: string) =>
			chooseLinkedInPage({ data: { orgId, organizationId } }),
		onSuccess: refresh,
	});
	const disconnectLinked = useMutation({
		mutationFn: () => disconnectLinkedIn({ data: { orgId } }),
		onSuccess: refresh,
	});

	const view = channels.data;
	const notice = meta
		? NOTICES[meta]
		: linkedInOutcome
			? LINKEDIN_NOTICES[linkedInOutcome]
			: null;
	const linkedin = view?.linkedin;
	const linkedInTarget = linkedin?.target ?? null;
	const linkedInLapsed =
		linkedInTarget !== null && linkedInTarget.status !== "connected";
	const linkedInStart = (as: "member" | "org") =>
		`/api/integrations/linkedin/start?orgId=${orgId}&as=${as}`;
	const page = view?.page ?? null;
	const canManage = view?.canManage ?? false;
	const startUrl = `/api/integrations/meta/start?orgId=${orgId}`;
	const me = people.data?.found
		? people.data.members.find((m) => m.id === people.data.myMemberId)
		: undefined;
	const lapsed = page !== null && page.status !== "connected";

	return (
		<Page>
			<SettingsHeader orgId={orgId} active="channels">
				Approved posts go out by themselves at 10:00 on their day. Nothing goes
				out without an approval, and anything that can't be posted automatically
				comes to you on Telegram to post by hand.
			</SettingsHeader>

			{notice ? (
				<p
					className={cn(
						"type-body rounded-xl border p-3.5",
						notice.ok
							? "border-posted/30 bg-posted-wash text-posted"
							: "border-destructive/30 bg-destructive/5 text-destructive",
					)}
				>
					{notice.text}
				</p>
			) : null}

			{view && !view.pilot ? (
				<p className="type-body rounded-xl border border-dashed p-3.5 text-muted-foreground">
					Automatic posting is being piloted and isn't switched on for this
					workspace yet. You can connect now; posts keep coming to Telegram
					until it is.
				</p>
			) : null}

			{view?.pilot && page && !lapsed && !page.commentsReady ? (
				<p className="type-body rounded-xl border border-dashed p-3.5 text-muted-foreground">
					To answer comments on your posts,{" "}
					{canManage ? "reconnect" : "an admin needs to reconnect"} Facebook and
					allow the new comment permissions.
				</p>
			) : null}

			<ul className="space-y-3">
				<ChannelRow
					network="facebook"
					name={page ? `Facebook Page · ${page.name}` : "Facebook Page"}
					detail={
						page
							? "Posts, photos and videos go out automatically."
							: "Not connected. Facebook posts come to Telegram to post by hand."
					}
					state={!page ? "off" : lapsed ? "lapsed" : "on"}
					action={
						canManage ? (
							<Button asChild variant={page && !lapsed ? "outline" : "default"}>
								<a href={startUrl}>
									{!page ? "Connect" : lapsed ? "Reconnect" : "Change"}
								</a>
							</Button>
						) : null
					}
				/>
				<ChannelRow
					network="instagram"
					name={
						page?.instagram ? `Instagram · @${page.instagram}` : "Instagram"
					}
					detail={
						page?.hasInstagram
							? "Linked to the Facebook Page. Photos and Reels go out automatically."
							: page
								? "No Instagram account is linked to this Page. Link one in the Page's settings, then reconnect."
								: "Connects together with the Facebook Page it's linked to."
					}
					state={!page?.hasInstagram ? "off" : lapsed ? "lapsed" : "on"}
				/>
				<ChannelRow
					network="telegram"
					name="Your Telegram"
					detail="Drafts, approvals and \u201cit's live\u201d messages arrive here."
					state={me?.onTelegram ? "on" : "off"}
					action={
						<Button asChild variant="outline">
							<Link to="/workspace/$orgId/team" params={{ orgId }}>
								{me?.onTelegram ? "Manage" : "Connect"}
							</Link>
						</Button>
					}
				/>
				<ChannelRow
					network="linkedin"
					name={
						linkedInTarget ? `LinkedIn · ${linkedInTarget.name}` : "LinkedIn"
					}
					detail={
						linkedInTarget
							? `${linkedInTarget.authorType === "person" ? "Posts as this person’s profile" : "Posts as this company Page"}. Photos and videos go out automatically.${
									linkedInTarget.expiresAt && !linkedInLapsed
										? ` LinkedIn asks to reconnect by ${dateLabel(linkedInTarget.expiresAt)}.`
										: ""
								}`
							: linkedin?.memberAvailable || linkedin?.pagesAvailable
								? `Not connected. Post as ${linkedin.memberAvailable ? "a personal profile" : ""}${linkedin.memberAvailable && linkedin.pagesAvailable ? " or " : ""}${linkedin.pagesAvailable ? "a company Page" : ""}. Until then LinkedIn posts come to Telegram.`
								: "Being set up. LinkedIn posts come to Telegram meanwhile."
					}
					state={
						linkedInTarget
							? linkedInLapsed
								? "lapsed"
								: "on"
							: linkedin?.memberAvailable || linkedin?.pagesAvailable
								? "off"
								: "soon"
					}
					action={
						canManage &&
						(linkedin?.memberAvailable || linkedin?.pagesAvailable) ? (
							<div className="flex flex-wrap gap-2">
								{linkedin.memberAvailable ? (
									<Button
										asChild
										variant={
											linkedInTarget && !linkedInLapsed ? "outline" : "default"
										}
									>
										<a href={linkedInStart("member")}>
											{linkedInTarget?.authorType === "person"
												? linkedInLapsed
													? "Reconnect"
													: "Change"
												: "Connect profile"}
										</a>
									</Button>
								) : null}
								{linkedin.pagesAvailable ? (
									<Button asChild variant="outline">
										<a href={linkedInStart("org")}>
											{linkedInTarget?.authorType === "organization"
												? linkedInLapsed
													? "Reconnect Page"
													: "Change Page"
												: "Connect company Page"}
										</a>
									</Button>
								) : null}
							</div>
						) : null
					}
				/>
				<ChannelRow
					network="tiktok"
					name="TikTok"
					detail="Waiting on TikTok's review. Videos come to Telegram meanwhile."
					state="soon"
				/>
			</ul>

			{canManage && !page && view && view.choices.length > 0 ? (
				<fieldset className="space-y-2 rounded-2xl border bg-card p-brand-4 sm:p-brand-6">
					<legend className="px-1 type-title">
						Signed in as {view.signedInAs}. Which Page should posts go to?
					</legend>
					{view.choices.map((choice) => (
						<Button
							key={choice.id}
							variant="outline"
							className="h-auto w-full justify-between py-3"
							disabled={choose.isPending}
							onClick={() => choose.mutate(choice.id)}
						>
							<span>{choice.name}</span>
							<span className="type-caption text-muted-foreground">
								{choice.instagram
									? `+ Instagram${choice.instagram.username ? ` @${choice.instagram.username}` : ""}`
									: "Facebook only"}
							</span>
						</Button>
					))}
				</fieldset>
			) : null}

			{canManage && linkedin && linkedin.choices.length > 0 ? (
				<fieldset className="space-y-2 rounded-2xl border bg-card p-brand-4 sm:p-brand-6">
					<legend className="px-1 type-title">
						Which LinkedIn Page should posts go out as?
					</legend>
					{linkedin.choices.map((choice) => (
						<Button
							key={choice.id}
							variant={
								linkedInTarget?.name === choice.name ? "default" : "outline"
							}
							className="h-auto w-full justify-start py-3"
							disabled={chooseLinkedIn.isPending}
							onClick={() => chooseLinkedIn.mutate(choice.id)}
						>
							{choice.name}
						</Button>
					))}
				</fieldset>
			) : null}

			{canManage && (page || view?.signedInAs) ? (
				<Button
					variant="ghost"
					className="text-destructive hover:text-destructive"
					disabled={disconnect.isPending}
					onClick={() => {
						if (
							window.confirm(
								"Disconnect Facebook and Instagram? Posts will come to Telegram to post by hand.",
							)
						) {
							disconnect.mutate();
						}
					}}
				>
					<Unplug aria-hidden /> Disconnect Facebook and Instagram
				</Button>
			) : null}

			{canManage && linkedInTarget ? (
				<Button
					variant="ghost"
					className="text-destructive hover:text-destructive"
					disabled={disconnectLinked.isPending}
					onClick={() => {
						if (
							window.confirm(
								"Disconnect LinkedIn? LinkedIn posts will come to Telegram to post by hand.",
							)
						) {
							disconnectLinked.mutate();
						}
					}}
				>
					<Unplug aria-hidden /> Disconnect LinkedIn
				</Button>
			) : null}

			{view && !canManage ? (
				<p className="type-caption text-muted-foreground">
					Only a workspace owner can connect or change channels.
				</p>
			) : null}

			{(choose.error ??
			disconnect.error ??
			chooseLinkedIn.error ??
			disconnectLinked.error) ? (
				<p className="type-caption text-destructive">
					{
						(
							choose.error ??
							disconnect.error ??
							chooseLinkedIn.error ??
							disconnectLinked.error
						)?.message
					}
				</p>
			) : null}
		</Page>
	);
}

const STATE = {
	on: { label: "Connected", className: "bg-posted-wash text-posted" },
	lapsed: {
		label: "Reconnect needed",
		className: "bg-destructive/10 text-destructive",
	},
	off: { label: "Not connected", className: "bg-muted text-muted-foreground" },
	soon: { label: "Coming soon", className: "bg-muted text-muted-foreground" },
};

function ChannelRow({
	network,
	name,
	detail,
	state,
	action,
}: {
	network: SocialNetwork;
	name: string;
	detail: string;
	state: keyof typeof STATE;
	action?: ReactNode;
}) {
	return (
		<li className="flex flex-wrap items-center gap-4 rounded-2xl border bg-card px-brand-4 py-4 sm:px-brand-6">
			<SocialLogo network={network} size={40} className="shrink-0" />
			<div className="min-w-0 flex-[1_1_14rem] space-y-0.5">
				<p className="font-bold">{name}</p>
				<p className="type-caption text-muted-foreground">{detail}</p>
			</div>
			<span
				className={cn(
					"rounded-full px-2.5 py-1 text-xs font-bold",
					STATE[state].className,
				)}
			>
				{STATE[state].label}
			</span>
			{action}
		</li>
	);
}
