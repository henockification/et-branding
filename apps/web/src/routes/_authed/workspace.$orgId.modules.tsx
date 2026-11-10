import { MODULES } from "@et/core";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { ArrowRight, LayoutGrid, Mail } from "lucide-react";
import { CreditMeter } from "#/components/credits-badge";
import { ModuleLink } from "#/components/module-link";
import { Page, PageHeader } from "#/components/page";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { MODULE_CATALOG } from "#/lib/module-catalog";
import { loadWorkspace, organizationsQuery } from "#/lib/queries";
import type { ModuleState } from "#/server/modules";

/**
 * The shop window: every module, what it does, and whether this workspace
 * has it. Payment is arranged with us, so a closed module says how to ask.
 */
export const Route = createFileRoute("/_authed/workspace/$orgId/modules")({
	loader: async ({ context, params }) => {
		// Membership only, like every workspace page: anything else is a 404.
		const org = await loadWorkspace(context.queryClient, params.orgId);
		if (!org) throw notFound();
	},
	component: Modules,
});

function Modules() {
	const { orgId } = Route.useParams();
	const { data } = useQuery(organizationsQuery);
	const org = data?.organizations.find((o) => o.id === orgId);
	if (!org) return null;

	return (
		<Page>
			<PageHeader
				icon={LayoutGrid}
				kicker="Modules"
				title="Studios for this workspace"
				description="Each module adds a studio to the workspace. Ask your account manager to switch one on or renew it."
			/>

			<div className="space-y-brand-4">
				{org.modules.map((state) => (
					<ModuleRow
						key={state.module}
						orgId={orgId}
						state={state}
						suspended={org.status === "suspended"}
					/>
				))}
			</div>
		</Page>
	);
}

function StatusBadge({ state }: { state: ModuleState }) {
	if (state.open) return <Badge variant="success">Active</Badge>;
	if (state.closedReason === "expired")
		return <Badge variant="destructive">Expired</Badge>;
	if (state.closedReason === "disabled")
		return <Badge variant="outline">Paused</Badge>;
	return <Badge variant="outline">Not on your plan</Badge>;
}

function ModuleRow({
	orgId,
	state,
	suspended,
}: {
	orgId: string;
	state: ModuleState;
	suspended: boolean;
}) {
	const spec = MODULES[state.module];
	const catalog = MODULE_CATALOG[state.module];
	const Icon = catalog.icon;

	return (
		<article className="grid gap-brand-6 rounded-lg border bg-card p-brand-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
			<div className="flex flex-col gap-brand-4">
				<div className="flex items-start gap-3">
					<span
						className={`flex size-11 shrink-0 items-center justify-center rounded-md ${state.open ? "bg-brand text-on-brand" : "bg-muted text-muted-foreground"}`}
					>
						<Icon className="size-5" aria-hidden />
					</span>
					<div className="min-w-0 space-y-1">
						<div className="flex flex-wrap items-center gap-2">
							<h2 className="type-title">{spec.label}</h2>
							<StatusBadge state={state} />
						</div>
						<p className="type-caption text-muted-foreground">
							{spec.description}
						</p>
					</div>
				</div>

				{state.open && state.credits ? (
					<CreditMeter credits={state.credits} />
				) : null}
				{state.open && state.paidUntil ? (
					<p className="type-caption text-muted-foreground">
						Renews by {new Date(state.paidUntil).toLocaleDateString()}
					</p>
				) : null}

				<div className="mt-auto">
					{state.open && !suspended ? (
						<Button asChild size="sm">
							<ModuleLink module={state.module} orgId={orgId}>
								Open {spec.label} <ArrowRight aria-hidden />
							</ModuleLink>
						</Button>
					) : state.open ? null : (
						<p className="flex items-center gap-2 type-caption text-muted-foreground">
							<Mail className="size-4" aria-hidden />
							{state.closedReason === "expired"
								? "Expired — ask us to renew it."
								: "Ask your account manager to add it."}
						</p>
					)}
				</div>
			</div>

			<ul className="grid gap-brand-4 sm:grid-cols-2">
				{catalog.features.map((feature) => (
					<li key={feature.title} className="flex gap-3">
						<span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-wash text-brand">
							<feature.icon className="size-4" aria-hidden />
						</span>
						<span className="min-w-0">
							<span className="block text-sm font-semibold">
								{feature.title}
							</span>
							<span className="block type-caption text-muted-foreground">
								{feature.body}
							</span>
						</span>
					</li>
				))}
			</ul>
		</article>
	);
}
