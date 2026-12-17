import { profileCompleteness } from "@et/core";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { cn } from "cn";
import {
	ArrowRight,
	CheckCircle2,
	Circle,
	Clapperboard,
	ImageIcon,
	Lock,
	PauseCircle,
	Plus,
	Type,
} from "lucide-react";
import type { ReactNode } from "react";
import { Page } from "#/components/page";
import { channelLabel } from "#/components/post-media";
import {
	ChannelTag,
	SocialLogo,
	type SocialNetwork,
} from "#/components/social-logo";
import { Button } from "#/components/ui/button";
import {
	loadWorkspace,
	organizationsQuery,
	type Workspace,
} from "#/lib/queries";
import { fetchBrandProfile } from "#/server/brand-profile";
import { fetchContentQueue } from "#/server/content-queue";
import { fetchPlanCalendar } from "#/server/post-media";
import { fetchChannels } from "#/server/social/channels";
import { fetchPeople } from "#/server/web-invites";

export const Route = createFileRoute("/_authed/workspace/$orgId/")({
	loader: async ({ context, params }) => {
		// Membership only, like every workspace page: anything else is a 404.
		const org = await loadWorkspace(context.queryClient, params.orgId);
		if (!org) throw notFound();
	},
	component: Home,
});

/** Addis Ababa is UTC+3 all year; the plan's days are Addis days. */
const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;

function addisNow() {
	const shifted = new Date(Date.now() + ADDIS_OFFSET_MS);
	return {
		today: shifted.toISOString().slice(0, 10),
		hour: shifted.getUTCHours(),
		label: shifted.toLocaleDateString(undefined, {
			weekday: "long",
			day: "numeric",
			month: "long",
			timeZone: "UTC",
		}),
	};
}

function Home() {
	const { orgId } = Route.useParams();
	const { data } = useQuery(organizationsQuery);
	const org = data?.organizations.find((o) => o.id === orgId);
	if (!org) return null;

	if (org.status === "suspended") return <Suspended org={org} />;

	return <ActiveHome org={org} />;
}

function Suspended({ org }: { org: Workspace }) {
	return (
		<Page width="narrow">
			<h1 className="type-heading">{org.brandName ?? org.name}</h1>
			<div className="flex gap-brand-4 rounded-xl border border-destructive/30 bg-destructive/5 p-brand-6">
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

type CalendarPost = Awaited<
	ReturnType<typeof fetchPlanCalendar>
>["days"][number]["posts"][number];

/** One status per post, in the words and colours used everywhere. */
function postState(post: CalendarPost): {
	label: string;
	tone: "needs" | "scheduled" | "posted" | "muted";
} {
	if (post.status === "published") return { label: "Posted", tone: "posted" };
	if (post.status === "rejected") return { label: "Rejected", tone: "muted" };
	if (post.status === "draft") return { label: "Needs you", tone: "needs" };
	if (post.needsMedia) {
		return {
			label: post.format === "video" ? "Needs video" : "Needs photo",
			tone: "needs",
		};
	}
	return { label: "Scheduled", tone: "scheduled" };
}

const TONE = {
	needs: "bg-needs-wash text-needs",
	scheduled: "bg-brand-wash text-brand-deep dark:text-brand-soft",
	posted: "bg-posted-wash text-posted",
	muted: "bg-muted text-muted-foreground",
};

const FORMAT_ICON = { text: Type, image: ImageIcon, video: Clapperboard };

function ActiveHome({ org }: { org: Workspace }) {
	const orgId = org.id;
	const { user } = Route.useRouteContext() as {
		user?: { name?: string | null };
	};
	const content = org.modules.find((m) => m.module === "content");
	const now = addisNow();

	const calendar = useQuery({
		queryKey: ["plan-calendar", orgId],
		queryFn: () => fetchPlanCalendar({ data: { orgId } }),
		enabled: Boolean(content?.open),
	});
	const days = calendar.data?.days ?? [];
	const week = days.slice(0, 7);

	const firstName = user?.name?.trim().split(/\s+/)[0];
	const greeting =
		now.hour < 12
			? "Good morning"
			: now.hour < 17
				? "Good afternoon"
				: "Good evening";

	// What needs a person, soonest first: drafts, then missing media.
	const todo = days
		.filter((day) => day.date >= now.today)
		.flatMap((day) => day.posts.map((post) => ({ day: day.date, post })))
		.filter(
			({ post }) =>
				post.status === "draft" ||
				(post.status === "approved" && post.needsMedia),
		)
		.slice(0, 5);

	return (
		<Page width="wide">
			<header className="flex flex-wrap items-end justify-between gap-brand-4">
				<div className="space-y-1.5">
					<p className="text-sm font-semibold text-muted-foreground">
						{now.label}
					</p>
					<h1 className="type-heading">
						{greeting}
						{firstName ? `, ${firstName}` : ""}
					</h1>
					<p className="type-body max-w-xl text-muted-foreground">
						{!content?.open
							? "Posts isn't switched on for this workspace yet."
							: org.waiting > 0
								? `${org.waiting} post${org.waiting === 1 ? " needs" : "s need"} your approval. Everything you approve goes out by itself at 10:00 on its day.`
								: "You're all caught up. Approved posts go out by themselves at 10:00 on their day."}
					</p>
				</div>
				{content?.open ? (
					<div className="flex flex-wrap gap-2">
						{org.role !== "member" ? (
							<Button asChild size="lg" variant="outline">
								<Link to="/content/$orgId/new" params={{ orgId }}>
									<Plus aria-hidden /> New post
								</Link>
							</Button>
						) : null}
						{org.waiting > 0 ? (
							<Button asChild size="lg">
								<Link
									to="/content/$orgId"
									params={{ orgId }}
									search={{ status: "draft" }}
								>
									Review {org.waiting} post{org.waiting === 1 ? "" : "s"}
									<ArrowRight aria-hidden />
								</Link>
							</Button>
						) : null}
					</div>
				) : null}
			</header>

			{content?.open ? (
				<section aria-labelledby="week" className="space-y-3">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<h2 id="week" className="type-title">
							This week
						</h2>
						<div className="flex flex-wrap gap-4 text-xs font-semibold text-muted-foreground">
							<Legend className="bg-needs">Needs you</Legend>
							<Legend className="bg-brand">Scheduled</Legend>
							<Legend className="bg-posted">Posted</Legend>
						</div>
					</div>
					<div className="-mx-brand-4 overflow-x-auto px-brand-4 pb-1">
						<ol className="grid min-w-[56rem] grid-cols-7 gap-3">
							{(week.length > 0 ? week : placeholderWeek()).map((day) => (
								<DayCard
									key={day.date}
									orgId={orgId}
									date={day.date}
									posts={day.posts}
									today={now.today}
									loading={calendar.isPending}
								/>
							))}
						</ol>
					</div>
				</section>
			) : (
				<Link
					to="/workspace/$orgId/modules"
					params={{ orgId }}
					className="flex items-center gap-brand-4 rounded-xl border border-dashed bg-card p-brand-4 text-foreground no-underline hover:border-brand/40"
				>
					<Lock className="size-5 text-muted-foreground" aria-hidden />
					<span className="flex-1">
						<span className="block font-bold">Posts isn't on your plan</span>
						<span className="block type-caption text-muted-foreground">
							See what's included and how to switch it on.
						</span>
					</span>
					<ArrowRight className="size-5 text-brand" aria-hidden />
				</Link>
			)}

			<div className="grid gap-brand-6 lg:grid-cols-3">
				<div className="lg:col-span-2">
					{content?.open ? (
						<section
							aria-labelledby="needs"
							className="overflow-hidden rounded-2xl border bg-card"
						>
							<h2
								id="needs"
								className="border-b px-brand-4 py-4 text-base font-bold sm:px-brand-6"
							>
								Needs you
							</h2>
							{todo.length === 0 ? (
								<p className="px-brand-4 py-brand-6 type-body text-muted-foreground sm:px-brand-6">
									{calendar.isPending
										? "Loading…"
										: "Nothing right now. New drafts arrive with the weekly plan."}
								</p>
							) : (
								<ul className="divide-y">
									{todo.map(({ day, post }) => (
										<TodoRow
											key={post.id}
											orgId={orgId}
											day={day}
											post={post}
											today={now.today}
										/>
									))}
								</ul>
							)}
						</section>
					) : null}
				</div>

				<aside className="space-y-brand-6">
					<WherePostsGo orgId={orgId} />
					<GetSetUp orgId={orgId} contentOpen={Boolean(content?.open)} />
				</aside>
			</div>
		</Page>
	);
}

function Legend({
	className,
	children,
}: {
	className: string;
	children: ReactNode;
}) {
	return (
		<span className="flex items-center gap-1.5">
			<span className={cn("size-2 rounded-full", className)} aria-hidden />
			{children}
		</span>
	);
}

/** Seven empty days while the plan loads, so the layout doesn't jump. */
function placeholderWeek(): { date: string; posts: CalendarPost[] }[] {
	const today = new Date();
	const monday = new Date(
		Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
	);
	monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
	return Array.from({ length: 7 }, (_, index) => {
		const date = new Date(monday);
		date.setUTCDate(date.getUTCDate() + index);
		return { date: date.toISOString().slice(0, 10), posts: [] };
	});
}

function DayCard({
	orgId,
	date,
	posts,
	today,
	loading,
}: {
	orgId: string;
	date: string;
	posts: CalendarPost[];
	today: string;
	loading: boolean;
}) {
	const when = new Date(`${date}T00:00:00Z`);
	const weekday = when.toLocaleDateString(undefined, {
		weekday: "short",
		timeZone: "UTC",
	});
	const isToday = date === today;
	const shown = posts.filter((p) => p.status !== "rejected");
	const post = shown[0] ?? posts[0];

	const head = (
		<div className="flex items-baseline justify-between">
			<span
				className={cn("text-sm font-bold", isToday ? "text-brand" : undefined)}
			>
				{isToday ? "Today" : weekday}
			</span>
			<span className="text-xs text-muted-foreground">{when.getUTCDate()}</span>
		</div>
	);

	if (!post) {
		return (
			<li
				className={cn(
					"flex min-h-48 flex-col gap-2.5 rounded-xl border bg-card/60 p-3.5",
					isToday && "border-brand",
				)}
			>
				{head}
				<span className="mt-auto text-xs font-semibold text-muted-foreground">
					{loading ? "…" : "No post"}
				</span>
			</li>
		);
	}

	const state = postState(post);
	const Icon = FORMAT_ICON[post.format];
	return (
		<li>
			<Link
				to="/content/$orgId"
				params={{ orgId }}
				search={{ post: post.id }}
				className={cn(
					"flex h-full min-h-48 flex-col gap-2.5 rounded-xl border bg-card p-3.5 text-foreground no-underline transition-colors hover:border-brand/50",
					isToday && "border-brand",
					state.tone === "needs" && !isToday && "border-needs/40",
				)}
			>
				{head}
				<span className="flex h-16 items-end rounded-lg bg-brand-wash p-2">
					<span className="inline-flex items-center gap-1 rounded-md bg-card/85 px-1.5 py-0.5 text-[11px] font-bold text-brand-deep dark:text-brand-soft">
						<Icon className="size-3" aria-hidden />
						{post.format === "image"
							? "Photo"
							: post.format === "video"
								? "Video"
								: "Text"}
					</span>
				</span>
				<span className="line-clamp-3 text-[13px] font-semibold leading-snug">
					{post.angle ?? "Planned post"}
				</span>
				<span className="mt-auto flex items-center justify-between gap-1.5">
					<span
						className={cn(
							"rounded-full px-2 py-0.5 text-[11px] font-bold",
							TONE[state.tone],
						)}
					>
						{state.label}
					</span>
					<span className="flex min-w-0 items-center gap-1 text-[11px] font-semibold text-muted-foreground">
						{post.channels.map((channel) => (
							<ChannelTag key={channel} channel={channel} size={16} />
						))}
						{shown.length > 1 ? `+${shown.length - 1}` : ""}
					</span>
				</span>
			</Link>
		</li>
	);
}

function TodoRow({
	orgId,
	day,
	post,
	today,
}: {
	orgId: string;
	day: string;
	post: CalendarPost;
	today: string;
}) {
	const isDraft = post.status === "draft";
	const when =
		day === today
			? "Today"
			: new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
					weekday: "long",
					timeZone: "UTC",
				});
	const Icon = FORMAT_ICON[post.format];
	return (
		<li className="flex flex-wrap items-center gap-3.5 px-brand-4 py-3.5 sm:px-brand-6">
			<span
				className={cn(
					"flex size-10 shrink-0 items-center justify-center rounded-lg",
					isDraft ? TONE.scheduled : TONE.needs,
				)}
			>
				<Icon className="size-5" aria-hidden />
			</span>
			<span className="min-w-0 flex-[1_1_14rem]">
				<span className="block truncate text-sm font-bold">
					{when}: {post.angle ?? "Planned post"}
				</span>
				<span className="block text-xs text-muted-foreground">
					{post.channels.map(channelLabel).join(" + ")} ·{" "}
					{isDraft
						? day === today
							? "goes out as soon as you approve it"
							: "waiting for approval"
						: post.format === "video"
							? "needs its video before it can go out"
							: "needs a photo before it can go out"}
				</span>
			</span>
			<Button asChild variant="outline" size="sm">
				<Link
					to="/content/$orgId"
					params={{ orgId }}
					search={{ post: post.id }}
				>
					{isDraft
						? "Review"
						: post.format === "video"
							? "Add video"
							: "Add photo"}
				</Link>
			</Button>
		</li>
	);
}

function WherePostsGo({ orgId }: { orgId: string }) {
	const channels = useQuery({
		queryKey: ["channels", orgId],
		queryFn: () => fetchChannels({ data: { orgId } }),
	});
	const people = useQuery({
		queryKey: ["people", orgId],
		queryFn: () => fetchPeople({ data: { orgId } }),
	});
	const page = channels.data?.page ?? null;
	const me = people.data?.found
		? people.data.members.find((m) => m.id === people.data.myMemberId)
		: undefined;

	const rows: {
		network: SocialNetwork;
		name: string;
		state: string;
		good: boolean;
	}[] = [
		{
			network: "facebook",
			name: page ? `Facebook · ${page.name}` : "Facebook",
			state: !page
				? "Not connected"
				: page.status === "connected"
					? "Connected"
					: "Reconnect",
			good: page?.status === "connected",
		},
		{
			network: "instagram",
			name: page?.instagram ? `Instagram · @${page.instagram}` : "Instagram",
			state: page?.hasInstagram ? "Connected" : "Not connected",
			good: Boolean(page?.hasInstagram && page.status === "connected"),
		},
		{
			network: "telegram",
			name: "Your Telegram",
			state: me?.onTelegram ? "Connected" : "Not connected",
			good: Boolean(me?.onTelegram),
		},
		{
			network: "linkedin",
			name: "LinkedIn",
			state: "Coming soon",
			good: false,
		},
	];

	return (
		<section
			aria-labelledby="where"
			className="space-y-3.5 rounded-2xl border bg-card p-brand-4 sm:px-brand-6"
		>
			<h2 id="where" className="text-base font-bold">
				Where posts go
			</h2>
			<ul className="space-y-2.5">
				{rows.map((row) => (
					<li key={row.network} className="flex items-center gap-3">
						<SocialLogo network={row.network} size={28} className="shrink-0" />
						<span className="min-w-0 flex-1 truncate text-sm font-semibold">
							{row.name}
						</span>
						<span
							className={cn(
								"text-xs font-bold",
								row.good ? "text-posted" : "text-muted-foreground",
							)}
						>
							{row.state}
						</span>
					</li>
				))}
			</ul>
			<Link
				to="/workspace/$orgId/channels"
				params={{ orgId }}
				className="inline-block text-sm font-bold"
			>
				Manage channels →
			</Link>
		</section>
	);
}

/** Only while something is missing; a set-up workspace doesn't see it. */
function GetSetUp({
	orgId,
	contentOpen,
}: {
	orgId: string;
	contentOpen: boolean;
}) {
	const brand = useQuery({
		queryKey: ["brand-profile", orgId],
		queryFn: () => fetchBrandProfile({ data: { orgId } }),
	});
	const queue = useQuery({
		queryKey: ["content-overview", orgId],
		queryFn: () => fetchContentQueue({ data: { orgId, status: "published" } }),
		enabled: contentOpen,
	});

	const progress = brand.data?.found ? profileCompleteness(brand.data) : null;
	const pastPosts = queue.data?.found ? queue.data.learning.pastPosts : null;
	const brandDone = progress ? progress.filled === progress.total : true;
	const postsDone = !contentOpen || pastPosts === null || pastPosts >= 5;
	if (brandDone && postsDone) return null;

	return (
		<section
			aria-labelledby="setup"
			className="overflow-hidden rounded-2xl border bg-card"
		>
			<h2
				id="setup"
				className="border-b px-brand-4 py-4 text-base font-bold sm:px-brand-6"
			>
				Finish setting up
			</h2>
			<ul className="divide-y">
				<SetupStep
					done={brandDone}
					title="Tell Post Brain about your brand"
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
							aria-label="Open Brand"
						/>
					}
				/>
				{contentOpen ? (
					<SetupStep
						done={postsDone}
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
			</ul>
		</section>
	);
}

function SetupStep({
	done,
	title,
	detail,
	link,
}: {
	done: boolean;
	title: string;
	detail: string;
	link: ReactNode;
}) {
	return (
		<li className="relative flex items-start gap-3 px-brand-4 py-3.5 transition-colors hover:bg-accent/60 sm:px-brand-6">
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
					className={cn(
						"block text-sm font-semibold",
						done && "text-muted-foreground line-through",
					)}
				>
					{title}
				</span>
				<span className="block type-caption text-muted-foreground">
					{detail}
				</span>
			</span>
			{link}
		</li>
	);
}
