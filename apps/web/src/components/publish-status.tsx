import { useMutation } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import {
	AlertTriangle,
	ExternalLink,
	Loader2,
	RotateCcw,
	Send,
} from "lucide-react";
import { Button } from "#/components/ui/button";
import { publishPostNow } from "#/server/social/publish-web";

type Publication = {
	target: "facebook" | "instagram" | "linkedin" | "tiktok";
	status: "publishing" | "published" | "failed";
	permalink: string | null;
	error: string | null;
	publishedAt: Date | string | null;
};

const LABELS: Record<Publication["target"], string> = {
	facebook: "Facebook",
	instagram: "Instagram",
	linkedin: "LinkedIn",
	tiktok: "TikTok",
};

const PUBLISHABLE = new Set(["facebook", "instagram"]);

/**
 * What the app did with a post on social media, and "Post now" / "Retry".
 * Only shown where automatic posting is on.
 */
export function PublishStatus({
	orgId,
	itemId,
	channel,
	status,
	canEdit,
	publications,
}: {
	orgId: string;
	itemId: string;
	channel: string;
	status: string;
	canEdit: boolean;
	publications: Publication[];
}) {
	const router = useRouter();
	const post = useMutation({
		mutationFn: () => publishPostNow({ data: { orgId, itemId } }),
		onSettled: () => router.invalidate(),
	});

	const current = publications.find((p) => p.target === channel);
	const canPost =
		canEdit &&
		PUBLISHABLE.has(channel) &&
		(status === "draft" || status === "approved") &&
		(!current || current.status === "failed");

	if (publications.length === 0 && !canPost) return null;

	return (
		<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
			{publications.map((p) => (
				<span key={p.target} className="flex items-center gap-1.5 type-caption">
					{p.status === "published" ? (
						p.permalink ? (
							<a
								href={p.permalink}
								target="_blank"
								rel="noreferrer"
								className="inline-flex items-center gap-1 text-primary"
							>
								Live on {LABELS[p.target]}{" "}
								<ExternalLink className="size-3" aria-hidden />
							</a>
						) : (
							<span className="text-primary">Live on {LABELS[p.target]}</span>
						)
					) : p.status === "publishing" ? (
						<span className="inline-flex items-center gap-1 text-muted-foreground">
							<Loader2 className="size-3 animate-spin" aria-hidden />
							{LABELS[p.target]} is still processing it
						</span>
					) : (
						<span className="inline-flex items-center gap-1 text-destructive">
							<AlertTriangle className="size-3" aria-hidden />
							{LABELS[p.target]} failed{p.error ? `: ${p.error}` : ""}
						</span>
					)}
				</span>
			))}

			{canPost ? (
				<Button
					size="sm"
					variant={current ? "outline" : "secondary"}
					className="ml-auto"
					disabled={post.isPending}
					onClick={() => {
						const question =
							status === "draft"
								? `Approve this and post it to ${LABELS[channel as Publication["target"]]} now?`
								: `Post this to ${LABELS[channel as Publication["target"]]} now?`;
						if (window.confirm(question)) post.mutate();
					}}
				>
					{post.isPending ? (
						<Loader2 className="animate-spin" aria-hidden />
					) : current ? (
						<RotateCcw aria-hidden />
					) : (
						<Send aria-hidden />
					)}
					{post.isPending ? "Posting…" : current ? "Retry" : "Post now"}
				</Button>
			) : null}

			{post.isError ? (
				<p className="w-full type-caption text-destructive">
					{post.error.message}
				</p>
			) : null}
		</div>
	);
}
