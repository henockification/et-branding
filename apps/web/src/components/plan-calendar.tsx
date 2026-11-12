import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Clapperboard, ImageIcon, Type } from "lucide-react";
import { channelLabel } from "#/components/post-media";
import { fetchPlanCalendar } from "#/server/post-media";

const FORMAT_ICON = { text: Type, image: ImageIcon, video: Clapperboard };

/**
 * This week and next at a glance: which days have a post, in what format,
 * and whether it is ready to go. The point is to see a gap before it happens.
 */
export function PlanCalendar({ orgId }: { orgId: string }) {
	const query = useQuery({
		queryKey: ["plan-calendar", orgId],
		queryFn: () => fetchPlanCalendar({ data: { orgId } }),
	});
	const days = query.data?.days ?? [];
	if (days.length === 0) return null;
	const today = new Date().toISOString().slice(0, 10);

	return (
		<section aria-labelledby="plan-heading" className="space-y-3">
			<h2
				id="plan-heading"
				className="flex items-center gap-1.5 type-label text-muted-foreground"
			>
				<CalendarDays className="size-4" aria-hidden /> The plan · this week and
				next
			</h2>
			<div className="grid grid-cols-7 gap-1.5">
				{days.map((day) => {
					const date = new Date(`${day.date}T00:00:00Z`);
					const past = day.date < today;
					return (
						<div
							key={day.date}
							className={`min-h-20 rounded-md border p-1.5 ${
								day.date === today ? "border-brand bg-brand-wash/40" : "bg-card"
							} ${past ? "opacity-60" : ""}`}
						>
							<p className="type-caption text-muted-foreground">
								{date.toLocaleDateString(undefined, {
									weekday: "short",
									day: "numeric",
									timeZone: "UTC",
								})}
							</p>
							<ul className="mt-1 space-y-1">
								{day.posts.map((post) => {
									const Icon = FORMAT_ICON[post.format];
									const tone =
										post.status === "published"
											? "bg-muted text-muted-foreground line-through"
											: post.status === "rejected"
												? "bg-muted/50 text-muted-foreground line-through"
												: post.ready
													? "bg-brand text-white"
													: post.needsMedia
														? "border border-dashed border-brand text-brand"
														: "bg-secondary text-secondary-foreground";
									return (
										<li
											key={post.id}
											title={[
												post.angle,
												channelLabel(post.channel),
												post.status,
												post.needsMedia
													? post.format === "video"
														? "needs a video"
														: "needs a picture"
													: null,
											]
												.filter(Boolean)
												.join(" · ")}
											className={`flex items-center gap-1 truncate rounded px-1 py-0.5 text-[11px] ${tone}`}
										>
											<Icon className="size-3 shrink-0" aria-hidden />
											<span className="truncate">
												{channelLabel(post.channel)}
											</span>
										</li>
									);
								})}
							</ul>
						</div>
					);
				})}
			</div>
			<p className="type-caption text-muted-foreground">
				Filled: approved and ready · dashed: needs a picture or video · grey:
				waiting for approval.
			</p>
		</section>
	);
}
