import { AD_GOAL_LABELS, AD_GOALS, type AdGoal } from "@et/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
	ArrowDown,
	ArrowUp,
	ChartColumn,
	Compass,
	Pause,
	Play,
	RefreshCw,
	Rocket,
	Sparkles,
} from "lucide-react";
import { useState } from "react";
import {
	EmptyState,
	Page,
	PageHeader,
	Panel,
	SaveStatus,
	StatCard,
} from "#/components/page";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { type AdSliceKind, sliceLabel } from "#/lib/ad-labels";
import {
	discardBoost,
	fetchBoosts,
	launchProposedBoost,
	pauseBoost,
} from "#/server/ads/boost-web";
import {
	askForAdvice,
	chooseAdAccount,
	fetchAds,
	readMoreAdHistory,
	refreshAds,
	saveAdSettings,
	saveBoostCap,
} from "#/server/ads/web";

export const Route = createFileRoute("/_authed/ads/$orgId")({
	component: Ads,
});

type Data = Awaited<ReturnType<typeof fetchAds>>;
type Report = NonNullable<Data["report"]>;
type Segment = Report["audience"][number];
type Advice = NonNullable<Data["advice"]>["advice"];

function adsQuery(orgId: string) {
	return {
		queryKey: ["ads", orgId] as const,
		queryFn: () => fetchAds({ data: { orgId } }),
	};
}

function useRefetch(orgId: string) {
	const queryClient = useQueryClient();
	return () => queryClient.invalidateQueries({ queryKey: ["ads", orgId] });
}

function formatMoney(value: number, currency: string, digits = 2): string {
	try {
		return new Intl.NumberFormat("en", {
			style: "currency",
			currency,
			maximumFractionDigits: digits,
		}).format(value);
	} catch {
		return `${value.toFixed(digits)} ${currency}`;
	}
}

const count = (value: number) =>
	value.toLocaleString("en", { maximumFractionDigits: 0 });

function Ads() {
	const { orgId } = Route.useParams();
	const query = useQuery(adsQuery(orgId));
	const refetch = useRefetch(orgId);
	const refresh = useMutation({
		mutationFn: () => refreshAds({ data: { orgId } }),
		onSuccess: refetch,
	});
	const data = query.data;

	return (
		<Page width="wide">
			<PageHeader
				icon={ChartColumn}
				kicker="Ads Insights"
				title="Your ads"
				description="Who your Facebook and Instagram ads reach, what each result costs, and where to spend next."
				actions={
					data?.account && data.canEdit ? (
						<Button
							variant="outline"
							disabled={refresh.isPending}
							onClick={() => refresh.mutate()}
						>
							<RefreshCw
								aria-hidden
								className={cn(refresh.isPending && "animate-spin")}
							/>
							{refresh.isPending ? "Updating…" : "Update now"}
						</Button>
					) : null
				}
			/>

			{query.isPending ? (
				<p className="text-muted-foreground">Loading…</p>
			) : query.isError ? (
				<p className="text-destructive">{query.error.message}</p>
			) : data ? (
				<>
					{refresh.data && !refresh.data.refreshed ? (
						<p className="type-caption text-muted-foreground">
							{refresh.data.reason}
						</p>
					) : null}
					{refresh.error ? (
						<p className="type-caption text-destructive" role="alert">
							{refresh.error.message}
						</p>
					) : null}
					<Body orgId={orgId} data={data} />
				</>
			) : null}
		</Page>
	);
}

function Body({ orgId, data }: { orgId: string; data: Data }) {
	if (!data.enabled) {
		return (
			<EmptyState icon={ChartColumn} title="Almost ready">
				Reading ad results is being switched on for Post Brain. This page fills
				in as soon as it is.
			</EmptyState>
		);
	}
	if (!data.account) return <Connect orgId={orgId} data={data} />;

	const { account, report } = data;
	return (
		<div className="space-y-brand-6">
			<AccountLine account={account} />
			<HistoryLine orgId={orgId} data={data} />
			<GoalPanel orgId={orgId} data={data} />
			<BoostsPanel orgId={orgId} data={data} />
			{!report || report.current.spend <= 0 ? (
				<EmptyState icon={ChartColumn} title="No ad spend in the last 30 days">
					{account.syncedAt
						? "Once ads run on this account, results show up here the next day."
						: "Reading the account for the first time. Use “Update now” if this doesn't fill in within a minute."}
				</EmptyState>
			) : (
				<>
					<AdvicePanel orgId={orgId} data={data} />
					<Headline report={report} currency={account.currency} />
					<DailySpend report={report} currency={account.currency} />
					<div className="grid gap-brand-6 lg:grid-cols-2">
						<SegmentTable
							title="Who saw them"
							description="By age and gender."
							kind="audience"
							segments={report.audience}
							report={report}
							currency={account.currency}
						/>
						<SegmentTable
							title="Where they ran"
							description="Platform and placement."
							kind="placement"
							segments={report.placements}
							report={report}
							currency={account.currency}
						/>
						<SegmentTable
							title="Countries"
							kind="country"
							segments={report.countries}
							report={report}
							currency={account.currency}
						/>
						<SegmentTable
							title="Regions and cities"
							kind="region"
							segments={report.regions}
							report={report}
							currency={account.currency}
						/>
						<SegmentTable
							title="Devices"
							kind="device"
							segments={report.devices}
							report={report}
							currency={account.currency}
						/>
						<SegmentTable
							title="Campaigns"
							kind="campaign"
							segments={report.campaigns.map((c) => ({ ...c, key: c.name }))}
							report={report}
							currency={account.currency}
						/>
					</div>
				</>
			)}
		</div>
	);
}

/** No ad account yet: what stands in the way, and the picker. */
function Connect({ orgId, data }: { orgId: string; data: Data }) {
	const refetch = useRefetch(orgId);
	const choose = useMutation({
		mutationFn: (accountId: string) =>
			chooseAdAccount({ data: { orgId, accountId } }),
		onSuccess: refetch,
	});

	if (!data.canManage) {
		return (
			<EmptyState icon={ChartColumn} title="No ad account connected">
				The workspace owner connects the Meta ad account on this page.
			</EmptyState>
		);
	}
	const reconnect = (
		<Button asChild>
			<a href={`/api/integrations/meta/start?orgId=${orgId}`}>
				{data.facebookConnected ? "Reconnect Facebook" : "Connect Facebook"}
			</a>
		</Button>
	);
	if (data.choices.length === 0) {
		return (
			<EmptyState
				icon={ChartColumn}
				title="Connect your Meta ad account"
				action={reconnect}
			>
				{data.facebookConnected
					? "Reconnect Facebook and allow Post Brain to read your ad results. Make sure you're signed in as someone with access to the ad account in Meta Business."
					: "Sign in with the Facebook account that runs your ads. Post Brain only reads results; it never changes or pays for ads."}
			</EmptyState>
		);
	}
	return (
		<Panel
			title="Which ad account?"
			description="Post Brain only reads results from it. It never changes ads or spends money."
		>
			<ul className="space-y-2">
				{data.choices.map((account) => (
					<li
						key={account.id}
						className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
					>
						<div>
							<p className="font-semibold">{account.name}</p>
							<p className="type-caption text-muted-foreground">
								{account.id.replace("act_", "Account ")} · {account.currency}
								{account.active ? "" : " · not active"}
							</p>
						</div>
						<Button
							disabled={choose.isPending}
							onClick={() => choose.mutate(account.id)}
						>
							{choose.isPending && choose.variables === account.id
								? "Reading 30 days…"
								: "Use this one"}
						</Button>
					</li>
				))}
			</ul>
			{choose.data && "error" in choose.data && choose.data.error ? (
				<p className="mt-3 type-caption text-destructive">
					Connected, but reading results failed: {choose.data.error}
				</p>
			) : null}
			{choose.error ? (
				<p className="mt-3 type-caption text-destructive" role="alert">
					{choose.error.message}
				</p>
			) : null}
		</Panel>
	);
}

function AccountLine({ account }: { account: NonNullable<Data["account"]> }) {
	const lapsed = account.status !== "connected";
	return (
		<p className="type-caption text-muted-foreground">
			{account.name} · {account.currency}
			{account.syncedAt
				? ` · updated ${new Date(account.syncedAt).toLocaleString(undefined, {
						day: "numeric",
						month: "short",
						hour: "numeric",
						minute: "2-digit",
					})}`
				: ""}
			{lapsed ? (
				<span className="text-destructive">
					{" "}
					· Facebook access lapsed. Reconnect Facebook under Settings →
					Channels.
				</span>
			) : account.syncError ? (
				<span className="text-destructive">
					{" "}
					· Last update failed: {account.syncError}
				</span>
			) : null}
		</p>
	);
}

/** How much older history has been read, with a way to read more now. */
function HistoryLine({ orgId, data }: { orgId: string; data: Data }) {
	const refetch = useRefetch(orgId);
	const more = useMutation({
		mutationFn: () => readMoreAdHistory({ data: { orgId } }),
		onSuccess: refetch,
	});
	const history = data.account?.history;
	if (!history || !data.account?.syncedAt) return null;
	if (history.read >= history.total) return null;
	return (
		<p className="flex flex-wrap items-center gap-2 type-caption text-muted-foreground">
			<span>
				Reading your ad history so Post Brain can learn from older ads:{" "}
				{history.read} of {history.total} months. The rest comes in a month a
				day.
			</span>
			{data.canEdit ? (
				<Button
					type="button"
					size="sm"
					variant="outline"
					disabled={more.isPending}
					onClick={() => more.mutate()}
				>
					{more.isPending ? "Reading…" : "Read 2 more months now"}
				</Button>
			) : null}
			{more.error ? (
				<span className="text-destructive" role="alert">
					{more.error.message}
				</span>
			) : history.error ? (
				<span className="text-destructive">
					Last try failed: {history.error}
				</span>
			) : null}
		</p>
	);
}

function GoalPanel({ orgId, data }: { orgId: string; data: Data }) {
	const refetch = useRefetch(orgId);
	const [goal, setGoal] = useState<AdGoal>(data.settings.goal);
	const [budget, setBudget] = useState(
		data.settings.monthlyBudget ? String(data.settings.monthlyBudget) : "",
	);
	const save = useMutation({
		mutationFn: () =>
			saveAdSettings({
				data: {
					orgId,
					goal,
					monthlyBudget: budget ? Math.round(Number(budget)) || null : null,
				},
			}),
		onSuccess: refetch,
	});
	const changed =
		goal !== data.settings.goal ||
		(budget || "") !== (data.settings.monthlyBudget?.toString() ?? "");

	return (
		<Panel
			title="What your ads are for"
			description="Everything below is judged on the cost of this result."
		>
			<form
				className="flex flex-wrap items-end gap-brand-4"
				onSubmit={(event) => {
					event.preventDefault();
					save.mutate();
				}}
			>
				<fieldset className="space-y-1.5">
					<legend className="text-sm font-medium">Goal</legend>
					<div className="flex flex-wrap gap-2">
						{AD_GOALS.map((value) => (
							<label
								key={value}
								className={cn(
									"inline-flex min-h-10 cursor-pointer items-center rounded-full border px-4 text-sm font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
									goal === value
										? "border-transparent bg-foreground text-background"
										: "bg-card text-muted-foreground hover:text-foreground",
									!data.canEdit && "cursor-default opacity-70",
								)}
							>
								<input
									type="radio"
									name="ad-goal"
									className="sr-only"
									value={value}
									checked={goal === value}
									disabled={!data.canEdit}
									onChange={() => setGoal(value)}
								/>
								{AD_GOAL_LABELS[value].label}
							</label>
						))}
					</div>
				</fieldset>
				<div className="space-y-1.5">
					<label htmlFor="ad-budget" className="block text-sm font-medium">
						Monthly ad budget ({data.account?.currency ?? ""})
					</label>
					<Input
						id="ad-budget"
						inputMode="numeric"
						className="w-40"
						placeholder="Optional"
						value={budget}
						disabled={!data.canEdit}
						onChange={(event) =>
							setBudget(event.target.value.replace(/[^\d]/g, ""))
						}
					/>
				</div>
				{data.canEdit ? (
					<div className="flex items-center gap-3">
						<Button type="submit" disabled={!changed || save.isPending}>
							{save.isPending ? "Saving…" : "Save"}
						</Button>
						<SaveStatus success={save.isSuccess} error={save.error} />
					</div>
				) : null}
			</form>
		</Panel>
	);
}

function Headline({ report, currency }: { report: Report; currency: string }) {
	const unit = AD_GOAL_LABELS[report.goal].unit;
	const { current, previous } = report;
	const change =
		current.costPerResult !== null && previous.costPerResult
			? (current.costPerResult - previous.costPerResult) /
				previous.costPerResult
			: null;
	return (
		<dl className="grid grid-cols-2 gap-brand-4 lg:grid-cols-4">
			<StatCard
				label="Spent, last 30 days"
				value={formatMoney(current.spend, currency, 0)}
				hint={
					previous.spend > 0
						? `${formatMoney(previous.spend, currency, 0)} the 30 days before`
						: undefined
				}
			/>
			<StatCard
				label={`Results (${AD_GOAL_LABELS[report.goal].label.toLowerCase()})`}
				value={
					report.goal === "reach"
						? count(current.impressions)
						: count(current.results)
				}
				hint={report.goal === "reach" ? "views" : undefined}
			/>
			<StatCard
				label={`Cost per ${unit}`}
				value={
					current.costPerResult === null
						? "—"
						: formatMoney(current.costPerResult, currency)
				}
				hint={
					change === null ? undefined : (
						<span className="inline-flex items-center gap-1">
							{change <= 0 ? (
								<ArrowDown className="size-3.5 text-posted" aria-hidden />
							) : (
								<ArrowUp className="size-3.5 text-destructive" aria-hidden />
							)}
							{Math.abs(Math.round(change * 100))}%{" "}
							{change <= 0 ? "cheaper" : "dearer"} than the 30 days before
						</span>
					)
				}
			/>
			<StatCard
				label="Link clicks"
				value={count(current.clicks)}
				hint={`${count(current.impressions)} views`}
			/>
		</dl>
	);
}

/** Daily spend, one bar a day. One series, brand colour, no legend. */
function DailySpend({
	report,
	currency,
}: {
	report: Report;
	currency: string;
}) {
	const max = Math.max(...report.daily.map((d) => d.spend), 0);
	if (report.daily.length < 2 || max <= 0) return null;
	const unit = AD_GOAL_LABELS[report.goal].unit;
	return (
		<Panel title="Spend by day" description="Hover a day for its results.">
			<figure>
				<div
					className="flex h-36 items-end gap-[2px] border-b"
					role="img"
					aria-label={`Daily spend over the last ${report.daily.length} days, up to ${formatMoney(max, currency, 0)} a day.`}
				>
					{report.daily.map((day) => (
						<div
							key={day.day}
							className="group relative flex h-full flex-1 items-end"
						>
							<div
								className="w-full rounded-t-[4px] bg-brand/80 transition-colors group-hover:bg-brand"
								style={{
									height: `${Math.max(2, (day.spend / max) * 100)}%`,
								}}
							/>
							<div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm group-hover:block">
								<p className="font-semibold">
									{new Date(`${day.day}T00:00:00`).toLocaleDateString(
										undefined,
										{ day: "numeric", month: "short" },
									)}
								</p>
								<p>{formatMoney(day.spend, currency)}</p>
								<p className="text-muted-foreground">
									{report.goal === "reach"
										? `${count(day.results * 1000)} views`
										: `${count(day.results)} × ${unit}`}
								</p>
							</div>
						</div>
					))}
				</div>
				<figcaption className="mt-1 flex justify-between type-caption text-muted-foreground">
					<span>{report.daily[0]?.day}</span>
					<span>{report.daily.at(-1)?.day}</span>
				</figcaption>
			</figure>
		</Panel>
	);
}

function SegmentTable({
	title,
	description,
	kind,
	segments,
	report,
	currency,
}: {
	title: string;
	description?: string;
	kind: AdSliceKind;
	segments: Segment[];
	report: Report;
	currency: string;
}) {
	if (segments.length === 0) return null;
	const average = report.current.costPerResult;
	const unit = AD_GOAL_LABELS[report.goal].unit;
	return (
		<Panel title={title} description={description} bodyClassName="p-0 sm:p-0">
			<table className="w-full text-sm">
				<thead>
					<tr className="border-b text-left type-caption text-muted-foreground">
						<th className="px-brand-4 py-2 font-medium sm:pl-brand-6">
							{kind === "campaign" ? "Campaign" : "Who / where"}
						</th>
						<th className="w-[30%] px-2 py-2 font-medium">Share of spend</th>
						<th className="px-brand-4 py-2 text-right font-medium sm:pr-brand-6">
							Per {unit}
						</th>
					</tr>
				</thead>
				<tbody>
					{segments.slice(0, 12).map((segment) => {
						const vs =
							segment.enoughData && average && segment.costPerResult !== null
								? (segment.costPerResult - average) / average
								: null;
						return (
							<tr key={segment.key} className="border-b last:border-0">
								<td className="px-brand-4 py-2 sm:pl-brand-6">
									{sliceLabel(kind, segment.key)}
								</td>
								<td className="px-2 py-2">
									<div className="flex items-center gap-2">
										<div className="h-2 flex-1 rounded-full bg-muted">
											<div
												className="h-2 rounded-full bg-brand"
												style={{
													width: `${Math.max(2, segment.share * 100)}%`,
												}}
											/>
										</div>
										<span className="w-9 text-right tabular-nums text-muted-foreground">
											{Math.round(segment.share * 100)}%
										</span>
									</div>
								</td>
								<td className="px-brand-4 py-2 text-right tabular-nums sm:pr-brand-6">
									{segment.costPerResult === null ? (
										<span className="text-muted-foreground">no results</span>
									) : (
										formatMoney(segment.costPerResult, currency)
									)}
									{!segment.enoughData ? (
										<span className="block text-xs text-muted-foreground">
											not enough data
										</span>
									) : vs !== null && Math.abs(vs) >= 0.15 ? (
										<span
											className={cn(
												"flex items-center justify-end gap-0.5 text-xs",
												vs < 0 ? "text-posted" : "text-destructive",
											)}
										>
											{vs < 0 ? (
												<ArrowDown className="size-3" aria-hidden />
											) : (
												<ArrowUp className="size-3" aria-hidden />
											)}
											{Math.abs(Math.round(vs * 100))}%{" "}
											{vs < 0 ? "cheaper" : "dearer"}
										</span>
									) : null}
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</Panel>
	);
}

const MOVE_LABELS: Record<string, { label: string; className: string }> = {
	more: { label: "Spend more", className: "bg-posted-wash text-posted" },
	keep: { label: "Keep", className: "bg-muted text-muted-foreground" },
	less: { label: "Spend less", className: "bg-needs-wash text-needs" },
	stop: { label: "Stop", className: "bg-destructive/10 text-destructive" },
	test: { label: "Test", className: "bg-brand-wash text-brand" },
};

function AdvicePanel({ orgId, data }: { orgId: string; data: Data }) {
	const refetch = useRefetch(orgId);
	const ask = useMutation({
		mutationFn: () => askForAdvice({ data: { orgId } }),
		onSuccess: refetch,
	});
	const latest = data.advice;
	const askButton = data.canEdit ? (
		<Button
			variant={latest ? "outline" : "default"}
			disabled={ask.isPending}
			onClick={() => ask.mutate()}
		>
			<Sparkles aria-hidden />
			{ask.isPending
				? "Reading your results…"
				: latest
					? "Fresh plan"
					: "Get my plan"}
		</Button>
	) : null;

	if (!latest) {
		return (
			<Panel
				title="Where to spend next"
				description="A plan from your last 30 days of results. It also arrives on Telegram every week."
				actions={askButton}
			>
				<p className="type-body text-muted-foreground">
					No plan yet. The first one arrives within a day, or get it now.
				</p>
				{ask.error ? (
					<p className="mt-2 type-caption text-destructive" role="alert">
						{ask.error.message}
					</p>
				) : null}
			</Panel>
		);
	}

	const advice = latest.advice;
	return (
		<Panel
			title="Where to spend next"
			description={`Written ${new Date(latest.createdAt).toLocaleDateString(
				undefined,
				{ day: "numeric", month: "long" },
			)} from the 30 days before.`}
			actions={askButton}
		>
			<div className="space-y-brand-6">
				<p className="type-title">{advice.headline}</p>
				{advice.moves.length > 0 ? (
					<ul className="space-y-3">
						{advice.moves.map((move) => (
							<MoveRow key={move.segmentId} advice={advice} move={move} />
						))}
					</ul>
				) : null}

				<div className="grid gap-brand-4 md:grid-cols-2">
					{advice.nextAudience.description ? (
						<div className="space-y-1 rounded-lg bg-muted/60 p-brand-4">
							<p className="flex items-center gap-1.5 text-sm font-bold">
								<Compass className="size-4 text-brand" aria-hidden /> Aim the
								next ad at
							</p>
							<p className="type-body">{advice.nextAudience.description}</p>
							<SegmentChips
								advice={advice}
								ids={advice.nextAudience.segmentIds}
							/>
						</div>
					) : null}
					{advice.placements.use.length + advice.placements.avoid.length > 0 ? (
						<div className="space-y-2 rounded-lg bg-muted/60 p-brand-4">
							<p className="text-sm font-bold">Placements</p>
							{advice.placements.use.length > 0 ? (
								<div>
									<p className="type-caption text-muted-foreground">Use</p>
									<SegmentChips advice={advice} ids={advice.placements.use} />
								</div>
							) : null}
							{advice.placements.avoid.length > 0 ? (
								<div>
									<p className="type-caption text-muted-foreground">Avoid</p>
									<SegmentChips advice={advice} ids={advice.placements.avoid} />
								</div>
							) : null}
						</div>
					) : null}
				</div>

				{advice.budgetSplit.length > 0 ? (
					<div className="space-y-2">
						<p className="text-sm font-bold">
							Next month's money
							{data.settings.monthlyBudget
								? ` (${formatMoney(data.settings.monthlyBudget, advice.currency, 0)})`
								: ""}
						</p>
						<ul className="space-y-1.5">
							{advice.budgetSplit.map((part) => {
								const segment = advice.segments[part.segmentId];
								if (!segment) return null;
								return (
									<li
										key={part.segmentId}
										className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm"
									>
										<span className="truncate">{segment.label}</span>
										<div className="h-2 rounded-full bg-muted">
											<div
												className="h-2 rounded-full bg-brand"
												style={{ width: `${part.percent}%` }}
											/>
										</div>
										<span className="tabular-nums text-muted-foreground">
											{part.percent}%
											{data.settings.monthlyBudget
												? ` · ${formatMoney((data.settings.monthlyBudget * part.percent) / 100, advice.currency, 0)}`
												: ""}
										</span>
									</li>
								);
							})}
						</ul>
					</div>
				) : null}

				{advice.creativeAngle ? (
					<p className="type-body">
						<span className="font-bold">💡 Next ad: </span>
						{advice.creativeAngle}
					</p>
				) : null}
				{advice.caveat ? (
					<p className="type-caption text-muted-foreground">{advice.caveat}</p>
				) : null}
				{ask.error ? (
					<p className="type-caption text-destructive" role="alert">
						{ask.error.message}
					</p>
				) : null}
				<p className="type-caption text-muted-foreground">
					Post Brain reads your results; you make the changes in{" "}
					<a
						href="https://adsmanager.facebook.com/"
						target="_blank"
						rel="noreferrer"
					>
						Meta Ads Manager
					</a>
					.
				</p>
			</div>
		</Panel>
	);
}

function MoveRow({
	advice,
	move,
}: {
	advice: Advice;
	move: Advice["moves"][number];
}) {
	const segment = advice.segments[move.segmentId];
	if (!segment) return null;
	const style = MOVE_LABELS[move.move] ?? MOVE_LABELS.keep;
	return (
		<li className="flex flex-wrap items-start gap-x-3 gap-y-1">
			<span
				className={cn(
					"mt-0.5 shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold",
					style?.className,
				)}
			>
				{style?.label}
			</span>
			<div className="min-w-0 flex-1">
				<p className="font-semibold">
					{segment.label}{" "}
					<span className="font-normal text-muted-foreground tabular-nums">
						·{" "}
						{segment.costPerResult === null
							? "no results"
							: `${formatMoney(segment.costPerResult, advice.currency)} per ${advice.unit}`}{" "}
						· {Math.round(segment.share * 100)}% of spend
					</span>
				</p>
				<p className="type-caption text-muted-foreground">{move.why}</p>
			</div>
		</li>
	);
}

function SegmentChips({ advice, ids }: { advice: Advice; ids: string[] }) {
	const labels = ids
		.map((id) => advice.segments[id]?.label)
		.filter((label): label is string => Boolean(label));
	if (labels.length === 0) return null;
	return (
		<ul className="mt-1 flex flex-wrap gap-1.5">
			{labels.map((label) => (
				<li
					key={label}
					className="rounded-full border bg-card px-2.5 py-0.5 text-xs font-semibold"
				>
					{label}
				</li>
			))}
		</ul>
	);
}

const BOOST_STATUS: Record<string, { label: string; className: string }> = {
	proposed: {
		label: "Waiting for the owner",
		className: "bg-needs-wash text-needs",
	},
	launching: { label: "Launching", className: "bg-brand-wash text-brand" },
	active: { label: "Running", className: "bg-posted-wash text-posted" },
	paused: { label: "Paused", className: "bg-muted text-muted-foreground" },
	finished: { label: "Finished", className: "bg-muted text-muted-foreground" },
	failed: {
		label: "Didn't launch",
		className: "bg-destructive/10 text-destructive",
	},
};

/** Meta's delivery states, in words. */
function platformNote(status: string | null): string | null {
	switch (status) {
		case "IN_PROCESS":
		case "PENDING_REVIEW":
			return "In Meta's ad review";
		case "DISAPPROVED":
			return "Meta rejected the ad";
		case "WITH_ISSUES":
			return "Meta reports a problem";
		case "PENDING_BILLING_INFO":
			return "Add a payment method in Meta";
		case "CAMPAIGN_PAUSED":
		case "ADSET_PAUSED":
		case "PAUSED":
			return null;
		default:
			return null;
	}
}

function BoostsPanel({ orgId, data }: { orgId: string; data: Data }) {
	const queryClient = useQueryClient();
	const boosts = useQuery({
		queryKey: ["boosts", orgId],
		queryFn: () => fetchBoosts({ data: { orgId } }),
	});
	const refetch = () => {
		queryClient.invalidateQueries({ queryKey: ["boosts", orgId] });
		queryClient.invalidateQueries({ queryKey: ["ads", orgId] });
	};
	const act = useMutation({
		mutationFn: async (input: {
			boostId: string;
			action: "launch" | "discard" | "pause" | "resume";
		}): Promise<unknown> => {
			const ids = { orgId, boostId: input.boostId };
			switch (input.action) {
				case "launch":
					return launchProposedBoost({ data: ids });
				case "discard":
					return discardBoost({ data: ids });
				case "pause":
					return pauseBoost({ data: { ...ids, running: false } });
				case "resume":
					return pauseBoost({ data: { ...ids, running: true } });
			}
		},
		onSettled: refetch,
	});
	const list = boosts.data?.boosts ?? [];
	const currency = data.account?.currency ?? "USD";

	return (
		<Panel
			title="Boosts"
			description="Posts promoted from Post Brain, paid from your own ad account. Spend updates daily."
			actions={
				data.canEdit ? (
					<Button asChild size="sm">
						<Link to="/ads/$orgId/boost" params={{ orgId }}>
							<Rocket aria-hidden /> Boost a post
						</Link>
					</Button>
				) : null
			}
		>
			<div className="space-y-brand-4">
				<BoostCap orgId={orgId} data={data} />
				{list.length === 0 ? (
					<p className="type-caption text-muted-foreground">No boosts yet.</p>
				) : (
					<ul className="space-y-2">
						{list.map((boost) => {
							const style = BOOST_STATUS[boost.status] ?? BOOST_STATUS.finished;
							const note =
								boost.status === "active"
									? platformNote(boost.platformStatus)
									: null;
							const busy = act.isPending && act.variables?.boostId === boost.id;
							return (
								<li key={boost.id} className="space-y-2 rounded-lg border p-3">
									<div className="flex flex-wrap items-center gap-2">
										<span
											className={cn(
												"rounded-full px-2.5 py-0.5 text-xs font-bold",
												style?.className,
											)}
										>
											{style?.label}
										</span>
										{note ? (
											<span className="type-caption text-muted-foreground">
												{note}
											</span>
										) : null}
										<span className="ml-auto type-caption text-muted-foreground">
											{boost.postTarget === "instagram"
												? "Instagram post"
												: "Facebook post"}{" "}
											·{" "}
											{new Date(boost.startsAt).toLocaleDateString(undefined, {
												day: "numeric",
												month: "short",
											})}
											–
											{new Date(boost.endsAt).toLocaleDateString(undefined, {
												day: "numeric",
												month: "short",
											})}
										</span>
									</div>
									<p className="line-clamp-2 text-sm">{boost.text}</p>
									<p className="type-caption text-muted-foreground tabular-nums">
										{formatMoney(boost.dailyBudget, boost.currency)} a day · at
										most {formatMoney(boost.maxSpend, boost.currency)}
										{boost.spent > 0
											? ` · spent ${formatMoney(boost.spent, boost.currency)} · ${count(boost.impressions)} views · ${count(boost.clicks)} clicks`
											: ""}
									</p>
									{boost.error && boost.status !== "finished" ? (
										<p className="type-caption text-destructive">
											{boost.error}
										</p>
									) : null}
									<div className="flex flex-wrap gap-2">
										{(boost.status === "proposed" ||
											boost.status === "failed") &&
										boosts.data?.canLaunch ? (
											<>
												<Button
													size="sm"
													disabled={busy}
													onClick={() =>
														act.mutate({ boostId: boost.id, action: "launch" })
													}
												>
													<Rocket aria-hidden />
													{boost.status === "failed" ? "Try again" : "Launch"}
												</Button>
												<Button
													size="sm"
													variant="ghost"
													disabled={busy}
													onClick={() =>
														act.mutate({ boostId: boost.id, action: "discard" })
													}
												>
													Discard
												</Button>
											</>
										) : null}
										{boost.status === "active" && boosts.data?.canEdit ? (
											<Button
												size="sm"
												variant="outline"
												disabled={busy}
												onClick={() =>
													act.mutate({ boostId: boost.id, action: "pause" })
												}
											>
												<Pause aria-hidden /> Pause
											</Button>
										) : null}
										{boost.status === "paused" && boosts.data?.canLaunch ? (
											<Button
												size="sm"
												variant="outline"
												disabled={busy}
												onClick={() =>
													act.mutate({ boostId: boost.id, action: "resume" })
												}
											>
												<Play aria-hidden /> Resume
											</Button>
										) : null}
									</div>
								</li>
							);
						})}
					</ul>
				)}
				{act.error ? (
					<p className="type-caption text-destructive" role="alert">
						{act.error.message}
					</p>
				) : null}
				<p className="type-caption text-muted-foreground">
					Amounts are in {currency}. Meta bills the payment method on your ad
					account.
				</p>
			</div>
		</Panel>
	);
}

/** The owner's monthly limit on boosting. */
function BoostCap({ orgId, data }: { orgId: string; data: Data }) {
	const refetch = useRefetch(orgId);
	const current = data.settings.boostCap;
	const [value, setValue] = useState(current ? String(current) : "");
	const save = useMutation({
		mutationFn: () =>
			saveBoostCap({
				data: {
					orgId,
					boostCap: value ? Math.round(Number(value)) || null : null,
				},
			}),
		onSuccess: refetch,
	});
	const currency = data.account?.currency ?? "";
	if (!data.canManage) {
		return (
			<p className="type-caption text-muted-foreground">
				Boost limit:{" "}
				{current
					? `${formatMoney(current, currency, 0)} a month, set by the owner.`
					: "not set yet. The owner sets it before anything can be boosted."}
			</p>
		);
	}
	return (
		<form
			className="flex flex-wrap items-end gap-3"
			onSubmit={(event) => {
				event.preventDefault();
				save.mutate();
			}}
		>
			<div className="space-y-1.5">
				<label htmlFor="boost-cap" className="block text-sm font-medium">
					Boost limit per month ({currency})
				</label>
				<Input
					id="boost-cap"
					inputMode="numeric"
					className="w-40"
					placeholder="Not set"
					value={value}
					onChange={(event) =>
						setValue(event.target.value.replace(/[^\d]/g, ""))
					}
				/>
			</div>
			<Button
				type="submit"
				variant="outline"
				disabled={save.isPending || value === (current ? String(current) : "")}
			>
				{save.isPending ? "Saving…" : "Save limit"}
			</Button>
			<SaveStatus success={save.isSuccess} error={save.error} />
			<p className="w-full type-caption text-muted-foreground">
				Boosts launched in a month never add up to more than this. Leave empty
				to switch boosting off.
			</p>
		</form>
	);
}
