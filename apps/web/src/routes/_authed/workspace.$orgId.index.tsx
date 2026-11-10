import { MODULES, profileCompleteness } from "@et/core";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import {
	ArrowRight,
	Brain,
	CheckCircle2,
	Circle,
	Inbox,
	Lock,
	Package,
	PauseCircle,
	Sparkles,
	Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { CreditMeter } from "#/components/credits-badge";
import { ModuleLink } from "#/components/module-link";
import { Page, PageHeader, Panel } from "#/components/page";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { MODULE_CATALOG } from "#/lib/module-catalog";
import {
	loadWorkspace,
	organizationsQuery,
	type Workspace,
} from "#/lib/queries";
import { fetchBrandProfile } from "#/server/brand-profile";
import { fetchContentQueue } from "#/server/content-queue";
import { fetchMarketingHome } from "#/server/marketing/studio";
import type { ModuleState } from "#/server/modules";

export const Route = createFileRoute("/_authed/workspace/$orgId/")({
	loader: async ({ context, params }) => {
		// Membership only, like every workspace page: anything else is a 404.
		const org = await loadWorkspace(context.queryClient, params.orgId);
		if (!org) throw notFound();
	},
	component: Overview,
});

function Overview() {
	const { orgId } = Route.useParams();
	const { data } = useQuery(organizationsQuery);
	const org = data?.organizations.find((o) => o.id === orgId);
	if (!org) return null;

	if (org.status === "suspended") return <Suspended org={org} />;

	return <ActiveOverview org={org} />;
}

function Suspended({ org }: { org: Workspace }) {
	return (
		<Page width="narrow">
			<PageHeader kicker="Workspace" title={org.brandName ?? org.name} />
			<div className="flex gap-brand-4 rounded-lg border border-destructive/30 bg-destructive/5 p-brand-6">
				<PauseCircle className="size-6 shrink-0 text-destructive" aria-hidden />
				<div className="space-y-1">
					<p className="type-title">This workspace is suspended</p>
					<p className="type-body text-muted-foreground">
						Nothing here opens until it is reactivated. Your content is kept.
					</p>
					{org.suspendedReason ? (
						<p className="type-caption text-muted-foreground">
							Reason: {org.suspendedReason}
						</p>
					) : null}
				</div>
			</div>
		</Page>
	);
}

function ActiveOverview({ org }: { org: Workspace }) {
	const orgId = org.id;
	const content = org.modules.find((m) => m.module === "content");
	const marketing = org.modules.find((m) => m.module === "marketing");

	const brand = useQuery({
		queryKey: ["brand-profile", orgId],
		queryFn: () => fetchBrandProfile({ data: { orgId } }),
	});
	const queue = useQuery({
		queryKey: ["content-overview", orgId],
		queryFn: () => fetchContentQueue({ data: { orgId } }),
		enabled: Boolean(content?.open),
	});
	const studio = useQuery({
		queryKey: ["marketing-home", orgId],
		queryFn: async () => {
			const result = await fetchMarketingHome({ data: { orgId } });
			if (!result.found) throw new Error("Not found.");
			return result;
		},
		enabled: Boolean(marketing?.open),
	});

	const progress = brand.data?.found ? profileCompleteness(brand.data) : null;
	const pastPosts = queue.data?.found ? queue.data.learning.pastPosts : null;
	const waiting = queue.data?.found ? (queue.data.counts.draft ?? 0) : null;

	return (
		<Page>
			<PageHeader
				kicker="Workspace"
				title={org.brandName ?? org.name}
				description={
					org.brandSummary ??
					"No brand summary yet. Start with the Brand Brain so the agents know who you are."
				}
				actions={
					<Badge variant="outline" className="capitalize">
						{org.role}
					</Badge>
				}
			/>

			{waiting ? (
				<Link
					to="/content/$orgId"
					search={{ status: "draft" }}
					params={{ orgId }}
					className="flex items-center gap-brand-4 rounded-lg border border-brand/30 bg-brand-wash p-brand-4 no-underline transition-colors hover:border-brand/60"
				>
					<span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand">
						<Inbox className="size-5" aria-hidden />
					</span>
					<span className="min-w-0 flex-1">
						<span className="block type-title text-foreground">
							{waiting} draft{waiting === 1 ? "" : "s"} waiting for review
						</span>
						<span className="block type-caption text-muted-foreground">
							Approve, edit or reject them in Content Studio.
						</span>
					</span>
					<ArrowRight className="size-5 text-brand" aria-hidden />
				</Link>
			) : null}

			<div className="grid gap-brand-6 lg:grid-cols-3">
				<div className="space-y-brand-6 lg:col-span-2">
					<section className="space-y-brand-4">
						<div className="flex items-center justify-between gap-2">
							<h2 className="type-title">Studios</h2>
							<Link
								to="/workspace/$orgId/modules"
								params={{ orgId }}
								className="type-caption"
							>
								All modules
							</Link>
						</div>
						<div className="grid gap-brand-4 sm:grid-cols-2">
							{org.modules.map((state) => (
								<StudioCard key={state.module} orgId={orgId} state={state}>
									{state.module === "content" && state.open ? (
										<StudioStats
											items={[
												["Waiting", waiting],
												[
													"Approved",
													queue.data?.found
														? (queue.data.counts.approved ?? 0)
														: null,
												],
												[
													"Published",
													queue.data?.found
														? (queue.data.counts.published ?? 0)
														: null,
												],
											]}
										/>
									) : null}
									{state.module === "marketing" && state.open ? (
										<>
											<StudioStats
												items={[
													["Products", studio.data?.products.length ?? null],
													["Credits left", state.credits?.remaining ?? null],
												]}
											/>
											{state.credits ? (
												<CreditMeter credits={state.credits} />
											) : null}
										</>
									) : null}
								</StudioCard>
							))}
						</div>
					</section>
				</div>

				<aside className="space-y-brand-6">
					<Panel title="Get set up" bodyClassName="p-0 sm:p-0">
						<ul className="divide-y">
							<SetupStep
								done={progress ? progress.filled === progress.total : false}
								title="Fill in the Brand Brain"
								detail={
									progress
										? `${progress.filled} of ${progress.total} sections filled`
										: "Loading…"
								}
								link={
									<Link
										to="/workspace/$orgId/brand"
										params={{ orgId }}
										className="absolute inset-0"
										aria-label="Open the Brand Brain"
									/>
								}
							/>
							{content?.open ? (
								<SetupStep
									done={(pastPosts ?? 0) >= 5}
									title="Add past posts"
									detail={
										pastPosts === null
											? "Loading…"
											: `${pastPosts} added · around 30 is ideal`
									}
									link={
										<Link
											to="/workspace/$orgId/brand"
											params={{ orgId }}
											search={{ tab: "posts" }}
											className="absolute inset-0"
											aria-label="Add past posts"
										/>
									}
								/>
							) : null}
							<SetupStep
								done={false}
								optional
								title="Bring in your team"
								detail="Invite reviewers on the web or Telegram"
								link={
									<Link
										to="/workspace/$orgId/team"
										params={{ orgId }}
										className="absolute inset-0"
										aria-label="Open Team"
									/>
								}
							/>
						</ul>
					</Panel>

					<Panel title="Shortcuts" bodyClassName="grid gap-2">
						<Button asChild variant="outline" className="justify-start">
							<Link to="/workspace/$orgId/brand" params={{ orgId }}>
								<Brain aria-hidden /> Edit Brand Brain
							</Link>
						</Button>
						<Button asChild variant="outline" className="justify-start">
							<Link to="/workspace/$orgId/team" params={{ orgId }}>
								<Users aria-hidden /> Manage team
							</Link>
						</Button>
						{marketing?.open ? (
							<Button asChild variant="outline" className="justify-start">
								<Link to="/marketing/$orgId" params={{ orgId }}>
									<Package aria-hidden /> Add a product
								</Link>
							</Button>
						) : null}
					</Panel>
				</aside>
			</div>
		</Page>
	);
}

function StudioCard({
	orgId,
	state,
	children,
}: {
	orgId: string;
	state: ModuleState;
	children?: ReactNode;
}) {
	const spec = MODULES[state.module];
	const catalog = MODULE_CATALOG[state.module];
	const Icon = catalog.icon;

	return (
		<article
			className={`flex flex-col rounded-lg border bg-card p-brand-4 ${state.open ? "" : "border-dashed"}`}
		>
			<div className="flex items-start gap-3">
				<span
					className={`flex size-10 shrink-0 items-center justify-center rounded-md ${state.open ? "bg-brand-wash text-brand" : "bg-muted text-muted-foreground"}`}
				>
					<Icon className="size-5" aria-hidden />
				</span>
				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-2">
						<h3 className="type-title truncate">{spec.label}</h3>
						{state.open ? null : (
							<Lock
								className="size-3.5 shrink-0 text-muted-foreground"
								aria-hidden
							/>
						)}
					</div>
					<p className="type-caption text-muted-foreground">
						{catalog.tagline}
					</p>
				</div>
			</div>

			<div className="mt-brand-4 flex-1 space-y-3">{children}</div>

			<div className="mt-brand-4">
				{state.open ? (
					<Button asChild size="sm" className="w-full">
						<ModuleLink module={state.module} orgId={orgId}>
							Open {spec.label} <ArrowRight aria-hidden />
						</ModuleLink>
					</Button>
				) : (
					<Button asChild size="sm" variant="outline" className="w-full">
						<Link to="/workspace/$orgId/modules" params={{ orgId }}>
							<Sparkles aria-hidden />
							{state.closedReason === "expired"
								? "Expired — renew"
								: "See what it does"}
						</Link>
					</Button>
				)}
			</div>
		</article>
	);
}

function StudioStats({
	items,
}: {
	items: readonly (readonly [string, number | null])[];
}) {
	return (
		<dl className="grid grid-cols-3 gap-2">
			{items.map(([label, value]) => (
				<div key={label} className="rounded-md bg-muted/60 px-2 py-1.5">
					<dt className="text-[11px] text-muted-foreground">{label}</dt>
					<dd className="font-display text-lg font-semibold tabular-nums">
						{value ?? "–"}
					</dd>
				</div>
			))}
		</dl>
	);
}

function SetupStep({
	done,
	optional,
	title,
	detail,
	link,
}: {
	done: boolean;
	optional?: boolean;
	title: string;
	detail: string;
	link: ReactNode;
}) {
	return (
		<li className="relative flex items-start gap-3 px-brand-4 py-3 transition-colors hover:bg-accent/60 sm:px-brand-6">
			{done ? (
				<CheckCircle2
					className="mt-0.5 size-4 shrink-0 text-brand"
					aria-hidden
				/>
			) : (
				<Circle
					className="mt-0.5 size-4 shrink-0 text-muted-foreground"
					aria-hidden
				/>
			)}
			<span className="min-w-0 flex-1">
				<span
					className={`block text-sm font-medium ${done ? "text-muted-foreground line-through" : ""}`}
				>
					{title}
					{optional ? (
						<span className="ml-1 font-normal text-muted-foreground">
							(optional)
						</span>
					) : null}
				</span>
				<span className="block type-caption text-muted-foreground">
					{detail}
				</span>
			</span>
			{link}
		</li>
	);
}
