import {
	LANGUAGES,
	PROMO_ASPECT_RATIOS,
	PROMO_DURATIONS,
	PROMO_KIND_LABELS,
	PROMO_KINDS,
	PROMO_VOICE_LANGUAGES,
	type PromoAspectRatio,
	type PromoDuration,
	type PromoKind,
	type PromoVoiceLanguage,
	promoCreditCost,
	VIDEO_ASPECT_RATIOS,
	voiceoverWordLimit,
} from "@et/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	notFound,
	useNavigate,
} from "@tanstack/react-router";
import { ArrowLeft, Download, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { AttachToPost } from "#/components/attach-to-post";
import { CreditsBadge } from "#/components/credits-badge";
import { EmptyState, Page, PageHeader, Panel } from "#/components/page";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Label } from "#/components/ui/label";
import { Textarea } from "#/components/ui/textarea";
import { organizationsQuery } from "#/lib/queries";
import {
	deleteProduct,
	fetchProduct,
	fetchVoices,
	startGeneration,
} from "#/server/marketing/studio";

export const Route = createFileRoute("/_authed/marketing/$orgId/$productId")({
	loader: async ({ params }) => {
		const result = await fetchProduct({
			data: { orgId: params.orgId, productId: params.productId },
		});
		if (!result.found) throw notFound();
		return result;
	},
	component: ProductPage,
});

type ProductData = Awaited<ReturnType<typeof fetchProduct>> & { found: true };
type Promo = ProductData["generations"][number];

const FINISHED = new Set(["completed", "failed"]);

/** How often to look again while something is still being made. */
const POLL_MS = 5000;

function ProductPage() {
	const { orgId, productId } = Route.useParams();
	const queryKey = ["marketing-product", orgId, productId];
	const product = useQuery({
		queryKey,
		queryFn: async () => {
			const result = await fetchProduct({ data: { orgId, productId } });
			if (!result.found) throw new Error("Not found.");
			return result;
		},
		initialData: Route.useLoaderData(),
		refetchInterval: (query) =>
			query.state.data?.generations.some((g) => !FINISHED.has(g.status))
				? POLL_MS
				: false,
	});
	const data = product.data;
	const [script, setScript] = useState("");

	return (
		<Page width="wide">
			<div>
				<Button asChild variant="ghost" size="sm" className="-ml-2.5">
					<Link to="/marketing/$orgId" params={{ orgId }}>
						<ArrowLeft aria-hidden /> All products
					</Link>
				</Button>
			</div>

			<PageHeader
				kicker="Marketing Studio"
				title={data.product.name}
				description={data.product.notes || undefined}
				actions={<CreditsBadge credits={data.credits} />}
			/>

			<ul className="flex gap-2 overflow-x-auto pb-1">
				{data.product.photoIds.map((photoId) => (
					<li key={photoId} className="shrink-0">
						<img
							src={`/api/marketing/photo/${productId}/${photoId}`}
							alt={data.product.name}
							className="size-24 rounded-md border bg-muted object-cover sm:size-28"
						/>
					</li>
				))}
			</ul>

			<div
				className={`grid gap-brand-6 ${data.canEdit ? "lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]" : ""}`}
			>
				{data.canEdit ? (
					<div className="space-y-brand-6">
						<CreatePromo
							orgId={orgId}
							productId={productId}
							remaining={data.credits?.remaining ?? 0}
							providerReady={data.providerReady}
							voiceReady={data.voiceReady}
							script={script}
							onScriptChange={setScript}
						/>
						<DeleteProduct orgId={orgId} productId={productId} />
					</div>
				) : null}

				<section className="min-w-0 space-y-brand-4">
					<div className="flex items-center justify-between gap-2">
						<h2 className="type-title">Promos</h2>
						{data.generations.length > 0 ? (
							<span className="type-caption text-muted-foreground">
								{data.generations.length} made
							</span>
						) : null}
					</div>
					{data.generations.length === 0 ? (
						<EmptyState icon={Sparkles} title="Nothing made yet">
							{data.canEdit
								? "Pick what to make and press Make it. Your first promo appears here."
								: "Promos made from this product appear here."}
						</EmptyState>
					) : (
						<ul
							className={`grid gap-brand-4 md:grid-cols-2 ${data.canEdit ? "" : "xl:grid-cols-3"}`}
						>
							{data.generations.map((promo) => (
								<PromoCard
									key={promo.id}
									promo={promo}
									productName={data.product.name}
									attachOrgId={data.canEdit ? orgId : undefined}
									onReuseScript={
										data.canEdit
											? (text) => {
													setScript(text);
													window.scrollTo({ top: 0, behavior: "smooth" });
												}
											: undefined
									}
								/>
							))}
						</ul>
					)}
				</section>
			</div>
		</Page>
	);
}

/** A row of mutually exclusive choices, like the admin console's toggles. */
function Choice<T extends string | number>({
	label,
	options,
	value,
	onChange,
	render = String,
}: {
	label: string;
	options: readonly T[];
	value: T;
	onChange: (value: T) => void;
	render?: (value: T) => string;
}) {
	return (
		<div className="space-y-1.5">
			<p className="text-sm font-medium" aria-hidden>
				{label}
			</p>
			<fieldset className="flex flex-wrap gap-1 rounded-md bg-muted p-1">
				<legend className="sr-only">{label}</legend>
				{options.map((option) => (
					<button
						key={String(option)}
						type="button"
						aria-pressed={option === value}
						onClick={() => onChange(option)}
						className={`h-8 flex-1 rounded-sm px-3 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 ${
							option === value
								? "bg-card text-foreground shadow-sm"
								: "text-muted-foreground hover:text-foreground"
						}`}
					>
						{render(option)}
					</button>
				))}
			</fieldset>
		</div>
	);
}

function CreatePromo({
	orgId,
	productId,
	remaining,
	providerReady,
	voiceReady,
	script,
	onScriptChange,
}: {
	orgId: string;
	productId: string;
	remaining: number;
	providerReady: boolean;
	voiceReady: Record<PromoVoiceLanguage, boolean>;
	script: string;
	onScriptChange: (script: string) => void;
}) {
	const queryClient = useQueryClient();
	const [kind, setKind] = useState<PromoKind>("image");
	const [aspect, setAspect] = useState<PromoAspectRatio>("4:5");
	const [duration, setDuration] = useState<PromoDuration>(8);
	const [voiceId, setVoiceId] = useState("");
	const [language, setLanguage] = useState<PromoVoiceLanguage>("en");
	// Only languages whose voice service is set up are offered.
	const languages = PROMO_VOICE_LANGUAGES.filter(
		(code) => code === "en" || voiceReady[code],
	);
	const [notes, setNotes] = useState("");

	const isVideo = kind !== "image";
	const aspectOptions: readonly PromoAspectRatio[] = isVideo
		? VIDEO_ASPECT_RATIOS
		: PROMO_ASPECT_RATIOS;
	// Switching to video from an image-only shape lands on vertical video.
	const aspectRatio = aspectOptions.includes(aspect) ? aspect : "9:16";
	const cost = promoCreditCost(kind, duration);

	const voices = useQuery({
		queryKey: ["marketing-voices", orgId, language],
		queryFn: () => fetchVoices({ data: { orgId, language } }),
		enabled: kind === "video_voice" && voiceReady[language],
		staleTime: 60 * 60 * 1000,
	});

	const start = useMutation({
		mutationFn: () =>
			startGeneration({
				data: {
					orgId,
					productId,
					kind,
					aspectRatio,
					durationSecs: isVideo ? duration : undefined,
					voiceId: kind === "video_voice" && voiceId ? voiceId : undefined,
					language: kind === "video_voice" ? language : undefined,
					notes: notes.trim() || undefined,
					script:
						kind === "video_voice" && script.trim() ? script.trim() : undefined,
				},
			}),
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ["marketing-product", orgId, productId],
			});
			// Credits were spent: the sidebar and the studio show the balance.
			queryClient.invalidateQueries({ queryKey: organizationsQuery.queryKey });
			queryClient.invalidateQueries({ queryKey: ["marketing-home", orgId] });
		},
	});

	return (
		<Panel
			title="Create a promo"
			description="Each promo spends credits from this month's allowance."
		>
			{providerReady ? null : (
				<p className="mb-brand-4 rounded-md bg-destructive/10 p-3 type-caption text-destructive">
					Promo generation is not switched on yet. Check back soon.
				</p>
			)}

			<form
				className="space-y-brand-6"
				onSubmit={(event) => {
					event.preventDefault();
					start.mutate();
				}}
			>
				<Choice
					label="What to make"
					options={PROMO_KINDS}
					value={kind}
					onChange={setKind}
					render={(k) => PROMO_KIND_LABELS[k]}
				/>
				<Choice
					label="Shape"
					options={aspectOptions}
					value={aspectRatio}
					onChange={setAspect}
				/>
				{isVideo ? (
					<Choice
						label="Length"
						options={PROMO_DURATIONS}
						value={duration}
						onChange={setDuration}
						render={(s) => `${s}s`}
					/>
				) : null}

				{kind === "video_voice" ? (
					<div className="grid gap-brand-4 rounded-md border border-dashed p-3">
						<p className="type-caption text-muted-foreground">
							The video speaks your voiceover in the voice you pick, and you
							also get the voiceover on its own as an MP3.
						</p>
						{languages.length > 1 ? (
							<div>
								<Choice
									label="Voiceover language"
									options={languages}
									value={language}
									onChange={(code) => {
										setLanguage(code);
										// Voices belong to one language's service.
										setVoiceId("");
									}}
									render={(code) => LANGUAGES[code].label}
								/>
							</div>
						) : null}
						<div className="space-y-2">
							<Label htmlFor="promo-voice">Voice</Label>
							<select
								id="promo-voice"
								className="h-9 w-full rounded-md border border-input bg-card px-3 type-caption"
								value={voiceId}
								onChange={(event) => setVoiceId(event.target.value)}
							>
								<option value="">
									{language === "am"
										? "Mekdes — female (default)"
										: "Our default narrator"}
								</option>
								{(voices.data ?? []).map((voice) => (
									<option key={voice.id} value={voice.id}>
										{voice.name}
										{voice.description ? ` — ${voice.description}` : ""}
									</option>
								))}
							</select>
							{voices.isError ? (
								<p className="type-caption text-destructive">
									Could not load voices; the default narrator will be used.
								</p>
							) : null}
						</div>
						<div className="space-y-2">
							<Label htmlFor="promo-script">Voiceover (optional)</Label>
							<Textarea
								id="promo-script"
								rows={3}
								maxLength={600}
								value={script}
								placeholder={
									language === "am"
										? "ባዶ ይተዉት፣ እኛ እንጽፍልዎታለን።"
										: "Leave empty and we write it for you."
								}
								onChange={(event) => onScriptChange(event.target.value)}
							/>
							<p className="type-caption text-muted-foreground">
								About {voiceoverWordLimit(language, duration)} words fit in{" "}
								{duration} seconds.
							</p>
						</div>
					</div>
				) : null}

				<div className="space-y-2">
					<Label htmlFor="promo-notes">Direction (optional)</Label>
					<Textarea
						id="promo-notes"
						rows={2}
						maxLength={500}
						value={notes}
						placeholder="On a café table in morning light. Mention free delivery this week."
						onChange={(event) => setNotes(event.target.value)}
					/>
				</div>

				<div className="flex flex-wrap items-center gap-brand-4">
					<Button
						type="submit"
						disabled={start.isPending || !providerReady || cost > remaining}
					>
						<Sparkles aria-hidden />
						{start.isPending
							? "Making it…"
							: `Make it · ${cost} credit${cost === 1 ? "" : "s"}`}
					</Button>
					{cost > remaining ? (
						<span className="type-caption text-muted-foreground">
							Not enough credits left this month.
						</span>
					) : null}
					{start.isError ? (
						<span className="type-caption text-destructive">
							{start.error.message}
						</span>
					) : null}
					{start.isPending ? (
						<span className="type-caption text-muted-foreground">
							Studying the photos and writing the brief — up to a minute.
						</span>
					) : null}
					{start.isSuccess && !start.isPending ? (
						<span className="type-caption text-primary">
							{kind === "image"
								? "Done — see it below."
								: "Rendering — the video appears below in a few minutes."}
						</span>
					) : null}
				</div>
			</form>
		</Panel>
	);
}

function stepLabel(promo: Promo): string {
	switch (promo.status) {
		case "queued":
			return "Queued";
		case "briefing":
			return "Studying the product and writing the brief";
		case "voicing":
			return "Recording the voiceover";
		case "rendering":
			return promo.kind === "image"
				? "Rendering the image"
				: "Rendering the video";
		case "storing":
			return "Saving";
		case "completed":
			return "Ready";
		case "failed":
			return "Failed";
	}
}

function PromoCard({
	promo,
	productName,
	attachOrgId,
	onReuseScript,
}: {
	promo: Promo;
	productName: string;
	/** Set when the viewer may put this promo on a post. */
	attachOrgId?: string;
	onReuseScript?: (script: string) => void;
}) {
	const src = `/api/marketing/output/${promo.id}`;
	const isVideo = promo.outputMime?.startsWith("video/");

	return (
		<li className="flex flex-col gap-3 rounded-lg border bg-card p-3">
			<div className="flex flex-wrap items-center justify-between gap-2 type-caption">
				<span className="flex flex-wrap items-center gap-1.5">
					<Badge
						variant={
							promo.status === "failed"
								? "destructive"
								: promo.status === "completed"
									? "secondary"
									: "outline"
						}
					>
						{PROMO_KIND_LABELS[promo.kind]}
					</Badge>
					<span className="text-muted-foreground">
						{promo.settings.aspectRatio}
						{promo.settings.durationSecs
							? ` · ${promo.settings.durationSecs}s`
							: ""}
					</span>
				</span>
				<span className="text-muted-foreground">
					{new Date(promo.createdAt).toLocaleString()}
				</span>
			</div>

			{promo.status === "completed" ? (
				isVideo ? (
					// biome-ignore lint/a11y/useMediaCaption: generated promo; the voiceover script is shown below.
					<video
						src={src}
						poster={promo.hasOpeningFrame ? `${src}?file=hero` : undefined}
						controls
						playsInline
						preload="metadata"
						className="max-h-[32rem] w-full rounded-md bg-muted"
					/>
				) : (
					<img
						src={src}
						alt={`Promo for ${productName}`}
						loading="lazy"
						className="max-h-[32rem] w-full rounded-md bg-muted object-contain"
					/>
				)
			) : promo.hasOpeningFrame && promo.status !== "failed" ? (
				// While the video renders, show the frame it will open on.
				<figure className="relative">
					<img
						src={`${src}?file=hero`}
						alt={`Opening frame for ${productName}`}
						className="max-h-[32rem] w-full rounded-md bg-muted object-contain"
					/>
					<figcaption
						className="absolute inset-x-0 bottom-0 rounded-b-md bg-background/80 p-2 text-center type-caption"
						aria-live="polite"
					>
						<span className="animate-pulse">
							Opening frame ready · {stepLabel(promo)}…
						</span>
					</figcaption>
				</figure>
			) : (
				<div
					className="flex aspect-video items-center justify-center rounded-md bg-muted p-brand-4 text-center type-caption"
					aria-live="polite"
				>
					{promo.status === "failed" ? (
						<span className="text-destructive">
							{promo.error ?? "This promo could not be made."}
						</span>
					) : (
						<span className="animate-pulse text-muted-foreground">
							{stepLabel(promo)}…
						</span>
					)}
				</div>
			)}

			{promo.hasVoiceover ? (
				<figure className="space-y-1">
					<figcaption className="type-caption text-muted-foreground">
						Voiceover (MP3)
					</figcaption>
					{/* biome-ignore lint/a11y/useMediaCaption: the script is shown below. */}
					<audio
						src={`${src}?file=voiceover`}
						controls
						preload="none"
						className="w-full"
					/>
				</figure>
			) : null}

			{promo.voiceoverScript ? (
				<blockquote className="border-l-2 pl-brand-4 type-caption text-muted-foreground">
					{promo.voiceoverScript}
				</blockquote>
			) : null}

			<div className="mt-auto flex flex-wrap items-center gap-2 border-t pt-3">
				{promo.status === "completed" ? (
					<Button asChild size="sm" variant="secondary">
						<a href={`${src}?download=1`}>
							<Download className="size-4" aria-hidden /> Download
						</a>
					</Button>
				) : null}
				{promo.status === "completed" && attachOrgId ? (
					<AttachToPost orgId={attachOrgId} generationId={promo.id} />
				) : null}
				{promo.hasVoiceover ? (
					<Button asChild size="sm" variant="outline">
						<a href={`${src}?file=voiceover&download=1`}>
							<Download className="size-4" aria-hidden /> Voiceover
						</a>
					</Button>
				) : null}
				{promo.voiceoverScript && onReuseScript ? (
					<Button
						size="sm"
						variant="outline"
						onClick={() => onReuseScript(promo.voiceoverScript ?? "")}
					>
						Edit this voiceover
					</Button>
				) : null}
				<span className="ml-auto type-caption text-muted-foreground">
					{promo.status === "failed"
						? "credits returned"
						: `${promo.credits} credit${promo.credits === 1 ? "" : "s"}`}
				</span>
			</div>
		</li>
	);
}

function DeleteProduct({
	orgId,
	productId,
}: {
	orgId: string;
	productId: string;
}) {
	const navigate = useNavigate();
	const remove = useMutation({
		mutationFn: () => deleteProduct({ data: { orgId, productId } }),
		onSuccess: () => navigate({ to: "/marketing/$orgId", params: { orgId } }),
	});

	return (
		<section className="rounded-lg border border-destructive/30 p-brand-4">
			<p className="text-sm font-medium">Delete this product</p>
			<p className="mb-3 type-caption text-muted-foreground">
				Removes its photos and every promo made from it.
			</p>
			<Button
				variant="outline"
				size="sm"
				className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
				disabled={remove.isPending}
				onClick={() => {
					if (
						window.confirm(
							"Delete this product, its photos and every promo made from it?",
						)
					) {
						remove.mutate();
					}
				}}
			>
				<Trash2 aria-hidden /> Delete product
			</Button>
			{remove.isError ? (
				<p className="mt-2 type-caption text-destructive">
					{remove.error.message}
				</p>
			) : null}
		</section>
	);
}
