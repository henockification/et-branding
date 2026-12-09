import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { CalendarDays, GraduationCap, Inbox, PenLine } from "lucide-react";
import { z } from "zod";
import { DraftActions } from "#/components/draft-actions";
import { EmptyState, Page, PageHeader, StatCard } from "#/components/page";
import { PlanCalendar } from "#/components/plan-calendar";
import { FormatBadge, PostMedia } from "#/components/post-media";
import { PublishStatus } from "#/components/publish-status";
import { Badge } from "#/components/ui/badge";
import {
	type ContentOrigin,
	type ContentStatus,
	fetchContentQueue,
} from "#/server/content-queue";

const FILTERS = [
	{ value: undefined, label: "All" },
	{ value: "draft" as const, label: "Waiting" },
	{ value: "approved" as const, label: "Approved" },
	{ value: "rejected" as const, label: "Rejected" },
	{ value: "published" as const, label: "Published" },
];

export const Route = createFileRoute("/_authed/content/$orgId")({
	validateSearch: z.object({
		status: z.enum(["draft", "approved", "rejected", "published"]).optional(),
		origin: z.enum(["ad_hoc", "weekly_plan"]).optional(),
	}),
	loaderDeps: ({ search }) => ({
		status: search.status,
		origin: search.origin,
	}),
	loader: async ({ params, deps }) => {
		const result = await fetchContentQueue({
			data: { orgId: params.orgId, status: deps.status, origin: deps.origin },
		});

		// A workspace the caller is not in is indistinguishable from one that
		// does not exist, and both render the app's own not-found page.
		if (!result.found) throw notFound();

		return result;
	},
	component: ContentQueue,
});

function ContentQueue() {
	const { orgId } = Route.useParams();
	const { status, origin } = Route.useSearch();
	const data = Route.useLoaderData();
	const { learning } = data;

	const totalLearning =
		learning.pastPosts +
		learning.approved +
		learning.corrections +
		learning.explainedRejections;

	return (
		<Page>
			<PageHeader
				icon={PenLine}
				kicker="Content Studio"
				title="Review queue"
				description={`Drafts the agents wrote for ${data.orgName}. Approve, edit or reject them here or in Telegram.`}
			/>

			<PlanCalendar orgId={orgId} />

			<section aria-labelledby="learning-heading" className="space-y-3">
				<h2
					id="learning-heading"
					className="flex items-center gap-1.5 type-label text-muted-foreground"
				>
					<GraduationCap className="size-4" aria-hidden /> What the next draft
					learns from
				</h2>
				<dl className="grid grid-cols-2 gap-brand-4 sm:grid-cols-4">
					<StatCard label="Past posts" value={learning.pastPosts} />
					<StatCard label="Approved" value={learning.approved} />
					<StatCard label="Corrections" value={learning.corrections} />
					<StatCard label="Rejections" value={learning.explainedRejections} />
				</dl>

				{totalLearning === 0 ? (
					<p className="type-caption text-muted-foreground">
						Nothing yet, so drafts come out generic.{" "}
						<Link
							to="/workspace/$orgId/brand"
							params={{ orgId }}
							search={{ tab: "posts" }}
						>
							Add past posts
						</Link>
						, forward them to the bot, or edit a draft instead of approving it.
					</p>
				) : null}

				{learning.silentRejections > 0 ? (
					<p className="type-caption text-muted-foreground">
						{learning.silentRejections} rejection
						{learning.silentRejections === 1 ? " has" : "s have"} no reason
						recorded, so{" "}
						{learning.silentRejections === 1 ? "it teaches" : "they teach"}{" "}
						nothing. Giving a reason is what turns a rejection into a lesson.
					</p>
				) : null}
			</section>

			<div className="flex flex-wrap items-center justify-between gap-brand-4 border-b pb-3">
				<nav
					className="-mb-px flex flex-wrap gap-1 rounded-md bg-muted p-1"
					aria-label="Filter by status"
				>
					{FILTERS.map((filter) => {
						const active = status === filter.value;
						const count = filter.value ? data.counts[filter.value] : undefined;

						return (
							<Link
								key={filter.label}
								to="/content/$orgId"
								params={{ orgId }}
								search={{
									...(filter.value ? { status: filter.value } : {}),
									...(origin ? { origin } : {}),
								}}
								aria-current={active ? "page" : undefined}
								className={`inline-flex h-8 items-center gap-1.5 rounded-sm px-3 text-sm font-medium no-underline transition-colors ${
									active
										? "bg-card text-foreground shadow-sm"
										: "text-muted-foreground hover:text-foreground"
								}`}
							>
								{filter.label}
								{count === undefined ? null : (
									<span className="rounded-full bg-background/70 px-1.5 text-[11px] tabular-nums">
										{count}
									</span>
								)}
							</Link>
						);
					})}
				</nav>

				<nav
					className="flex flex-wrap items-center gap-1"
					aria-label="Filter by origin"
				>
					{ORIGIN_FILTERS.map((filter) => {
						const active = origin === filter.value;
						const count = filter.value
							? data.originCounts[filter.value]
							: undefined;

						return (
							<Link
								key={filter.label}
								to="/content/$orgId"
								params={{ orgId }}
								search={{
									...(status ? { status } : {}),
									...(filter.value ? { origin: filter.value } : {}),
								}}
								aria-current={active ? "page" : undefined}
								className={`rounded-full border px-3 py-1 type-caption no-underline transition-colors ${
									active
										? "border-brand/40 bg-brand-wash text-brand-deep dark:text-brand-soft"
										: "border-transparent text-muted-foreground hover:text-foreground"
								}`}
							>
								{filter.label}
								{count === undefined ? "" : ` · ${count}`}
							</Link>
						);
					})}
				</nav>
			</div>

			{data.items.length === 0 ? (
				<EmptyState icon={Inbox} title="Nothing here">
					Ask the Telegram bot for a <code>/draft</code>, or wait for Monday's
					weekly plan.
				</EmptyState>
			) : (
				<ul className="space-y-brand-4">
					{data.items.map((item) => (
						<li
							key={item.id}
							className="overflow-hidden rounded-lg border bg-card"
						>
							<div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-brand-4 py-2.5 sm:px-brand-6">
								<StatusBadge status={item.status as ContentStatus} />
								<OriginBadge origin={item.origin as ContentOrigin} />
								<FormatBadge format={item.format} channel={item.channel} />
								<span className="ml-auto type-caption text-muted-foreground">
									{item.language} ·{" "}
									{new Date(item.createdAt).toLocaleDateString()}
									{item.reviewedBy ? ` · ${item.reviewedBy}` : ""}
								</span>
							</div>

							<div className="space-y-brand-4 p-brand-4 sm:p-brand-6">
								{item.origin === "weekly_plan" ? (
									<p className="flex items-center gap-1.5 type-caption text-muted-foreground">
										<CalendarDays className="size-3.5 text-brand" aria-hidden />
										<span className="font-medium text-brand">
											{item.plannedFor
												? new Date(item.plannedFor).toLocaleDateString(
														undefined,
														{
															weekday: "long",
															day: "numeric",
															month: "short",
														},
													)
												: "Planned"}
										</span>
										{item.angle ? ` — ${item.angle}` : ""}
									</p>
								) : null}

								<PostMedia
									orgId={orgId}
									itemId={item.id}
									format={item.format}
									status={item.status}
									media={item.media}
									visualBrief={item.visualBrief}
									canEdit={data.canEdit}
								/>

								<p className="type-body whitespace-pre-wrap">{item.body}</p>

								{/* The learning pair: what the agent wrote, and what a human made of it. */}
								{item.originalBody ? (
									<details className="rounded-md border border-dashed p-3">
										<summary className="type-caption cursor-pointer text-muted-foreground">
											A human rewrote this — see the original
										</summary>
										<p className="mt-2 type-body whitespace-pre-wrap text-muted-foreground">
											{item.originalBody}
										</p>
									</details>
								) : null}

								{item.feedback ? (
									<p className="rounded-md bg-muted/60 p-3 type-caption text-muted-foreground">
										<span className="font-semibold text-foreground">
											{item.status === "rejected" ? "Why rejected" : "Note"}:
										</span>{" "}
										{item.feedback}
									</p>
								) : null}

								{item.status === "rejected" && !item.feedback ? (
									<p className="type-caption text-muted-foreground">
										No reason recorded — this one teaches nothing.
									</p>
								) : null}
							</div>

							{data.publishing ? (
								<PublishStatusRow
									orgId={orgId}
									item={item}
									canEdit={data.canEdit}
								/>
							) : null}

							{data.canEdit ? (
								<div className="border-t px-brand-4 py-3 sm:px-brand-6">
									<DraftActions
										orgId={orgId}
										itemId={item.id}
										body={item.body}
										status={item.status}
									/>
								</div>
							) : null}
						</li>
					))}
				</ul>
			)}

			{data.canEdit ? null : (
				<p className="type-caption text-muted-foreground">
					You have view-only access. Owners and approvers review drafts.
				</p>
			)}
		</Page>
	);
}

const ORIGIN_FILTERS = [
	{ value: undefined, label: "Any source" },
	{ value: "weekly_plan" as const, label: "Weekly plan" },
	{ value: "ad_hoc" as const, label: "Asked for" },
];

/** Where an item came from — the plan proposed it, or someone asked for it. */
function OriginBadge({ origin }: { origin: ContentOrigin }) {
	if (origin !== "weekly_plan") return null;

	return <Badge variant="secondary">Weekly plan</Badge>;
}

const STATUS_LABELS: Record<ContentStatus, string> = {
	draft: "Waiting",
	approved: "Approved",
	rejected: "Rejected",
	published: "Published",
};

function StatusBadge({ status }: { status: ContentStatus }) {
	const variant = {
		draft: "secondary",
		approved: "default",
		rejected: "muted",
		published: "deep",
	} as const;

	return <Badge variant={variant[status]}>{STATUS_LABELS[status]}</Badge>;
}

function PublishStatusRow({
	orgId,
	item,
	canEdit,
}: {
	orgId: string;
	item: {
		id: string;
		channel: string;
		status: string;
		publications: Parameters<typeof PublishStatus>[0]["publications"];
	};
	canEdit: boolean;
}) {
	const shown =
		item.publications.length > 0 ||
		(canEdit &&
			(item.channel === "facebook" || item.channel === "instagram") &&
			(item.status === "draft" || item.status === "approved"));
	if (!shown) return null;
	return (
		<div className="border-t px-brand-4 py-3 sm:px-brand-6">
			<PublishStatus
				orgId={orgId}
				itemId={item.id}
				channel={item.channel}
				status={item.status}
				canEdit={canEdit}
				publications={item.publications}
			/>
		</div>
	);
}
