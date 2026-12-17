import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { cn } from "cn";
import { Bot, EyeOff, MessageCircle, Send } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { EmptyState, Page } from "#/components/page";
import { SocialLogo } from "#/components/social-logo";
import { Button } from "#/components/ui/button";
import { Textarea } from "#/components/ui/textarea";
import {
	type CommentView,
	fetchComments,
	leaveComment,
	sendCommentReply,
	unhideComment,
} from "#/server/comments-web";

const VIEWS = ["needs", "answered", "hidden", "all"] as const;

export const Route = createFileRoute("/_authed/content/$orgId_/comments")({
	validateSearch: z.object({ view: z.enum(VIEWS).optional() }),
	component: Comments,
});

const TABS: { value: CommentView; label: string }[] = [
	{ value: "needs", label: "Needs you" },
	{ value: "answered", label: "Answered" },
	{ value: "hidden", label: "Hidden & left" },
	{ value: "all", label: "All" },
];

const MODE_TEXT = {
	off: "Comment replies are off.",
	ask: "Ask first: every reply waits for you.",
	auto: "Auto: common comments are answered for you; anything sensitive waits for you.",
} as const;

type Data = Awaited<ReturnType<typeof fetchComments>>;
type Comment = Data["comments"][number];

function Comments() {
	const { orgId } = Route.useParams();
	const { view = "needs" } = Route.useSearch();
	const comments = useQuery({
		queryKey: ["comments", orgId, view],
		queryFn: () => fetchComments({ data: { orgId, view } }),
	});
	const data = comments.data;

	return (
		<Page width="default">
			<header className="space-y-brand-4">
				<div className="space-y-1">
					<h1 className="type-heading">Comments</h1>
					{data ? (
						<p className="text-muted-foreground">
							{MODE_TEXT[data.mode]}{" "}
							<Link to="/workspace/$orgId/brand" params={{ orgId }}>
								Change
							</Link>
						</p>
					) : null}
				</div>
				{data ? <Setup orgId={orgId} data={data} /> : null}
				<nav aria-label="Filter comments" className="flex flex-wrap gap-2">
					{TABS.map((tab) => {
						const active = view === tab.value;
						const count =
							tab.value === "all" ? undefined : data?.counts[tab.value];
						return (
							<Link
								key={tab.value}
								to="/content/$orgId/comments"
								params={{ orgId }}
								search={tab.value === "needs" ? {} : { view: tab.value }}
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
											active && tab.value === "needs"
												? "bg-needs text-white"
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

			{comments.isPending ? (
				<p className="text-muted-foreground">Loading…</p>
			) : comments.isError ? (
				<p className="text-destructive">{comments.error.message}</p>
			) : data && data.comments.length === 0 ? (
				<EmptyState icon={MessageCircle} title="Nothing here">
					{view === "needs"
						? "No comment is waiting for you."
						: "No comments in this list yet."}
				</EmptyState>
			) : (
				<ul className="space-y-3">
					{data?.comments.map((comment) => (
						<CommentCard
							key={comment.id}
							orgId={orgId}
							comment={comment}
							canEdit={data.canEdit}
						/>
					))}
				</ul>
			)}
		</Page>
	);
}

/** What still stands between this workspace and working comment replies. */
function Setup({ orgId, data }: { orgId: string; data: Data }) {
	const steps = [
		!data.pilot
			? "Comment replies are part of automatic posting, which isn't switched on for this workspace yet."
			: null,
		!data.connected ? (
			<>
				Connect the Facebook Page on{" "}
				<Link to="/workspace/$orgId/channels" params={{ orgId }}>
					Channels
				</Link>
				.
			</>
		) : !data.commentsReady ? (
			<>
				Reconnect Facebook on{" "}
				<Link to="/workspace/$orgId/channels" params={{ orgId }}>
					Channels
				</Link>{" "}
				and allow the new comment permissions.
			</>
		) : null,
		data.mode === "off" ? (
			<>
				Turn replies on under{" "}
				<Link to="/workspace/$orgId/brand" params={{ orgId }}>
					Brand → Comment replies
				</Link>
				, and write the reply guide.
			</>
		) : null,
	].filter(Boolean);
	if (steps.length === 0) return null;
	return (
		<div className="space-y-2 rounded-xl border border-dashed p-brand-4">
			<p className="font-bold">To start answering comments</p>
			<ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
				{steps.map((step, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a fixed, ordered list.
					<li key={index}>{step}</li>
				))}
			</ol>
		</div>
	);
}

const CATEGORY: Record<string, { label: string; className: string }> = {
	answer: { label: "Common", className: "bg-posted-wash text-posted" },
	unsure: { label: "Not sure", className: "bg-brand-wash text-brand" },
	sensitive: { label: "Sensitive", className: "bg-needs-wash text-needs" },
	spam: { label: "Spam", className: "bg-destructive/10 text-destructive" },
	no_reply: {
		label: "Nothing to say",
		className: "bg-muted text-muted-foreground",
	},
};

function timeAgo(iso: string): string {
	const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes} min ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours} h ago`;
	return new Date(iso).toLocaleDateString(undefined, {
		day: "numeric",
		month: "short",
	});
}

function CommentCard({
	orgId,
	comment,
	canEdit,
}: {
	orgId: string;
	comment: Comment;
	canEdit: boolean;
}) {
	const queryClient = useQueryClient();
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: ["comments", orgId] });
	const open =
		comment.status === "pending" ||
		comment.status === "held" ||
		comment.status === "failed" ||
		comment.status === "new";
	const [text, setText] = useState(
		comment.status === "held" ? "" : (comment.draftReply ?? ""),
	);

	const send = useMutation({
		mutationFn: () =>
			sendCommentReply({
				data: { orgId, commentId: comment.id, message: text },
			}),
		onSuccess: refresh,
	});
	const leave = useMutation({
		mutationFn: () => leaveComment({ data: { orgId, commentId: comment.id } }),
		onSuccess: refresh,
	});
	const unhide = useMutation({
		mutationFn: () => unhideComment({ data: { orgId, commentId: comment.id } }),
		onSuccess: refresh,
	});
	const error = send.error ?? leave.error ?? unhide.error;
	const category = comment.category ? CATEGORY[comment.category] : null;
	const platform = comment.platform === "instagram" ? "instagram" : "facebook";

	return (
		<li className="space-y-3 rounded-2xl border bg-card p-brand-4 sm:p-brand-6">
			<div className="flex flex-wrap items-center gap-2">
				<SocialLogo network={platform} size={22} />
				<span className="font-bold">{comment.authorName ?? "Someone"}</span>
				<span className="text-xs text-muted-foreground">
					{timeAgo(comment.createdAt)}
				</span>
				{category ? (
					<span
						className={cn(
							"rounded-full px-2.5 py-0.5 text-xs font-bold",
							category.className,
						)}
					>
						{category.label}
					</span>
				) : null}
				{comment.contentItemId ? (
					<Link
						to="/content/$orgId"
						params={{ orgId }}
						search={{ post: comment.contentItemId }}
						className="ml-auto text-xs font-semibold"
					>
						See the post
					</Link>
				) : null}
			</div>

			<p className="type-body whitespace-pre-wrap">{comment.message}</p>
			{comment.reason ? (
				<p className="type-caption text-muted-foreground">{comment.reason}</p>
			) : null}

			{comment.reply ? (
				<p className="rounded-lg bg-muted p-3 text-sm">
					<span className="mb-1 flex items-center gap-1 font-semibold text-muted-foreground">
						{comment.autoReplied ? (
							<>
								<Bot className="size-3.5" aria-hidden /> Answered by Post Brain
							</>
						) : (
							<>
								<Send className="size-3.5" aria-hidden /> Your reply
							</>
						)}
						{comment.status === "held"
							? " — they're waiting for the real answer"
							: ""}
					</span>
					{comment.reply}
				</p>
			) : null}

			{comment.error ? (
				<p className="type-caption text-destructive">
					Meta refused the reply: {comment.error}
				</p>
			) : null}

			{canEdit && open ? (
				<form
					className="space-y-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (text.trim()) send.mutate();
					}}
				>
					<Textarea
						value={text}
						onChange={(event) => setText(event.target.value)}
						maxLength={1000}
						rows={3}
						placeholder={
							comment.status === "held"
								? "Write the answer they're waiting for…"
								: "Your reply…"
						}
						className="bg-background"
						aria-label={`Reply to ${comment.authorName ?? "this comment"}`}
					/>
					<div className="flex flex-wrap gap-2">
						<Button type="submit" disabled={!text.trim() || send.isPending}>
							<Send aria-hidden />
							{send.isPending ? "Sending…" : "Send reply"}
						</Button>
						<Button
							type="button"
							variant="ghost"
							disabled={leave.isPending}
							onClick={() => leave.mutate()}
						>
							{comment.status === "held" ? "Mark as done" : "Leave it"}
						</Button>
					</div>
				</form>
			) : null}

			{canEdit && comment.status === "hidden" ? (
				<Button
					variant="outline"
					size="sm"
					disabled={unhide.isPending}
					onClick={() => unhide.mutate()}
				>
					<EyeOff aria-hidden /> Not spam: show it again
				</Button>
			) : null}

			{error ? (
				<p className="type-caption text-destructive" role="alert">
					{error.message}
				</p>
			) : null}
		</li>
	);
}
