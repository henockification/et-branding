import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, notFound } from "@tanstack/react-router";
import {
	AlertTriangle,
	Check,
	Clock,
	Facebook,
	Instagram,
	Linkedin,
	Share2,
	Unplug,
} from "lucide-react";
import { z } from "zod";
import { Page, PageHeader, Panel } from "#/components/page";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { loadWorkspace } from "#/lib/queries";
import {
	chooseMetaPage,
	disconnectMeta,
	fetchChannels,
} from "#/server/social/channels";

const OUTCOMES = [
	"connected",
	"choose",
	"no_pages",
	"denied",
	"failed",
	"unavailable",
] as const;

export const Route = createFileRoute("/_authed/workspace/$orgId/channels")({
	validateSearch: z.object({ meta: z.enum(OUTCOMES).optional() }),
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
		text: "That Facebook account doesn't manage any Pages, or none were shared with Negarit. Connect again and tick the Page.",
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

function Channels() {
	const { orgId } = Route.useParams();
	const { meta } = Route.useSearch();
	const queryClient = useQueryClient();
	const channels = useQuery({
		queryKey: ["channels", orgId],
		queryFn: () => fetchChannels({ data: { orgId } }),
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

	const view = channels.data;
	const notice = meta ? NOTICES[meta] : null;
	const page = view?.page ?? null;
	const startUrl = `/api/integrations/meta/start?orgId=${orgId}`;

	return (
		<Page>
			<PageHeader
				icon={Share2}
				kicker="Channels"
				title="Where posts go out"
				description="Connect your social accounts and approved posts are published for you on their planned day at 10:00. Nothing goes out without an approval. Anything that can't be posted automatically still comes to Telegram to post by hand."
			/>

			{notice ? (
				<p
					className={
						notice.ok
							? "type-body rounded-md border border-primary/40 p-3 text-primary"
							: "type-body rounded-md border border-destructive/40 p-3 text-destructive"
					}
				>
					{notice.text}
				</p>
			) : null}

			{view && !view.pilot ? (
				<p className="type-body rounded-md border border-dashed p-3 text-muted-foreground">
					Automatic posting is being piloted and isn't switched on for this
					workspace yet. You can connect now; posts keep coming to Telegram
					until it is.
				</p>
			) : null}

			<div className="grid gap-brand-6 lg:grid-cols-2">
				<Panel
					title="Facebook & Instagram"
					description="One Facebook sign-in connects a Page and the Instagram professional account linked to it."
					actions={
						page ? (
							page.status === "connected" ? (
								<Badge variant="success">
									<Check aria-hidden /> Connected
								</Badge>
							) : (
								<Badge variant="destructive">
									<AlertTriangle aria-hidden /> Reconnect needed
								</Badge>
							)
						) : null
					}
				>
					<div className="space-y-brand-4">
						{page ? (
							<ul className="space-y-2">
								<li className="flex items-center gap-2">
									<Facebook
										className="size-4 text-muted-foreground"
										aria-hidden
									/>
									<span className="type-body">{page.name}</span>
								</li>
								<li className="flex items-center gap-2">
									<Instagram
										className="size-4 text-muted-foreground"
										aria-hidden
									/>
									<span className="type-body">
										{page.hasInstagram ? (
											`@${page.instagram ?? "linked account"}`
										) : (
											<span className="text-muted-foreground">
												No Instagram account is linked to this Page. Link one in
												the Page's settings, then connect again.
											</span>
										)}
									</span>
								</li>
							</ul>
						) : (
							<p className="type-body text-muted-foreground">
								Not connected. Facebook and Instagram posts come to Telegram to
								post by hand.
							</p>
						)}

						{view?.canManage && !page && view.choices.length > 0 ? (
							<fieldset className="space-y-2">
								<legend className="type-label mb-2">
									Signed in as {view.signedInAs}. Which Page?
								</legend>
								{view.choices.map((choice) => (
									<Button
										key={choice.id}
										variant="outline"
										className="w-full justify-between"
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

						{view?.canManage ? (
							<div className="flex flex-wrap gap-2">
								<Button asChild variant={page ? "outline" : "default"}>
									<a href={startUrl}>
										<Facebook aria-hidden />
										{page
											? "Reconnect or change Page"
											: "Connect with Facebook"}
									</a>
								</Button>
								{page || view.signedInAs ? (
									<Button
										variant="ghost"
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
										<Unplug aria-hidden /> Disconnect
									</Button>
								) : null}
							</div>
						) : (
							<p className="type-caption text-muted-foreground">
								Only a workspace owner can connect or change channels.
							</p>
						)}

						{choose.isError || disconnect.isError ? (
							<p className="type-caption text-destructive">
								{(choose.error ?? disconnect.error)?.message}
							</p>
						) : null}
					</div>
				</Panel>

				<Panel
					title="Coming next"
					description="These need approval from the platform before an app may post for you."
				>
					<ul className="space-y-3">
						<li className="flex items-start gap-2">
							<Linkedin
								className="mt-0.5 size-4 text-muted-foreground"
								aria-hidden
							/>
							<div>
								<p className="type-body">LinkedIn company pages</p>
								<p className="type-caption text-muted-foreground">
									Waiting on LinkedIn's review. Until then, LinkedIn posts come
									to Telegram.
								</p>
							</div>
						</li>
						<li className="flex items-start gap-2">
							<Clock
								className="mt-0.5 size-4 text-muted-foreground"
								aria-hidden
							/>
							<div>
								<p className="type-body">TikTok</p>
								<p className="type-caption text-muted-foreground">
									Waiting on TikTok's audit. Until then, TikTok videos come to
									Telegram.
								</p>
							</div>
						</li>
					</ul>
				</Panel>
			</div>
		</Page>
	);
}
