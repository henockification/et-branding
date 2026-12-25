import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import {
	AlertTriangle,
	ArrowLeft,
	Lightbulb,
	Rocket,
	Sparkles,
	X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { EmptyState, Page, PageHeader, Panel } from "#/components/page";
import { SocialLogo } from "#/components/social-logo";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { sliceLabel } from "#/lib/ad-labels";
import {
	BOOST_MAX_DAYS,
	BOOST_MIN_DAYS,
	BOOST_OBJECTIVES,
	type BoostAudience,
	type BoostObjective,
	boostAudienceSchema,
	boostMaxSpend,
} from "#/lib/boost";
import {
	audienceNotes,
	estimateResults,
	type SmartTable,
} from "#/lib/boost-smart";
import {
	createBoost,
	fetchBoostForm,
	suggestBoostAudience,
} from "#/server/ads/boost-web";

export const Route = createFileRoute("/_authed/ads/$orgId_/boost")({
	component: Boost,
});

type Form = Awaited<ReturnType<typeof fetchBoostForm>>;
type Post = Form["posts"][number];
type Suggestion = Awaited<ReturnType<typeof suggestBoostAudience>>;

/** A rounded count that doesn't pretend to precision. */
function about(value: number): string {
	if (value < 100) return Math.max(1, Math.round(value)).toLocaleString("en");
	const digits = 10 ** (Math.floor(Math.log10(value)) - 1);
	return (Math.round(value / digits) * digits).toLocaleString("en");
}

function resultWords(table: SmartTable, low: number, high: number): string {
	if (table.unit === "1,000 views") {
		return `about ${about(low * 1000)}–${about(high * 1000)} views`;
	}
	return `about ${about(low)}–${about(high)} likes, comments and shares`;
}

function sourceWords(
	source: NonNullable<Suggestion["source"]>,
	table: SmartTable,
): string {
	const months = `${source.months} ${source.months === 1 ? "month" : "months"}`;
	const campaigns = `${source.campaigns} ${source.campaigns === 1 ? "campaign" : "campaigns"}`;
	const aim =
		table.unit === "1,000 views" ? "reaching people" : "likes and comments";
	return source.sameAim
		? `Costs from ${months} of your ads: ${campaigns} that also aimed for ${aim}.`
		: `Costs from ${months} of your ads, all ${campaigns}: too few aimed for ${aim} to compare on their own.`;
}

function costWords(table: SmartTable, cost: number): string {
	return `${money(cost, table.currency)} per ${table.unit}`;
}

function money(value: number, currency: string): string {
	try {
		return new Intl.NumberFormat("en", {
			style: "currency",
			currency,
			maximumFractionDigits: 2,
		}).format(value);
	} catch {
		return `${value.toLocaleString("en")} ${currency}`;
	}
}

function Boost() {
	const { orgId } = Route.useParams();
	const query = useQuery({
		queryKey: ["boost-form", orgId],
		queryFn: () => fetchBoostForm({ data: { orgId } }),
	});

	return (
		<Page width="default">
			<Link
				to="/ads/$orgId"
				params={{ orgId }}
				className="inline-flex items-center gap-1 type-caption no-underline"
			>
				<ArrowLeft className="size-4" aria-hidden /> Ads
			</Link>
			<PageHeader
				icon={Rocket}
				kicker="Ads Insights"
				title="Boost a post"
				description="Show a post you already published to more people. Your ad account pays Meta directly; Post Brain never charges you for ads."
			/>
			{query.isPending ? (
				<p className="text-muted-foreground">Loading…</p>
			) : query.isError ? (
				<p className="text-destructive">{query.error.message}</p>
			) : query.data ? (
				<Setup orgId={orgId} form={query.data} />
			) : null}
		</Page>
	);
}

function Setup({ orgId, form }: { orgId: string; form: Form }) {
	if (!form.enabled) {
		return (
			<EmptyState icon={Rocket} title="Boosting is almost ready">
				Running ads from Post Brain is being switched on. Until then, boost from
				Meta Ads Manager.
			</EmptyState>
		);
	}
	if (!form.account) {
		return (
			<EmptyState icon={Rocket} title="Connect your ad account first">
				Connect the Meta ad account on the Ads page.
			</EmptyState>
		);
	}
	if (form.posts.length === 0) {
		return (
			<EmptyState icon={Rocket} title="Nothing published yet">
				Posts Post Brain publishes to Facebook or Instagram can be boosted from
				here.
			</EmptyState>
		);
	}
	if (!form.cap) {
		return (
			<EmptyState icon={Rocket} title="Set a monthly boost limit first">
				{form.canLaunch
					? "On the Ads page, under “Boost limit”, set the most boosts may add up to in a month. Post Brain never goes past it."
					: "The workspace owner sets the most boosts may cost in a month, on the Ads page."}
			</EmptyState>
		);
	}
	return <BoostForm orgId={orgId} form={form} cap={form.cap} />;
}

function BoostForm({
	orgId,
	form,
	cap,
}: {
	orgId: string;
	form: Form;
	cap: number;
}) {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const currency = form.account?.currency ?? "USD";
	const [post, setPost] = useState<Post | null>(form.posts[0] ?? null);
	const [objective, setObjective] = useState<BoostObjective>("engagement");
	const [daily, setDaily] = useState("");
	const [days, setDays] = useState("7");
	const [audience, setAudience] = useState<BoostAudience>(() =>
		strip(form.suggested[form.posts[0]?.target ?? "facebook"]),
	);
	const [country, setCountry] = useState("");
	const [area, setArea] = useState("");
	// Once someone changes the audience, a late suggestion doesn't undo it.
	const [edited, setEdited] = useState(false);
	const edit = (change: (a: BoostAudience) => BoostAudience) => {
		setEdited(true);
		setAudience(change);
	};

	const smart = useQuery({
		queryKey: [
			"boost-audience",
			orgId,
			post?.contentItemId,
			post?.target,
			objective,
		],
		queryFn: () => {
			if (!post) throw new Error("Pick a post.");
			return suggestBoostAudience({
				data: {
					orgId,
					contentItemId: post.contentItemId,
					postTarget: post.target,
					objective,
				},
			});
		},
		enabled: Boolean(post),
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
	});
	const suggestion: Suggestion | undefined = smart.data;
	useEffect(() => {
		if (suggestion && !edited) setAudience(suggestion.audience);
	}, [suggestion, edited]);

	const pickPost = (next: Post) => {
		setPost(next);
		setEdited(false);
		setAudience(strip(form.suggested[next.target]));
	};
	const pickObjective = (next: BoostObjective) => {
		setObjective(next);
		setEdited(false);
	};

	const dailyBudget = Number(daily) || 0;
	const dayCount = Math.min(
		BOOST_MAX_DAYS,
		Math.max(BOOST_MIN_DAYS, Number(days) || BOOST_MIN_DAYS),
	);
	const max = boostMaxSpend(dailyBudget, dayCount);
	const left = Math.max(0, cap - form.committed);
	const parsed = boostAudienceSchema.safeParse(audience);
	const problem = !post
		? "Pick a post."
		: dailyBudget <= 0
			? "Enter a daily budget."
			: max > left
				? `That's more than the ${money(left, currency)} left in this month's boost limit.`
				: !parsed.success
					? (parsed.error.issues[0]?.message ?? "Check the audience.")
					: null;

	const submit = useMutation({
		mutationFn: () => {
			if (!post) throw new Error("Pick a post.");
			return createBoost({
				data: {
					orgId,
					contentItemId: post.contentItemId,
					postTarget: post.target,
					objective,
					dailyBudget,
					days: dayCount,
					audience,
				},
			});
		},
		onSuccess: async (result) => {
			await queryClient.invalidateQueries({ queryKey: ["boosts", orgId] });
			if (!result.error) navigate({ to: "/ads/$orgId", params: { orgId } });
		},
	});

	const toggle = <T,>(list: T[], value: T) =>
		list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

	return (
		<form
			className="space-y-brand-6"
			onSubmit={(event) => {
				event.preventDefault();
				if (!problem) submit.mutate();
			}}
		>
			<Panel title="1. The post">
				<ul className="max-h-80 space-y-2 overflow-y-auto">
					{form.posts.map((p) => {
						const active =
							post?.contentItemId === p.contentItemId &&
							post.target === p.target;
						return (
							<li key={`${p.contentItemId}-${p.target}`}>
								<button
									type="button"
									onClick={() => pickPost(p)}
									className={cn(
										"flex w-full items-start gap-3 rounded-lg border p-3 text-left",
										active
											? "border-brand ring-1 ring-brand"
											: "hover:border-foreground/30",
									)}
								>
									<SocialLogo network={p.target} size={20} />
									<span className="min-w-0 flex-1">
										<span className="line-clamp-2 text-sm">{p.text}</span>
										<span className="type-caption text-muted-foreground">
											{p.publishedAt
												? new Date(p.publishedAt).toLocaleDateString(
														undefined,
														{
															day: "numeric",
															month: "short",
														},
													)
												: ""}
										</span>
									</span>
								</button>
							</li>
						);
					})}
				</ul>
			</Panel>

			<Panel title="2. What you want">
				<div className="grid gap-2 sm:grid-cols-2">
					{(Object.keys(BOOST_OBJECTIVES) as BoostObjective[]).map((key) => (
						<label
							key={key}
							className={cn(
								"flex cursor-pointer flex-col gap-0.5 rounded-lg border p-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
								objective === key
									? "border-brand ring-1 ring-brand"
									: "hover:border-foreground/30",
							)}
						>
							<input
								type="radio"
								name="objective"
								className="sr-only"
								checked={objective === key}
								onChange={() => pickObjective(key)}
							/>
							<span className="font-medium">{BOOST_OBJECTIVES[key].label}</span>
							<span className="type-caption text-muted-foreground">
								{BOOST_OBJECTIVES[key].detail}
							</span>
						</label>
					))}
				</div>
			</Panel>

			<Panel
				title="3. Who sees it"
				description="Post Brain picks the people most likely to respond for the least money. Change anything."
			>
				<div className="space-y-brand-4">
					<SmartWhy
						pending={smart.isFetching}
						failed={smart.isError}
						suggestion={suggestion}
						edited={edited}
						onReset={() => {
							if (suggestion) {
								setAudience(suggestion.audience);
								setEdited(false);
							}
						}}
						onTest={() => setDays("3")}
					/>
					<div className="space-y-1.5">
						<p className="text-sm font-medium">Countries</p>
						<div className="flex flex-wrap items-center gap-2">
							{audience.countries.map((code) => (
								<span
									key={code}
									className="inline-flex items-center gap-1 rounded-full border bg-card py-0.5 pr-1 pl-2.5 text-sm"
								>
									{sliceLabel("country", code)}
									<button
										type="button"
										aria-label={`Remove ${sliceLabel("country", code)}`}
										className="rounded-full p-0.5 hover:bg-muted"
										onClick={() =>
											edit((a) => ({
												...a,
												countries: a.countries.filter((c) => c !== code),
											}))
										}
									>
										<X className="size-3.5" aria-hidden />
									</button>
								</span>
							))}
							<Input
								aria-label="Add a country by its two-letter code"
								placeholder="Add: ET, KE, US…"
								className="h-8 w-36"
								maxLength={2}
								value={country}
								onChange={(e) => setCountry(e.target.value.toUpperCase())}
								onKeyDown={(e) => {
									if (e.key !== "Enter") return;
									e.preventDefault();
									if (
										/^[A-Z]{2}$/.test(country) &&
										!audience.countries.includes(country)
									) {
										edit((a) => ({
											...a,
											countries: [...a.countries, country],
										}));
									}
									setCountry("");
								}}
							/>
						</div>
					</div>
					<div className="space-y-1.5">
						<p className="text-sm font-medium">Cities or areas (optional)</p>
						<div className="flex flex-wrap items-center gap-2">
							{audience.regions.map((name) => (
								<span
									key={name}
									className="inline-flex items-center gap-1 rounded-full border bg-card py-0.5 pr-1 pl-2.5 text-sm"
								>
									{name}
									<button
										type="button"
										aria-label={`Remove ${name}`}
										className="rounded-full p-0.5 hover:bg-muted"
										onClick={() =>
											edit((a) => ({
												...a,
												regions: a.regions.filter((r) => r !== name),
											}))
										}
									>
										<X className="size-3.5" aria-hidden />
									</button>
								</span>
							))}
							{audience.regions.length < 3 ? (
								<Input
									aria-label="Add a city or area"
									placeholder="Add: Addis Ababa…"
									className="h-8 w-44"
									maxLength={80}
									value={area}
									onChange={(e) => setArea(e.target.value)}
									onKeyDown={(e) => {
										if (e.key !== "Enter") return;
										e.preventDefault();
										const name = area.trim().replace(/\s+/g, " ");
										if (name.length >= 2 && !audience.regions.includes(name)) {
											edit((a) => ({ ...a, regions: [...a.regions, name] }));
										}
										setArea("");
									}}
								/>
							) : null}
						</div>
						<p className="type-caption text-muted-foreground">
							In a country with a city or area picked, the boost runs only
							there. Meta checks each name when the boost launches; one it can't
							find leaves the whole country in.
						</p>
					</div>
					<div className="flex flex-wrap gap-brand-6">
						<div className="space-y-1.5">
							<p className="text-sm font-medium">Ages</p>
							<div className="flex items-center gap-2">
								<Input
									type="number"
									aria-label="Youngest"
									min={18}
									max={65}
									className="w-20"
									value={audience.ageMin}
									onChange={(e) =>
										edit((a) => ({
											...a,
											ageMin: Number(e.target.value),
										}))
									}
								/>
								<span>to</span>
								<Input
									type="number"
									aria-label="Oldest (65 means 65 and over)"
									min={18}
									max={65}
									className="w-20"
									value={audience.ageMax}
									onChange={(e) =>
										edit((a) => ({
											...a,
											ageMax: Number(e.target.value),
										}))
									}
								/>
							</div>
						</div>
						<fieldset className="space-y-1.5">
							<legend className="text-sm font-medium">Gender</legend>
							<div className="flex gap-2">
								{(["all", "female", "male"] as const).map((g) => (
									<label
										key={g}
										className={cn(
											"inline-flex min-h-9 cursor-pointer items-center rounded-full border px-3 text-sm font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
											audience.genders === g
												? "border-transparent bg-foreground text-background"
												: "bg-card text-muted-foreground",
										)}
									>
										<input
											type="radio"
											name="genders"
											className="sr-only"
											checked={audience.genders === g}
											onChange={() => edit((a) => ({ ...a, genders: g }))}
										/>
										{g === "all"
											? "Everyone"
											: g === "female"
												? "Women"
												: "Men"}
									</label>
								))}
							</div>
						</fieldset>
						<fieldset className="space-y-1.5">
							<legend className="text-sm font-medium">Where</legend>
							<div className="flex gap-3">
								{(["facebook", "instagram"] as const).map((platform) => {
									const allowed =
										post?.target === "instagram"
											? platform === "instagram"
											: platform === "facebook" || form.instagramLinked;
									return (
										<label
											key={platform}
											className={cn(
												"flex items-center gap-2 text-sm",
												!allowed && "opacity-50",
											)}
										>
											<input
												type="checkbox"
												disabled={!allowed}
												checked={audience.platforms.includes(platform)}
												onChange={() =>
													edit((a) => ({
														...a,
														platforms: toggle(a.platforms, platform),
													}))
												}
											/>
											{platform === "facebook" ? "Facebook" : "Instagram"}
										</label>
									);
								})}
							</div>
						</fieldset>
					</div>
					<label className="flex items-start gap-2 text-sm">
						<input
							type="checkbox"
							className="mt-1"
							checked={audience.advantage}
							onChange={(e) =>
								edit((a) => ({ ...a, advantage: e.target.checked }))
							}
						/>
						<span>
							<span className="font-medium">Let Meta widen the audience</span>
							<span className="block type-caption text-muted-foreground">
								Meta may also show it to people outside these ages and gender
								when they're likely to respond; the youngest age is then at most
								25. Countries are always kept.
							</span>
						</span>
					</label>
					{suggestion ? (
						<Notes audience={audience} table={suggestion.table} />
					) : null}
				</div>
			</Panel>

			<Panel title="4. Budget">
				<div className="flex flex-wrap items-end gap-brand-4">
					<div className="space-y-1.5">
						<label htmlFor="daily" className="block text-sm font-medium">
							Per day ({currency})
						</label>
						<Input
							id="daily"
							inputMode="decimal"
							className="w-36"
							value={daily}
							onChange={(e) => setDaily(e.target.value.replace(/[^\d.]/g, ""))}
						/>
					</div>
					<div className="space-y-1.5">
						<label htmlFor="days" className="block text-sm font-medium">
							Days
						</label>
						<Input
							id="days"
							type="number"
							min={BOOST_MIN_DAYS}
							max={BOOST_MAX_DAYS}
							className="w-24"
							value={days}
							onChange={(e) => setDays(e.target.value)}
						/>
					</div>
				</div>
				<div className="mt-brand-4 rounded-lg bg-muted/60 p-brand-4 text-sm">
					<p>
						<span className="font-bold">At most {money(max, currency)}</span>{" "}
						over {dayCount} {dayCount === 1 ? "day" : "days"}, starting as soon
						as Meta approves the ad. It stops by itself after that. (Meta may
						spend a little more on a busy day and less on others.)
					</p>
					{suggestion && max > 0 ? (
						<EstimateLine
							audience={audience}
							table={suggestion.table}
							max={max}
						/>
					) : null}
					<p className="type-caption text-muted-foreground">
						Boost limit this month: {money(left, currency)} left of{" "}
						{money(cap, currency)}.
					</p>
				</div>
			</Panel>

			<div className="sticky bottom-0 z-10 -mx-brand-4 flex flex-wrap items-center gap-brand-4 border-t bg-background/90 px-brand-4 py-3 backdrop-blur-md sm:mx-0 sm:rounded-lg sm:border">
				<Button type="submit" disabled={Boolean(problem) || submit.isPending}>
					<Rocket aria-hidden />
					{submit.isPending
						? form.canLaunch
							? "Launching…"
							: "Sending…"
						: form.canLaunch
							? `Launch boost · up to ${money(max, currency)}`
							: "Send to the owner to launch"}
				</Button>
				<span className="type-caption text-muted-foreground">
					{submit.data?.error ? (
						<span className="text-destructive" role="alert">
							{submit.data.error}
						</span>
					) : submit.error ? (
						<span className="text-destructive" role="alert">
							{submit.error.message}
						</span>
					) : (
						problem
					)}
				</span>
			</div>
		</form>
	);
}

function SmartWhy({
	pending,
	failed,
	suggestion,
	edited,
	onReset,
	onTest,
}: {
	pending: boolean;
	failed: boolean;
	suggestion: Suggestion | undefined;
	edited: boolean;
	onReset: () => void;
	onTest: () => void;
}) {
	if (pending && !suggestion) {
		return (
			<p className="flex items-center gap-2 rounded-lg bg-muted/60 p-brand-4 text-sm text-muted-foreground">
				<Sparkles className="size-4 animate-pulse" aria-hidden />
				Post Brain is choosing who should see this, from your past ad results,
				your brand and the post…
			</p>
		);
	}
	if (failed || !suggestion) {
		return (
			<p className="rounded-lg bg-muted/60 p-brand-4 text-sm text-muted-foreground">
				Couldn't work out a tailored audience just now, so this is your latest
				plan's. Check it before launching.
			</p>
		);
	}
	const source =
		suggestion.basis === "results"
			? "From your past ad results"
			: suggestion.basis === "both"
				? "From your past ad results, your brand and this post"
				: suggestion.basis === "brand"
					? "From your brand profile and this post"
					: suggestion.basis === "plan"
						? "From your latest plan"
						: "A broad starting point";
	return (
		<div className="space-y-2 rounded-lg border border-brand/30 bg-brand/5 p-brand-4 text-sm">
			<p className="flex items-center gap-2 font-medium">
				<Sparkles className="size-4 text-brand" aria-hidden />
				Why this audience
				<span className="type-caption font-normal text-muted-foreground">
					· {source}
				</span>
			</p>
			{suggestion.why ? <p>{suggestion.why}</p> : null}
			{suggestion.evidence.length > 0 ? (
				<ul className="space-y-0.5">
					{suggestion.evidence.map((item) => (
						<li key={item.label} className="flex flex-wrap gap-x-2">
							<span className="font-medium">{item.label}</span>
							<span className="text-muted-foreground">
								{item.costPerResult === null
									? "no results yet"
									: costWords(suggestion.table, item.costPerResult)}
								{item.vsAverage !== null
									? item.vsAverage < 0.95
										? ` · ${Math.round((1 - item.vsAverage) * 100)}% cheaper than your average`
										: item.vsAverage > 1.05
											? ` · ${item.vsAverage.toFixed(1)}× your average`
											: " · about your average"
									: ""}
							</span>
						</li>
					))}
				</ul>
			) : null}
			{suggestion.source ? (
				<p className="type-caption text-muted-foreground">
					{sourceWords(suggestion.source, suggestion.table)}
				</p>
			) : null}
			{suggestion.thin ? (
				<p className="flex flex-wrap items-center gap-2 text-muted-foreground">
					<Lightbulb className="size-4" aria-hidden />
					There aren't many past ad results to go on yet, so Meta is left free
					to look further. A short test teaches Post Brain who responds.
					<Button type="button" size="sm" variant="outline" onClick={onTest}>
						Use a 3-day test
					</Button>
				</p>
			) : null}
			{edited ? (
				<Button type="button" size="sm" variant="ghost" onClick={onReset}>
					Go back to Post Brain's pick
				</Button>
			) : null}
		</div>
	);
}

function Notes({
	audience,
	table,
}: {
	audience: BoostAudience;
	table: SmartTable;
}) {
	const parsed = boostAudienceSchema.safeParse(audience);
	if (!parsed.success) return null;
	const notes = audienceNotes(parsed.data, table);
	if (notes.length === 0) return null;
	return (
		<ul className="space-y-1 text-sm" aria-live="polite">
			{notes.map((note) => (
				<li
					key={note.text}
					className={cn(
						"flex items-start gap-2",
						note.tone === "warning" ? "text-needs" : "",
					)}
				>
					{note.tone === "warning" ? (
						<AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
					) : (
						<Lightbulb className="mt-0.5 size-4 shrink-0" aria-hidden />
					)}
					{note.text}
				</li>
			))}
		</ul>
	);
}

function EstimateLine({
	audience,
	table,
	max,
}: {
	audience: BoostAudience;
	table: SmartTable;
	max: number;
}) {
	const estimate = estimateResults(audience, table, max);
	if (!estimate.ok) {
		return estimate.reason ? (
			<p className="type-caption text-muted-foreground">{estimate.reason}</p>
		) : null;
	}
	return (
		<p>
			At what people like these cost before (
			{costWords(table, estimate.costPerResult)}), that's{" "}
			<span className="font-bold">
				{resultWords(table, estimate.low, estimate.high)}
			</span>
			. A guide, not a promise.
		</p>
	);
}

function strip(suggestion: BoostAudience & { from: string }): BoostAudience {
	const { from: _from, ...audience } = suggestion;
	return audience;
}
