import {
	createFileRoute,
	Link,
	notFound,
	useRouter,
} from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowLeft, ImageIcon, Loader2, Upload, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Page } from "#/components/page";
import { SOCIAL_NAMES, SocialLogo } from "#/components/social-logo";
import { Button } from "#/components/ui/button";
import { Textarea } from "#/components/ui/textarea";
import {
	COMPOSE_CHANNELS,
	createWebPost,
	fetchComposeOptions,
} from "#/server/compose";
import { decideDraft } from "#/server/content-queue";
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
	const { canEdit, autoChannels } = Route.useLoaderData();
	const router = useRouter();
	const ids = useId();
	const fileInput = useRef<HTMLInputElement>(null);

	const [channel, setChannel] = useState<Channel>(
		(autoChannels[0] as Channel | undefined) ?? "facebook",
	);
	const [body, setBody] = useState("");
	const [file, setFile] = useState<File | null>(null);
	const [preview, setPreview] = useState<string | null>(null);
	const auto = autoChannels.includes(channel);
	const [when, setWhen] = useState<When>(auto ? "now" : "day");
	const [day, setDay] = useState(addisDay(1));
	const [step, setStep] = useState<string | null>(null);
	const [progress, setProgress] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);
	// A post saved before a failed upload is reused on the next try.
	const [savedId, setSavedId] = useState<string | null>(null);
	const [uploaded, setUploaded] = useState<File | null>(null);

	useEffect(() => {
		if (!file) return setPreview(null);
		const url = URL.createObjectURL(file);
		setPreview(url);
		return () => URL.revokeObjectURL(url);
	}, [file]);

	useEffect(() => {
		if (!auto && when === "now") setWhen("day");
	}, [auto, when]);

	const isVideo = file?.type.startsWith("video/") ?? false;
	const needsMedia = channel === "instagram" || channel === "tiktok";
	const missing =
		body.trim().length === 0
			? "Write the caption."
			: needsMedia && !file
				? `${SOCIAL_NAMES[channel]} needs a photo or a video.`
				: channel === "tiktok" && !isVideo
					? "TikTok needs a video."
					: when === "day" && day < addisDay()
						? "Pick today or a later day."
						: null;
	const busy = step !== null;

	function pickFile(next: File | undefined) {
		setError(null);
		if (!next) return;
		if (!next.type.startsWith("image/") && !next.type.startsWith("video/")) {
			setError("Choose a photo or a video.");
			return;
		}
		setFile(next);
		setSavedId(null);
	}

	async function submit() {
		if (missing || busy) return;
		setError(null);
		let itemId = savedId;
		let posting = false;
		try {
			setStep("Saving the post…");
			if (!itemId) {
				const created = await createWebPost({
					data: {
						orgId,
						channel,
						body: body.trim(),
						format: file ? (isVideo ? "video" : "image") : "text",
						plannedFor: when === "day" ? day : addisDay(),
					},
				});
				itemId = created.itemId;
				setSavedId(itemId);
			}
			if (file && uploaded !== file) {
				setStep(isVideo ? "Uploading the video…" : "Uploading the photo…");
				setProgress(0);
				await uploadFile(orgId, itemId, file, setProgress);
				// A retry after this point must not upload it a second time.
				setUploaded(file);
				setProgress(null);
			}
			if (when === "now") {
				setStep(`Posting to ${SOCIAL_NAMES[channel]}…`);
				posting = true;
				await publishPostNow({ data: { orgId, itemId } });
			} else {
				setStep("Scheduling…");
				await decideDraft({
					data: { orgId, itemId, decision: "approved" },
				});
			}
			await router.navigate({
				to: "/content/$orgId",
				params: { orgId },
				search: { post: itemId },
			});
		} catch (caught) {
			// Once posting itself was tried, the post is approved and has its
			// file: its page says what went wrong and offers Retry.
			if (posting && itemId) {
				await router.navigate({
					to: "/content/$orgId",
					params: { orgId },
					search: { post: itemId },
				});
				return;
			}
			setError(errorText(caught));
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
					Your own photo or video, in your own words.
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
							const active = channel === option;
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
										type="radio"
										name="channel"
										value={option}
										checked={active}
										onChange={() => setChannel(option)}
										className="sr-only"
									/>
									<SocialLogo network={option} size={22} />
									{SOCIAL_NAMES[option]}
								</label>
							);
						})}
					</div>
					<p className="text-sm text-muted-foreground">
						{auto
							? "Post Brain posts this for you."
							: "Post Brain sends it to you on Telegram that day to post yourself."}
					</p>
				</fieldset>

				<div className="space-y-brand-2">
					<span className="block text-sm font-bold">Photo or video</span>
					<input
						ref={fileInput}
						type="file"
						accept="image/jpeg,image/png,image/webp,image/heic,image/heif,video/mp4,video/quicktime,video/webm"
						className="hidden"
						onChange={(event) => pickFile(event.target.files?.[0])}
					/>
					{file && preview ? (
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
									setSavedId(null);
									if (fileInput.current) fileInput.current.value = "";
								}}
							>
								<X aria-hidden /> Remove
							</Button>
						</div>
					) : (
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
					)}
				</div>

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

				<fieldset className="space-y-brand-2" disabled={busy}>
					<legend className="mb-2 text-sm font-bold">When</legend>
					<div className="grid gap-2 sm:grid-cols-2">
						<WhenOption
							checked={when === "now"}
							disabled={!auto}
							onSelect={() => setWhen("now")}
							title="Post now"
							detail={
								auto
									? `Goes out on ${SOCIAL_NAMES[channel]} right away.`
									: `Post Brain can't post to ${SOCIAL_NAMES[channel]} by itself yet.`
							}
						/>
						<WhenOption
							checked={when === "day"}
							onSelect={() => setWhen("day")}
							title="Schedule"
							detail={
								auto
									? "Goes out at 10:00 (Addis) on the day you pick."
									: "You get it on Telegram on the day you pick."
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
						{busy ? (
							<>
								<Loader2 className="animate-spin" aria-hidden />
								{step}
								{progress !== null ? ` ${Math.round(progress * 100)}%` : ""}
							</>
						) : (
							<>
								<Upload aria-hidden />
								{when === "now"
									? `Post to ${SOCIAL_NAMES[channel]} now`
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
