import { MODULES } from "@et/core";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { ArrowRight, Building2, Lock, PauseCircle, Shield } from "lucide-react";
import { EmptyState, Page, PageHeader } from "#/components/page";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { MODULE_CATALOG } from "#/lib/module-catalog";
import { organizationsQuery, type Workspace } from "#/lib/queries";

export const Route = createFileRoute("/_authed/dashboard")({
	loader: async ({ context }) => {
		const data = await context.queryClient.ensureQueryData(organizationsQuery);
		const [only] = data.organizations;
		// Most people belong to one workspace: take them straight into it.
		if (!data.isAdmin && data.organizations.length === 1 && only) {
			if (only.status === "active") {
				throw redirect({
					to: "/workspace/$orgId",
					params: { orgId: only.id },
				});
			}
		}
	},
	component: Dashboard,
});

function Dashboard() {
	const { user } = Route.useRouteContext();
	const { data } = useQuery(organizationsQuery);
	const isAdmin = data?.isAdmin ?? false;
	const workspaces = data?.organizations ?? [];

	return (
		<Page>
			<PageHeader
				kicker="Workspaces"
				title={user.name ? `Hello, ${user.name}` : "Your workspaces"}
				description="Each workspace is one brand. The agent team works inside it, and everything it makes belongs to it."
				actions={
					isAdmin ? (
						<Button asChild variant="outline">
							<Link to="/admin">
								<Shield aria-hidden /> Admin console
							</Link>
						</Button>
					) : null
				}
			/>

			{workspaces.length === 0 ? (
				<EmptyState
					icon={Building2}
					title="You are not in a workspace yet"
					action={
						isAdmin ? (
							<Button asChild>
								<Link to="/admin">Create a workspace</Link>
							</Button>
						) : null
					}
				>
					{isAdmin
						? "Create one of your own from the admin console."
						: "Open the invite link you were sent, or ask whoever runs your brand here to invite you."}
				</EmptyState>
			) : (
				<ul className="grid gap-brand-4 sm:grid-cols-2">
					{workspaces.map((org) => (
						<WorkspaceCard key={org.id} org={org} />
					))}
				</ul>
			)}
		</Page>
	);
}

function WorkspaceCard({ org }: { org: Workspace }) {
	const name = org.brandName ?? org.name;
	const suspended = org.status === "suspended";

	return (
		<li className="relative flex flex-col rounded-lg border bg-card p-brand-6 transition-colors hover:border-brand/40">
			<div className="flex items-start gap-3">
				<span
					className="flex size-10 shrink-0 items-center justify-center rounded-md bg-brand text-sm font-bold text-on-brand"
					aria-hidden
				>
					{name.slice(0, 2).toUpperCase()}
				</span>
				<div className="min-w-0 flex-1">
					<h2 className="type-title truncate">
						<Link
							to="/workspace/$orgId"
							params={{ orgId: org.id }}
							className="text-foreground no-underline after:absolute after:inset-0"
						>
							{name}
						</Link>
					</h2>
					<div className="mt-0.5 flex flex-wrap gap-1.5">
						<Badge variant="outline">{org.role}</Badge>
						{suspended ? (
							<Badge variant="destructive">
								<PauseCircle aria-hidden /> Suspended
							</Badge>
						) : null}
					</div>
				</div>
				<ArrowRight
					className="size-4 shrink-0 text-muted-foreground"
					aria-hidden
				/>
			</div>

			{suspended ? (
				<div className="mt-brand-4 space-y-1">
					<p className="type-caption text-destructive">
						Nothing here opens until it is reactivated. Your content is kept.
					</p>
					{org.suspendedReason ? (
						<p className="type-caption text-muted-foreground">
							{org.suspendedReason}
						</p>
					) : null}
				</div>
			) : (
				<>
					<p className="mt-brand-4 line-clamp-2 type-caption text-muted-foreground">
						{org.brandSummary ?? "No brand summary yet — the Brain is empty."}
					</p>
					<ul className="mt-brand-4 flex flex-wrap gap-1.5">
						{org.modules.map((state) => {
							const Icon = MODULE_CATALOG[state.module].icon;
							return (
								<li
									key={state.module}
									className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${state.open ? "border-brand/30 bg-brand-wash text-brand-deep dark:text-brand-soft" : "border-dashed text-muted-foreground"}`}
								>
									{state.open ? (
										<Icon className="size-3.5" aria-hidden />
									) : (
										<Lock className="size-3" aria-hidden />
									)}
									{MODULES[state.module].label}
									{state.open && state.credits ? (
										<span className="tabular-nums opacity-70">
											· {state.credits.remaining} cr
										</span>
									) : null}
								</li>
							);
						})}
					</ul>
				</>
			)}
		</li>
	);
}
