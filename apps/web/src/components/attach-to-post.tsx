import { useMutation, useQuery } from "@tanstack/react-query";
import { Paperclip } from "lucide-react";
import { useState } from "react";
import { channelLabel } from "#/components/post-media";
import { Button } from "#/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "#/components/ui/select";
import { attachPromoToPost, fetchAttachablePosts } from "#/server/post-media";

/**
 * Puts a finished promo on an upcoming post, so a video made here (or an
 * image) goes out through the weekly plan instead of being downloaded by hand.
 */
export function AttachToPost({
	orgId,
	generationId,
}: {
	orgId: string;
	generationId: string;
}) {
	const [open, setOpen] = useState(false);
	const [itemId, setItemId] = useState<string>("");
	const posts = useQuery({
		queryKey: ["attachable-posts", orgId],
		queryFn: () => fetchAttachablePosts({ data: { orgId } }),
		enabled: open,
	});
	const attach = useMutation({
		mutationFn: () =>
			attachPromoToPost({ data: { orgId, itemId, generationId } }),
	});

	if (!open) {
		return (
			<Button
				type="button"
				size="sm"
				variant="outline"
				onClick={() => setOpen(true)}
			>
				<Paperclip className="size-4" aria-hidden /> Attach to post
			</Button>
		);
	}

	if (attach.isSuccess) {
		return <span className="type-caption text-brand">Attached ✓</span>;
	}

	const options = posts.data ?? [];
	return (
		<div className="flex w-full flex-wrap items-center gap-2">
			<Select value={itemId} onValueChange={setItemId}>
				<SelectTrigger size="sm" className="min-w-0 flex-1">
					<SelectValue
						placeholder={
							posts.isPending
								? "Loading posts…"
								: options.length === 0
									? "No upcoming posts"
									: "Choose a post"
						}
					/>
				</SelectTrigger>
				<SelectContent>
					{options.map((post) => (
						<SelectItem key={post.id} value={post.id}>
							{post.plannedFor
								? new Date(`${post.plannedFor}T00:00:00Z`).toLocaleDateString(
										undefined,
										{
											weekday: "short",
											day: "numeric",
											month: "short",
											timeZone: "UTC",
										},
									)
								: "Unplanned"}{" "}
							· {channelLabel(post.channel)} · {post.angle ?? post.body}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
			<Button
				type="button"
				size="sm"
				disabled={!itemId || attach.isPending}
				onClick={() => attach.mutate()}
			>
				{attach.isPending ? "Attaching…" : "Attach"}
			</Button>
			{attach.error ? (
				<span className="w-full type-caption text-destructive" role="alert">
					{attach.error.message}
				</span>
			) : null}
		</div>
	);
}
