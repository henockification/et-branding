import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { cn } from "cn";
import {
	ArrowLeft,
	Check,
	CheckCircle2,
	Clock,
	ExternalLink,
	ImageIcon,
	Loader2,
	RefreshCw,
	Send,
	Sparkles,
	Upload,
	X,
	XCircle,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Page } from "#/components/page";
import { SOCIAL_NAMES, SocialLogo } from "#/components/social-logo";
import { Button } from "#/components/ui/button";
import { Textarea } from "#/components/ui/textarea";
import {
	COMPOSE_CHANNELS,
	fetchComposeOptions,
	groupPosts,
	saveWebPost,
	sendToTelegramNow,
	shareMedia,
	writeCaption,
} from "#/server/compose";
import { decideDraft } from "#/server/content-queue";
import { regeneratePostImage, removePostMedia } from "#/server/post-media";
import { publishPostNow } from "#/server/social/publish-web";

export const Route = createFileRoute("/_authed/content/$orgId_/new")({
	loader: async ({ params }) => {
		const options = await fetchComposeOptions({
			data: { orgId: params.orgId },
		}).catch(() => null);
		if (!options) throw notFound();
		return options;
	},
	component: NewPost,
});

type Channel = (typeof COMPOSE_CHANNELS)[number];
type When = "now" | "day";

/** What happened on one channel after the button was pressed. */
type Result = {
	channel: Channel;
	itemId: string;
	outcome: "posted" | "processing" | "scheduled" | "telegram" | "failed";
	detail?: string;
	permalink?: string | null;
};

function listNames(channels: Channel[]): string {
	const names = channels.map((c) => SOCIAL_NAMES[c]);
	if (names.length <= 1) return names.join("");
	return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

const MAX_BODY = 3000;
const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;

function addisDay(plusDays = 0): string {
	const shifted = new Date(Date.now() + ADDIS_OFFSET_MS);
	shifted.setUTCDate(shifted.getUTCDate() + plusDays);
	return shifted.toISOString().slice(0, 10);
}

function errorText(error: unknown): string {
	return error instanceof Error && error.message
		? error.message
		: "Something went wrong. Try again.";
}

/** Sends the file with progress; resolves when the server has stored it. */
function uploadFile(
	orgId: string,
	itemId: string,
	file: File,
	onProgress: (share: number) => void,
): Promise<void> {
	const kind = file.type.startsWith("video/") ? "video" : "image";
	return new Promise((resolve, reject) => {
		const request = new XMLHttpRequest();
		request.open(
			"POST",
			`/api/content/${kind}/${itemId}?orgId=${encodeURIComponent(orgId)}`,
		);
		request.setRequestHeader(
			"content-type",
			file.type || (kind === "video" ? "video/mp4" : "image/jpeg"),
		);
		request.setRequestHeader("x-filename", encodeURIComponent(file.name));
		request.upload.onprogress = (event) => {
			if (event.lengthComputable) onProgress(event.loaded / event.total);
		};
		request.onload = () => {
			if (request.status >= 200 && request.status < 300) return resolve();
			try {
				reject(
					new Error(
						(JSON.parse(request.responseText) as { error?: string }).error ??
							"Upload failed.",
					),
				);
			} catch {
				reject(new Error("Upload failed."));
			}
		};
		request.onerror = () =>
			reject(new Error("Upload failed. Check the connection and try again."));
		request.send(file);
	});
}

function NewPost() {
	const { orgId } = Route.useParams();
	const { canEdit, autoChannels, canWrite, canImagine } = Route.useLoaderData();
	const ids = useId();
	const fileInput = useRef<HTMLInputElement>(null);

	const [channels, setChannels] = useState<Channel[]>(() => {
		const auto = COMPOSE_CHANNELS.filter((c) => autoChannels.includes(c));
		return auto.length > 0 ? auto : ["facebook"];
	});
	// The first channel's post carries the file; the others share it.
	const channel: Channel = channels[0] ?? "facebook";
	const [thoughts, setThoughts] = useState("");
	const [body, setBody] = useState("");
	/** The caption as the writer made it, so a person's changes are learned. */
	const [drafted, setDrafted] = useState<string | null>(null);
	const [file, setFile] = useState<File | null>(null);
	const [preview, setPreview] = useState<string | null>(null);
	/** A picture made for this post; lives on the saved draft. */
	const [generated, setGenerated] = useState<string | null>(null);
	const autoPicked = channels.filter((c) => autoChannels.includes(c));
	const handPicked = channels.filter((c) => !autoChannels.includes(c));
	const [when, setWhen] = useState<When>("now");
	const [day, setDay] = useState(addisDay(1));
	const [step, setStep] = useState<string | null>(null);
	const [progress, setProgress] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);
	// Saved early when a picture is made, or before a failed upload; reused.
	const [savedId, setSavedId] = useState<string | null>(null);
	const [uploaded, setUploaded] = useState<File | null>(null);
	/** Posts saved for the other channels, reused if the button is pressed again. */
	const [others, setOthers] = useState<Partial<Record<Channel, string>>>({});
	const [results, setResults] = useState<Result[] | null>(null);

	useEffect(() => {
		if (!file) return setPreview(null);
		const url = URL.createObjectURL(file);
		setPreview(url);
		return () => URL.revokeObjectURL(url);
	}, [file]);

	const isVideo = file?.type.startsWith("video/") ?? false;
	const hasMedia = file !== null || generated !== null;
	const needsMedia = channels.find((c) => c === "instagram" || c === "tiktok");
	const missing =
		channels.length === 0
			? "Pick at least one place to post."
			: body.trim().length === 0
				? canWrite
					? "Write the caption, or let Post Brain write it."
					: "Write the caption."
				: needsMedia && !hasMedia
					? `${SOCIAL_NAMES[needsMedia]} needs a photo or a video.`
					: channels.includes("tiktok") && !isVideo
						? "TikTok needs a video."
						: when === "day" && day < addisDay()
							? "Pick today or a later day."
							: null;
	const busy = step !== null;
	const imageIdea = thoughts.trim() || body.trim();

	function pickFile(next: File | undefined) {
		setError(null);
		if (!next) return;
		if (!next.type.startsWith("image/") && !next.type.startsWith("video/")) {
			setError("Choose a photo or a video.");
			return;
		}
		// A photo upload would replace the made picture anyway; a video would
		// sit beside it, so take it off the draft now.
		if (generated && savedId) {
			void removePostMedia({
				data: { orgId, itemId: savedId, mediaId: generated },
			}).catch(() => {});
		}
		setGenerated(null);
		setFile(next);
	}

	/** Creates or updates the draft behind this form. */
	async function save(format: "text" | "image" | "video"): Promise<string> {
		const { itemId } = await saveWebPost({
			data: {
				orgId,
				itemId: savedId ?? undefined,
				channel,
				body: body.trim(),
				drafted: drafted ?? undefined,
				format,
				plannedFor: when === "day" ? day : addisDay(),
				imageIdea: thoughts.trim() || undefined,
			},
		});
		setSavedId(itemId);
		return itemId;
	}

	async function write() {
		if (busy || thoughts.trim().length < 3) return;
		setError(null);
		setStep("Writing…");
		try {
			const { body: written } = await writeCaption({
				data: { orgId, channel, thoughts: thoughts.trim() },
			});
			setBody(written);
			setDrafted(written);
		} catch (caught) {
			setError(errorText(caught));
		} finally {
			setStep(null);
		}
	}

	async function imagine() {
		if (busy || imageIdea.length < 3) return;
		setError(null);
		setStep("Creating the image…");
		try {
			const itemId = await save("image");
			const { generationId } = await regeneratePostImage({
				data: { orgId, itemId },
			});
			setFile(null);
			if (fileInput.current) fileInput.current.value = "";
			setGenerated(generationId);
		} catch (caught) {
			setError(errorText(caught));
		} finally {
			setStep(null);
		}
	}

	async function dropGenerated() {
		if (!generated || !savedId) return;
		setError(null);
		setStep("Removing…");
		try {
			await removePostMedia({
				data: { orgId, itemId: savedId, mediaId: generated },
			});
			setGenerated(null);
		} catch (caught) {
			setError(errorText(caught));
		} finally {
			setStep(null);
		}
	}

	function toggle(option: Channel) {
		setChannels((current) =>
			current.includes(option)
				? current.filter((c) => c !== option)
				: COMPOSE_CHANNELS.filter((c) => c === option || current.includes(c)),
		);
	}

	async function act(target: Channel, itemId: string): Promise<Result> {
		try {
			// Today's Telegram hand-over may already have run, so a post for
			// today on a hand-posted channel is sent now rather than missed.
			const handNow =
				!autoChannels.includes(target) &&
				(when === "now" || day === addisDay());
			if (when === "day" && !handNow) {
				await decideDraft({ data: { orgId, itemId, decision: "approved" } });
				return { channel: target, itemId, outcome: "scheduled" };
			}
			if (handNow) {
				const { sent } = await sendToTelegramNow({ data: { orgId, itemId } });
				return sent
					? { channel: target, itemId, outcome: "telegram" }
					: {
							channel: target,
							itemId,
							outcome: "failed",
							detail:
								"Approved, but nobody here has Telegram connected to receive it.",
						};
			}
			const outcome = await publishPostNow({ data: { orgId, itemId } });
			return outcome.status === "published"
				? {
						channel: target,
						itemId,
						outcome: "posted",
						permalink: outcome.permalink,
					}
				: { channel: target, itemId, outcome: "processing" };
		} catch (caught) {
			return {
				channel: target,
				itemId,
				outcome: "failed",
				detail: errorText(caught),
			};
		}
	}

	async function submit() {
		if (missing || busy) return;
		setError(null);
		try {
			setStep("Saving the post…");
			const format = file
				? isVideo
					? "video"
					: "image"
				: generated
					? "image"
					: "text";
			const primaryId = await save(format);
			if (file && uploaded !== file) {
				setStep(isVideo ? "Uploading the video…" : "Uploading the photo…");
				setProgress(0);
				await uploadFile(orgId, primaryId, file, setProgress);
				// A retry after this point must not upload it a second time.
				setUploaded(file);
				setProgress(null);
			}

			const itemIds: Partial<Record<Channel, string>> = {
				[channel]: primaryId,
			};
			const rest = channels.slice(1);
			if (rest.length > 0) {
				setStep("Preparing the other channels…");
				const saved = { ...others };
				for (const target of rest) {
					const { itemId } = await saveWebPost({
						data: {
							orgId,
							itemId: saved[target],
							channel: target,
							body: body.trim(),
							drafted: drafted ?? undefined,
							format,
							plannedFor: when === "day" ? day : addisDay(),
							imageIdea: thoughts.trim() || undefined,
						},
					});
					saved[target] = itemId;
					itemIds[target] = itemId;
				}
				setOthers(saved);
				if (format !== "text") {
					await shareMedia({
						data: {
							orgId,
							fromItemId: primaryId,
							toItemIds: rest.flatMap((t) => itemIds[t] ?? []),
						},
					});
				}
			}

			setStep(
				when === "day" ? "Scheduling…" : `Posting to ${listNames(channels)}…`,
			);
			// All at once: each channel stands alone, so one failing never
			// holds the others back.
			const done = await Promise.all(
				channels.flatMap((target) => {
					const itemId = itemIds[target];
					return itemId ? [act(target, itemId)] : [];
				}),
			);
			if (done.length > 1) {
				await groupPosts({
					data: { orgId, itemIds: done.map((result) => result.itemId) },
				}).catch(() => {});
			}
			setResults(done);
		} catch (caught) {
			setError(errorText(caught));
		} finally {
			setProgress(null);
			setStep(null);
		}
	}

	if (!canEdit) {
		return (
			<Page width="narrow">
				<p className="text-muted-foreground">
					Only an owner or approver can create posts in this workspace.
				</p>
			</Page>
		);
	}

	if (results) {
		return <Results orgId={orgId} results={results} when={when} day={day} />;
	}

	return (
		<Page width="narrow">
			<header className="space-y-brand-2">
				<Link
					to="/content/$orgId"
					params={{ orgId }}
					className="inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground no-underline hover:text-foreground"
				>
					<ArrowLeft className="size-4" aria-hidden /> Posts
				</Link>
				<h1 className="type-heading">New post</h1>
				<p className="text-muted-foreground">
					{canWrite
						? "Write it yourself, or tell Post Brain what's on your mind and let it write and design it for you."
						: "Your own photo or video, in your own words."}
				</p>
			</header>

			<form
				className="space-y-brand-6"
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
			>
				<fieldset className="space-y-brand-2" disabled={busy}>
					<legend className="mb-2 text-sm font-bold">Where</legend>
					<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
						{COMPOSE_CHANNELS.map((option) => {
							const active = channels.includes(option);
							return (
								<label
									key={option}
									className={cn(
										"flex min-h-14 cursor-pointer items-center gap-2 rounded-xl border bg-card px-3 text-sm font-semibold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
										active
											? "border-brand ring-1 ring-brand"
											: "hover:border-foreground/30",
									)}
								>
									<input
										type="checkbox"
										name="channels"
										value={option}
										checked={active}
										onChange={() => toggle(option)}
										className="sr-only"
									/>
									<SocialLogo network={option} size={22} />
									<span className="flex-1">{SOCIAL_NAMES[option]}</span>
									<span
										className={cn(
											"flex size-5 items-center justify-center rounded-md border",
											active
												? "border-brand bg-brand text-on-brand"
												: "bg-background",
										)}
										aria-hidden
									>
										{active ? <Check className="size-3.5" /> : null}
									</span>
								</label>
							);
						})}
					</div>
					<p className="text-sm text-muted-foreground">
						{channels.length === 0
							? "Pick one or more. The same post goes to each."
							: [
									autoPicked.length > 0
										? `Post Brain posts to ${listNames(autoPicked)} for you.`
										: "",
									handPicked.length > 0
										? `${listNames(handPicked)} ${handPicked.length === 1 ? "comes" : "come"} to you on Telegram to post yourself.`
										: "",
								]
									.filter(Boolean)
									.join(" ")}
					</p>
				</fieldset>

				{canWrite ? (
					<div className="space-y-brand-2 rounded-xl border border-brand/30 bg-brand/5 p-brand-4">
						<label
							htmlFor={`${ids}-thoughts`}
							className="flex items-center gap-2 text-sm font-bold"
						>
							<Sparkles className="size-4 text-brand" aria-hidden />
							What's on your mind?
						</label>
						<Textarea
							id={`${ids}-thoughts`}
							value={thoughts}
							onChange={(event) => setThoughts(event.target.value)}
							maxLength={2000}
							rows={3}
							disabled={busy}
							placeholder="e.g. We're hiring two camera operators for wedding season, apply by Friday"
							className="min-h-20 bg-card text-base"
						/>
						<div className="flex flex-wrap items-center gap-2">
							<Button
								type="button"
								variant="outline"
								disabled={busy || thoughts.trim().length < 3}
								onClick={() => void write()}
							>
								{step === "Writing…" ? (
									<Loader2 className="animate-spin" aria-hidden />
								) : (
									<Sparkles aria-hidden />
								)}
								{drafted ? "Write another" : "Write the caption"}
							</Button>
							<span className="text-xs text-muted-foreground">
								In your brand's voice. You can change it before it goes out.
							</span>
						</div>
					</div>
				) : null}

				<div className="space-y-brand-2">
					<label htmlFor={`${ids}-body`} className="block text-sm font-bold">
						Caption
					</label>
					<Textarea
						id={`${ids}-body`}
						value={body}
						onChange={(event) => setBody(event.target.value)}
						maxLength={MAX_BODY}
						rows={6}
						disabled={busy}
						placeholder="What do you want to say?"
						className="min-h-36 bg-card text-base"
					/>
					<p className="text-right text-xs text-muted-foreground tabular-nums">
						{body.length} / {MAX_BODY}
					</p>
				</div>

				<div className="space-y-brand-2">
					<span className="block text-sm font-bold">Photo or video</span>
					<input
						ref={fileInput}
						type="file"
						accept="image/jpeg,image/png,image/webp,image/heic,image/heif,video/mp4,video/quicktime,video/webm"
						className="hidden"
						onChange={(event) => pickFile(event.target.files?.[0])}
					/>
					{step === "Creating the image…" ? (
						<div className="flex flex-col items-center gap-2 rounded-xl border bg-card px-4 py-12 text-center">
							<Loader2 className="size-6 animate-spin text-brand" aria-hidden />
							<span className="font-semibold">Creating the image…</span>
							<span className="text-sm text-muted-foreground">
								This can take up to a minute.
							</span>
						</div>
					) : generated && savedId ? (
						<div className="space-y-2">
							<div className="overflow-hidden rounded-xl border bg-muted">
								<img
									src={`/api/media/${savedId}?media=${generated}`}
									alt="Made for this post"
									className="max-h-96 w-full object-contain"
								/>
							</div>
							<div className="flex flex-wrap gap-2">
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={busy || imageIdea.length < 3}
									onClick={() => void imagine()}
								>
									<RefreshCw aria-hidden /> Make another
								</Button>
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={busy}
									onClick={() => fileInput.current?.click()}
								>
									<Upload aria-hidden /> Use my own instead
								</Button>
								<Button
									type="button"
									variant="ghost"
									size="sm"
									disabled={busy}
									onClick={() => void dropGenerated()}
								>
									<X aria-hidden /> Remove
								</Button>
							</div>
						</div>
					) : file && preview ? (
						<div className="relative overflow-hidden rounded-xl border bg-muted">
							{isVideo ? (
								// biome-ignore lint/a11y/useMediaCaption: a preview of the person's own upload
								<video
									src={preview}
									controls
									className="max-h-96 w-full bg-black object-contain"
								/>
							) : (
								<img
									src={preview}
									alt="Your upload"
									className="max-h-96 w-full object-contain"
								/>
							)}
							<Button
								type="button"
								variant="secondary"
								size="sm"
								className="absolute top-2 right-2"
								disabled={busy}
								onClick={() => {
									setFile(null);
									if (fileInput.current) fileInput.current.value = "";
								}}
							>
								<X aria-hidden /> Remove
							</Button>
						</div>
					) : (
						<div className="space-y-2">
							<button
								type="button"
								disabled={busy}
								onClick={() => fileInput.current?.click()}
								onDragOver={(event) => event.preventDefault()}
								onDrop={(event) => {
									event.preventDefault();
									pickFile(event.dataTransfer.files[0]);
								}}
								className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed bg-card px-4 py-10 text-center transition-colors hover:border-brand"
							>
								<span className="flex size-11 items-center justify-center rounded-full bg-muted">
									<ImageIcon className="size-5 text-brand" aria-hidden />
								</span>
								<span className="font-semibold">Choose a photo or video</span>
								<span className="text-sm text-muted-foreground">
									Photos up to 25 MB · Videos (MP4, MOV) up to 95 MB
								</span>
							</button>
							{canImagine ? (
								<div className="flex flex-wrap items-center gap-2">
									<Button
										type="button"
										variant="outline"
										disabled={busy || imageIdea.length < 3}
										onClick={() => void imagine()}
									>
										<Sparkles aria-hidden /> Create an image
									</Button>
									<span className="text-xs text-muted-foreground">
										{imageIdea.length < 3
											? "Write your thoughts or a caption first, so it knows what to show."
											: "Made in your brand's look. Uses 1 Marketing Studio credit."}
									</span>
								</div>
							) : null}
						</div>
					)}
				</div>

				<fieldset className="space-y-brand-2" disabled={busy}>
					<legend className="mb-2 text-sm font-bold">When</legend>
					<div className="grid gap-2 sm:grid-cols-2">
						<WhenOption
							checked={when === "now"}
							onSelect={() => setWhen("now")}
							title="Post now"
							detail={
								handPicked.length === 0
									? "Goes out everywhere at once, right away."
									: autoPicked.length === 0
										? "Sent to your Telegram right away, to post yourself."
										: "Goes out right away; the rest comes to your Telegram now."
							}
						/>
						<WhenOption
							checked={when === "day"}
							onSelect={() => setWhen("day")}
							title="Schedule"
							detail={
								handPicked.length === 0
									? "Goes out everywhere at 10:00 (Addis) on the day you pick."
									: "Goes out at 10:00 (Addis) on the day you pick; you get the rest on Telegram that morning."
							}
						/>
					</div>
					{when === "day" ? (
						<label className="flex items-center gap-3 text-sm font-semibold">
							Day
							<input
								type="date"
								value={day}
								min={addisDay()}
								onChange={(event) => setDay(event.target.value)}
								className="h-10 rounded-lg border bg-card px-3"
							/>
						</label>
					) : null}
				</fieldset>

				{error ? (
					<p role="alert" className="text-sm font-semibold text-destructive">
						{error}
					</p>
				) : null}

				<div className="space-y-brand-2">
					<Button
						type="submit"
						size="lg"
						className="w-full"
						disabled={busy || missing !== null}
					>
						{busy && step !== "Writing…" && step !== "Creating the image…" ? (
							<>
								<Loader2 className="animate-spin" aria-hidden />
								{step}
								{progress !== null ? ` ${Math.round(progress * 100)}%` : ""}
							</>
						) : (
							<>
								<Upload aria-hidden />
								{when === "now"
									? channels.length > 1
										? `Post to ${channels.length} channels now`
										: `Post to ${SOCIAL_NAMES[channel]} now`
									: channels.length > 1
										? `Schedule on ${channels.length} channels`
										: "Schedule post"}
							</>
						)}
					</Button>
					{missing && !busy ? (
						<p className="text-center text-sm text-muted-foreground">
							{missing}
						</p>
					) : null}
				</div>
			</form>
		</Page>
	);
}

const RESULT_META: Record<
	Result["outcome"],
	{ label: string; icon: typeof CheckCircle2; className: string }
> = {
	posted: { label: "Posted", icon: CheckCircle2, className: "text-posted" },
	processing: {
		label: "Processing — goes live in a few minutes",
		icon: Clock,
		className: "text-brand",
	},
	scheduled: { label: "Scheduled", icon: Clock, className: "text-brand" },
	telegram: {
		label: "Sent to your Telegram to post",
		icon: Send,
		className: "text-brand",
	},
	failed: {
		label: "Didn't go out",
		icon: XCircle,
		className: "text-destructive",
	},
};

function Results({
	orgId,
	results,
	when,
	day,
}: {
	orgId: string;
	results: Result[];
	when: When;
	day: string;
}) {
	const failed = results.filter((r) => r.outcome === "failed").length;
	return (
		<Page width="narrow">
			<header className="space-y-brand-2">
				<h1 className="type-heading">
					{failed === 0
						? when === "day"
							? "Scheduled"
							: "Done"
						: failed === results.length
							? "Nothing went out"
							: "Partly done"}
				</h1>
				<p className="text-muted-foreground">
					{when === "day"
						? `Everything below goes out at 10:00 (Addis) on ${new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}.`
						: failed > 0
							? "Open a post that didn't go out to see why and retry it."
							: "Your post is out."}
				</p>
			</header>
			<ul className="space-y-2">
				{results.map((result) => {
					const meta = RESULT_META[result.outcome];
					const Icon = meta.icon;
					return (
						<li
							key={result.channel}
							className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-brand-4"
						>
							<SocialLogo network={result.channel} size={32} />
							<div className="min-w-0 flex-[1_1_12rem]">
								<p className="font-bold">{SOCIAL_NAMES[result.channel]}</p>
								<p
									className={cn(
										"flex items-center gap-1 text-sm font-semibold",
										meta.className,
									)}
								>
									<Icon className="size-4" aria-hidden /> {meta.label}
								</p>
								{result.detail ? (
									<p className="text-sm text-muted-foreground">
										{result.detail}
									</p>
								) : null}
							</div>
							{result.permalink ? (
								<Button asChild variant="outline" size="sm">
									<a href={result.permalink} target="_blank" rel="noreferrer">
										See it <ExternalLink aria-hidden />
									</a>
								</Button>
							) : (
								<Button asChild variant="outline" size="sm">
									<Link
										to="/content/$orgId"
										params={{ orgId }}
										search={{ post: result.itemId }}
									>
										{result.outcome === "failed" ? "Open and retry" : "Open"}
									</Link>
								</Button>
							)}
						</li>
					);
				})}
			</ul>
			<div className="flex flex-wrap gap-2">
				<Button asChild>
					<Link to="/content/$orgId" params={{ orgId }}>
						Go to Posts
					</Link>
				</Button>
				<Button variant="outline" onClick={() => window.location.reload()}>
					New post
				</Button>
			</div>
		</Page>
	);
}

function WhenOption({
	checked,
	disabled,
	onSelect,
	title,
	detail,
}: {
	checked: boolean;
	disabled?: boolean;
	onSelect: () => void;
	title: string;
	detail: string;
}) {
	return (
		<label
			className={cn(
				"flex cursor-pointer flex-col gap-1 rounded-xl border bg-card p-4 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
				checked
					? "border-brand ring-1 ring-brand"
					: "hover:border-foreground/30",
				disabled && "cursor-not-allowed opacity-50",
			)}
		>
			<input
				type="radio"
				name="when"
				checked={checked}
				disabled={disabled}
				onChange={onSelect}
				className="sr-only"
			/>
			<span className="font-bold">{title}</span>
			<span className="text-sm text-muted-foreground">{detail}</span>
		</label>
	);
}
