import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { cn } from "cn";
import {
	ArrowLeft,
	Clapperboard,
	GraduationCap,
	ImageIcon,
	Inbox,
	Plus,
	Type,
} from "lucide-react";
import { z } from "zod";
import { DraftActions } from "#/components/draft-actions";
import { EmptyState, Page } from "#/components/page";
import { channelLabel, PostMedia } from "#/components/post-media";
import { PublishStatus } from "#/components/publish-status";
import {
	ChannelTag,
	isSocialNetwork,
	SocialLogo,
} from "#/components/social-logo";
import { Button } from "#/components/ui/button";
import { type ContentStatus, fetchContentQueue } from "#/server/content-queue";

const STATUSES = ["draft", "approved", "published", "rejected"] as const;

const TABS: { value: ContentStatus | undefined; label: string }[] = [
	{ value: "draft", label: "To review" },
	{ value: "approved", label: "Scheduled" },
	{ value: "published", label: "Posted" },
	{ value: "rejected", label: "Rejected" },
	{ value: undefined, label: "All" },
];

export const Route = createFileRoute("/_authed/content/$orgId")({
	validateSearch: z.object({
		status: z.enum(STATUSES).optional(),
		origin: z.enum(["ad_hoc", "weekly_plan"]).optional(),
		/** The post open on the right (on phones, instead of the list). */
		post: z.string().uuid().optional(),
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
	component: Posts,
});

type QueueData = Extract<
	Awaited<ReturnType<typeof fetchContentQueue>>,
	{ found: true }
>;
type Item = QueueData["items"][number];

/** Addis Ababa is UTC+3 all year; posting days and the 10:00 slot are Addis time. */
const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;
const PUBLISH_HOUR = 10;

function addisNow() {
	const shifted = new Date(Date.now() + ADDIS_OFFSET_MS);
	return {
		today: shifted.toISOString().slice(0, 10),
		hour: shifted.getUTCHours(),
	};
}

function dayName(plannedFor: string, today: string): string {
	if (plannedFor === today) return "Today";
	const date = new Date(`${plannedFor}T00:00:00Z`);
	return date.toLocaleDateString(undefined, {
		weekday: "short",
		day: "numeric",
		month: "short",
		timeZone: "UTC",
	});
}

function postTitle(item: Item): string {
	if (item.angle) return item.angle;
	const firstLine = item.body.split("\n")[0]?.trim() ?? "";
	return firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine;
}

const FORMAT_ICON = { text: Type, image: ImageIcon, video: Clapperboard };
const FORMAT_LABEL = { text: "Text", image: "Photo", video: "Video" };

function Posts() {
	const { orgId } = Route.useParams();
	const search = Route.useSearch();
	const data = Route.useLoaderData();
	const { today } = addisNow();

	const selected =
		data.items.find((item) => item.id === search.post) ?? data.items[0];

	// A post on several channels is one row per channel; the list shows the
	// idea once, with every channel on it.
	const groups = new Map<string, Item[]>();
	for (const item of data.items) {
		const key = item.groupId ?? item.id;
		groups.set(key, [...(groups.get(key) ?? []), item]);
	}
	const groupOf = (item: Item) => groups.get(item.groupId ?? item.id) ?? [item];
	const rows = [...groups.values()].flatMap((members) =>
		members[0] ? [members[0]] : [],
	);

	return (
		<Page width="wide">
			<header className="space-y-brand-4">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<h1 className="type-heading">Posts</h1>
					{data.canEdit ? (
						<Button asChild>
							<Link to="/content/$orgId/new" params={{ orgId }}>
								<Plus aria-hidden /> New post
							</Link>
						</Button>
					) : null}
				</div>
				<nav aria-label="Filter posts" className="flex flex-wrap gap-2">
					{TABS.map((tab) => {
						const active = search.status === tab.value;
						const count = tab.value ? data.counts[tab.value] : undefined;
						return (
							<Link
								key={tab.label}
								to="/content/$orgId"
								params={{ orgId }}
								search={tab.value ? { status: tab.value } : {}}
								aria-current={active ? "page" : undefined}
								className={cn(
									"inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-sm no-underline transition-colors",
									active
										? "border-transparent bg-foreground font-bold text-background"
										: "bg-card font-semibold text-muted-foreground hover:text-foreground",
								)}
							>
								{tab.label}
								{count ? (
									<span
										className={cn(
											"rounded-full px-2 text-xs tabular-nums",
											active && tab.value === "draft"
												? "bg-brand text-on-brand"
												: active
													? "bg-background/20"
													: "bg-muted",
										)}
									>
										{count}
									</span>
								) : null}
							</Link>
						);
					})}
				</nav>
			</header>

			{data.items.length === 0 ? (
				<EmptyState icon={Inbox} title="Nothing here">
					{search.status === "draft"
						? "You're all caught up. New drafts arrive with Monday's plan, or ask the Telegram bot for a /draft."
						: "Ask the Telegram bot for a /draft, or wait for Monday's weekly plan."}
				</EmptyState>
			) : (
				<div className="flex flex-col gap-brand-6 lg:flex-row lg:items-start">
					<section
						aria-label="Posts"
						className={cn(
							"space-y-2.5 lg:block lg:w-80 lg:shrink-0",
							search.post ? "hidden" : "block",
						)}
					>
						{rows.map((item) => (
							<QueueItem
								key={item.id}
								orgId={orgId}
								item={item}
								group={groupOf(item)}
								today={today}
								active={groupOf(item).some((m) => m.id === selected?.id)}
							/>
						))}
						<Learning orgId={orgId} learning={data.learning} />
					</section>

					{selected ? (
						<div
							className={cn(
								"min-w-0 flex-1 lg:block",
								search.post ? "block" : "hidden",
							)}
						>
							<Link
								to="/content/$orgId"
								params={{ orgId }}
								search={{ status: search.status }}
								className="mb-3 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold no-underline lg:hidden"
							>
								<ArrowLeft className="size-4" aria-hidden /> All posts
							</Link>
							<PostDetail
								key={selected.id}
								orgId={orgId}
								item={selected}
								group={groupOf(selected)}
								data={data}
								today={today}
							/>
						</div>
					) : null}
				</div>
			)}
		</Page>
	);
}

function QueueItem({
	orgId,
	item,
	group,
	today,
	active,
}: {
	orgId: string;
	item: Item;
	group: Item[];
	today: string;
	active: boolean;
}) {
	const search = Route.useSearch();
	const Icon = FORMAT_ICON[item.format];
	const isToday = item.plannedFor === today;
	return (
		<Link
			to="/content/$orgId"
			params={{ orgId }}
			search={{ ...search, post: item.id }}
			aria-current={active ? "true" : undefined}
			className={cn(
				"flex gap-3 rounded-xl border-2 bg-card p-3 text-foreground no-underline transition-colors hover:border-brand/40",
				active ? "border-brand" : "border-transparent shadow-xs",
			)}
		>
			<span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-brand-wash text-brand">
				{item.format === "image" &&
				(item.media ?? []).some((m) => m.kind !== "video") ? (
					<img
						src={`/api/media/${item.id}`}
						alt=""
						className="size-full object-cover"
						loading="lazy"
					/>
				) : (
					<Icon className="size-5" aria-hidden />
				)}
			</span>
			<span className="flex min-w-0 flex-col gap-0.5">
				<span
					className={cn(
						"text-xs font-bold",
						isToday && item.status === "draft"
							? "text-needs"
							: "text-muted-foreground",
					)}
				>
					{item.plannedFor ? dayName(item.plannedFor, today) : "Asked for"}
					{item.status !== "draft" ? ` · ${STATUS_WORD[item.status]}` : ""}
				</span>
				<span className="line-clamp-2 text-sm font-bold leading-snug">
					{postTitle(item)}
				</span>
				{group.length > 1 ? (
					<span className="flex items-center gap-1.5 text-xs text-muted-foreground">
						<span className="flex -space-x-1">
							{group.map((member) =>
								isSocialNetwork(member.channel) ? (
									<SocialLogo
										key={member.id}
										network={member.channel}
										size={16}
										className="rounded-full ring-2 ring-card"
									/>
								) : null,
							)}
						</span>
						{group.map((m) => channelLabel(m.channel)).join(", ")} ·{" "}
						{FORMAT_LABEL[item.format]}
					</span>
				) : (
					<ChannelTag
						channel={item.channel}
						label={`${channelLabel(item.channel)} · ${FORMAT_LABEL[item.format]}`}
						className="text-xs text-muted-foreground"
					/>
				)}
			</span>
		</Link>
	);
}

const STATUS_WORD: Record<ContentStatus, string> = {
	draft: "Needs you",
	approved: "Scheduled",
	published: "Posted",
	rejected: "Rejected",
};

const STATUS_CHIP: Record<ContentStatus, string> = {
	draft: "bg-needs-wash text-needs",
	approved: "bg-brand-wash text-brand-deep dark:text-brand-soft",
	published: "bg-posted-wash text-posted",
	rejected: "bg-muted text-muted-foreground",
};

/** What approving, or having approved, this post will do — in one sentence. */
function whatHappens(
	item: Item,
	autoChannels: string[],
	today: string,
	hour: number,
): { line: string; approveLabel: string } {
	const channel = channelLabel(item.channel);
	const auto = autoChannels.includes(item.channel);
	const day = item.plannedFor;

	if (!auto) {
		return {
			line: day
				? `On ${dayName(day, today) === "Today" ? "the day" : dayName(day, today)}, this comes to you on Telegram, ready to post to ${channel} by hand.`
				: `Once approved, it's yours to post to ${channel}. The file and caption are ready to download.`,
			approveLabel: "Approve",
		};
	}
	if (!day || day < today) {
		return {
			line: `This post has no day of its own. Approve it, then press Post now to send it to ${channel}.`,
			approveLabel: "Approve",
		};
	}
	if (day === today && hour >= PUBLISH_HOUR) {
		return {
			line:
				item.status === "draft"
					? `It's past ${PUBLISH_HOUR}:00, so approving posts it to ${channel} straight away. You'll get a message on Telegram when it's live.`
					: `It goes out to ${channel} now. You'll get a message on Telegram when it's live.`,
			approveLabel: "Approve and post",
		};
	}
	return {
		line: `${item.status === "draft" ? "Approve it and it goes" : "It goes"} out to ${channel} by itself ${day === today ? "today" : `on ${dayName(day, today)}`} at ${PUBLISH_HOUR}:00.`,
		approveLabel: "Approve",
	};
}

function PostDetail({
	orgId,
	item,
	group,
	data,
	today,
}: {
	orgId: string;
	item: Item;
	group: Item[];
	data: QueueData;
	today: string;
}) {
	const search = Route.useSearch();
	const { hour } = addisNow();
	const status = item.status as ContentStatus;
	const plan = whatHappens(item, data.autoChannels, today, hour);
	const live = status === "draft" || status === "approved";

	return (
		<article className="overflow-hidden rounded-2xl border bg-card">
			<div className="space-y-2 border-b px-brand-4 py-brand-4 sm:px-brand-6">
				<div className="flex flex-wrap items-center gap-2">
					<span
						className={cn(
							"rounded-full px-2.5 py-0.5 text-xs font-bold",
							STATUS_CHIP[status],
						)}
					>
						{status === "draft" && item.plannedFor === today
							? "Today · needs you"
							: STATUS_WORD[status]}
					</span>
					<ChannelTag
						channel={item.channel}
						label={`${channelLabel(item.channel)} · ${FORMAT_LABEL[item.format]}`}
						className="rounded-full border bg-card px-2.5 py-0.5 text-xs font-bold"
					/>
					{item.plannedFor ? (
						<span className="text-xs font-semibold text-muted-foreground">
							{dayName(item.plannedFor, today)}
						</span>
					) : null}
				</div>
				<h2 className="text-xl font-extrabold tracking-tight">
					{postTitle(item)}
				</h2>
				{group.length > 1 ? (
					<nav
						aria-label="Channels for this post"
						className="flex flex-wrap gap-1.5 pt-1"
					>
						{group.map((member) => (
							<Link
								key={member.id}
								to="/content/$orgId"
								params={{ orgId }}
								search={{ ...search, post: member.id }}
								aria-current={member.id === item.id ? "page" : undefined}
								className={cn(
									"inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-bold no-underline",
									member.id === item.id
										? "border-brand bg-brand-wash text-foreground"
										: "bg-card text-muted-foreground hover:text-foreground",
								)}
							>
								{isSocialNetwork(member.channel) ? (
									<SocialLogo network={member.channel} size={16} />
								) : null}
								{channelLabel(member.channel)}
								<span className="font-semibold opacity-70">
									· {STATUS_WORD[member.status as ContentStatus]}
								</span>
							</Link>
						))}
					</nav>
				) : null}
				{item.reviewedBy ? (
					<p className="type-caption text-muted-foreground">
						{STATUS_WORD[status]} by {item.reviewedBy}
					</p>
				) : null}
			</div>

			<div className="flex flex-col gap-brand-6 p-brand-4 sm:p-brand-6 xl:flex-row">
				<div className="min-w-0 flex-1 space-y-brand-4">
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

					{item.originalBody ? (
						<details className="rounded-lg border border-dashed p-3">
							<summary className="type-caption cursor-pointer text-muted-foreground">
								A person rewrote this — see the original
							</summary>
							<p className="mt-2 type-body whitespace-pre-wrap text-muted-foreground">
								{item.originalBody}
							</p>
						</details>
					) : null}

					{item.feedback ? (
						<p className="rounded-lg bg-muted p-3 type-caption text-muted-foreground">
							<span className="font-semibold text-foreground">
								{status === "rejected" ? "Why rejected" : "Note"}:
							</span>{" "}
							{item.feedback}
						</p>
					) : null}
				</div>

				<aside className="space-y-3 xl:w-72 xl:shrink-0">
					{live ? (
						<p className="rounded-xl bg-muted p-3.5 text-sm leading-relaxed text-foreground/85">
							{plan.line}
							{group.length > 1 && status === "draft"
								? ` Approving or rejecting here does the same for all ${group.length} channels; the caption shown is the ${channelLabel(item.channel)} one.`
								: ""}
						</p>
					) : null}

					{data.canEdit && status !== "published" ? (
						<DraftActions
							orgId={orgId}
							itemId={item.id}
							body={item.body}
							status={item.status}
							approveLabel={plan.approveLabel}
							stacked
						/>
					) : null}

					{data.publishing ? (
						<PublishStatus
							orgId={orgId}
							itemId={item.id}
							channel={item.channel}
							status={item.status}
							canEdit={data.canEdit}
							publications={item.publications}
						/>
					) : null}

					{status === "rejected" && !item.feedback ? (
						<p className="type-caption text-muted-foreground">
							No reason was given, so this one teaches nothing.
						</p>
					) : null}

					{data.canEdit ? null : (
						<p className="type-caption text-muted-foreground">
							You can look but not change posts. Owners and approvers review
							them.
						</p>
					)}
				</aside>
			</div>
		</article>
	);
}

/** What the next draft learns from, kept small and below the list. */
function Learning({
	orgId,
	learning,
}: {
	orgId: string;
	learning: QueueData["learning"];
}) {
	const total =
		learning.pastPosts +
		learning.approved +
		learning.corrections +
		learning.explainedRejections;
	return (
		<details className="rounded-xl border bg-card p-3 text-sm">
			<summary className="flex cursor-pointer items-center gap-2 font-semibold text-muted-foreground">
				<GraduationCap className="size-4" aria-hidden /> What drafts learn from
			</summary>
			<dl className="mt-3 grid grid-cols-2 gap-2">
				{(
					[
						["Past posts", learning.pastPosts],
						["Approved", learning.approved],
						["Your edits", learning.corrections],
						["Rejections", learning.explainedRejections],
					] as const
				).map(([label, value]) => (
					<div key={label} className="rounded-lg bg-muted px-2.5 py-2">
						<dt className="text-xs text-muted-foreground">{label}</dt>
						<dd className="text-lg font-bold tabular-nums">{value}</dd>
					</div>
				))}
			</dl>
			{total === 0 ? (
				<p className="mt-3 type-caption text-muted-foreground">
					Nothing yet, so drafts come out generic.{" "}
					<Link
						to="/workspace/$orgId/brand"
						params={{ orgId }}
						search={{ tab: "posts" }}
					>
						Add past posts
					</Link>{" "}
					or edit a draft instead of approving it as is.
				</p>
			) : null}
			{learning.silentRejections > 0 ? (
				<p className="mt-3 type-caption text-muted-foreground">
					{learning.silentRejections} rejection
					{learning.silentRejections === 1 ? " has" : "s have"} no reason, so{" "}
					{learning.silentRejections === 1 ? "it teaches" : "they teach"}{" "}
					nothing.
				</p>
			) : null}
		</details>
	);
}
