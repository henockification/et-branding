import { Sparkles } from "lucide-react";

/** Marketing Studio's allowance, in credits — never in money. */
export function CreditsBadge({
	credits,
}: {
	credits: { remaining: number; monthly: number } | null;
}) {
	if (!credits) return null;
	return (
		<span
			className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1 type-caption"
			title={`${credits.remaining} of ${credits.monthly} credits left this month`}
		>
			<Sparkles className="size-3.5 text-brand" aria-hidden />
			<span className="font-semibold tabular-nums">{credits.remaining}</span>
			<span className="text-muted-foreground">
				/ {credits.monthly} credits left
			</span>
		</span>
	);
}

/** How much of this month's allowance is gone, as a bar. */
export function CreditMeter({
	credits,
}: {
	credits: { remaining: number; monthly: number };
}) {
	const used = credits.monthly - credits.remaining;
	const percent =
		credits.monthly > 0
			? Math.min(100, Math.round((used / credits.monthly) * 100))
			: 100;

	return (
		<div className="space-y-1">
			{/* Decorative: the line below says the same in words. */}
			<div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
				<div
					className="h-full rounded-full bg-brand"
					style={{ width: `${percent}%` }}
				/>
			</div>
			<p className="type-caption text-muted-foreground">
				{credits.remaining} of {credits.monthly} credits left this month
			</p>
		</div>
	);
}
