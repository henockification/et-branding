import {
	POST_CHANNEL_LABELS,
	type PostChannel,
	type PostFormat,
	videoBriefSchema,
} from "@et/core";
import type { ContentMedia } from "@et/db";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import {
	CheckCheck,
	Clapperboard,
	Download,
	ImageIcon,
	RefreshCw,
	Trash2,
	Type,
	Upload,
} from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import {
	markPostedWeb,
	regeneratePostImage,
	removePostMedia,
	setPostFormat,
} from "#/server/post-media";

const FORMAT_META: Record<PostFormat, { label: string; icon: typeof Type }> = {
	text: { label: "Text", icon: Type },
	image: { label: "Image", icon: ImageIcon },
	video: { label: "Video", icon: Clapperboard },
};

export function channelLabel(channel: string): string {
	return POST_CHANNEL_LABELS[channel as PostChannel] ?? channel;
}

export function FormatBadge({
	format,
	channel,
}: {
	format: PostFormat;
	channel: string;
}) {
	const { label, icon: Icon } = FORMAT_META[format];
	return (
		<Badge variant="outline" className="gap-1">
			<Icon className="size-3" aria-hidden /> {label} · {channelLabel(channel)}
		</Badge>
	);
}

type Props = {
	orgId: string;
	itemId: string;
	format: PostFormat;
	status: "draft" | "approved" | "rejected" | "published";
	media: ContentMedia[] | null;
	visualBrief: unknown;
	canEdit: boolean;
};

/**
 * Everything that goes out with a post besides its words: the picture or the
 * video, the brief for a video someone still has to make, and the controls to
 * change any of it.
 */
export function PostMedia(props: Props) {
	const router = useRouter();
	const refresh = () => router.invalidate();
	const media = props.media ?? [];
	const picture =
		media.find((m) => m.kind === "photo") ??
		media.find((m) => m.kind === "generated");
	const video = media.find((m) => m.kind === "video");
	const open = props.status !== "published" && props.status !== "rejected";
	const editable = props.canEdit && open;
	const brief = videoBriefSchema.safeParse(props.visualBrief);

	const regenerate = useMutation({
		mutationFn: () =>
			regeneratePostImage({
				data: { orgId: props.orgId, itemId: props.itemId },
			}),
		onSuccess: refresh,
	});
	const format = useMutation({
		mutationFn: (next: PostFormat) =>
			setPostFormat({
				data: { orgId: props.orgId, itemId: props.itemId, format: next },
			}),
		onSuccess: refresh,
	});
	const remove = useMutation({
		mutationFn: (mediaId: string) =>
			removePostMedia({
				data: { orgId: props.orgId, itemId: props.itemId, mediaId },
			}),
		onSuccess: refresh,
	});
	const posted = useMutation({
		mutationFn: () =>
			markPostedWeb({ data: { orgId: props.orgId, itemId: props.itemId } }),
		onSuccess: refresh,
	});

	const base = `/api/media/${props.itemId}`;
	const error =
		regenerate.error ?? format.error ?? remove.error ?? posted.error ?? null;

	return (
		<div className="space-y-3">
			{props.format !== "video" && picture ? (
				<figure className="space-y-2">
					<img
						src={`${base}?media=${picture.id}`}
						alt="Goes out with this post"
						loading="lazy"
						className="max-h-96 w-full rounded-md bg-muted object-contain"
					/>
					<figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 type-caption text-muted-foreground">
						{picture.kind === "photo" &&
						picture.originalKey === picture.polishedKey ? (
							<span>Your photo</span>
						) : picture.kind === "photo" ? (
							<span>
								Your photo ({picture.selected}) ·{" "}
								<a
									href={`${base}?media=${picture.id}&version=${picture.selected === "polished" ? "original" : "polished"}`}
									target="_blank"
									rel="noreferrer"
								>
									see the{" "}
									{picture.selected === "polished" ? "original" : "polished"}
								</a>
							</span>
						) : (
							<span>Generated, with your logo</span>
						)}
						<a href={`${base}?media=${picture.id}&download=1`}>
							<Download className="inline size-3.5" aria-hidden /> Download
						</a>
						{editable ? (
							<button
								type="button"
								className="inline-flex items-center gap-1 hover:text-foreground"
								disabled={remove.isPending}
								onClick={() => remove.mutate(picture.id)}
							>
								<Trash2 className="size-3.5" aria-hidden /> Remove
							</button>
						) : null}
					</figcaption>
				</figure>
			) : null}

			{props.format === "image" && !picture && open ? (
				<p className="rounded-md border border-dashed p-3 type-caption text-muted-foreground">
					No picture yet. Make one, upload your own photo, or reply to the draft
					in Telegram with it.
				</p>
			) : null}

			{props.format === "video" ? (
				video ? (
					<figure className="space-y-2">
						{/* biome-ignore lint/a11y/useMediaCaption: user-supplied promo video. */}
						<video
							src={`${base}?media=${video.id}`}
							controls
							preload="metadata"
							className="max-h-[32rem] w-full rounded-md bg-black"
						/>
						<figcaption className="flex flex-wrap items-center gap-x-3 type-caption text-muted-foreground">
							<span>
								{video.source === "marketing"
									? "From Marketing Studio"
									: "Uploaded"}
								{video.bytes
									? ` · ${(video.bytes / 1024 / 1024).toFixed(1)} MB`
									: ""}
							</span>
							<a href={`${base}?media=${video.id}&download=1`}>
								<Download className="inline size-3.5" aria-hidden /> Download
							</a>
							{editable ? (
								<button
									type="button"
									className="inline-flex items-center gap-1 hover:text-foreground"
									disabled={remove.isPending}
									onClick={() => remove.mutate(video.id)}
								>
									<Trash2 className="size-3.5" aria-hidden /> Remove
								</button>
							) : null}
						</figcaption>
					</figure>
				) : open ? (
					<p className="rounded-md border border-dashed border-brand/40 bg-brand-wash/40 p-3 type-caption">
						<span className="font-medium">Needs a video.</span> Make it from the
						brief below, then upload it here or reply to the draft in Telegram
						with it.
					</p>
				) : null
			) : null}

			{props.format === "video" && brief.success ? (
				<details className="rounded-md border p-3" open={!video && open}>
					<summary className="cursor-pointer type-caption font-medium">
						Video brief · {brief.data.durationSecs}s · 9:16
					</summary>
					<div className="mt-2 space-y-2 type-caption">
						<p>
							<span className="font-medium">Hook:</span> {brief.data.hook}
						</p>
						<ol className="list-decimal space-y-1 pl-5">
							{brief.data.scenes.map((scene, index) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: scenes have no id and never reorder.
								<li key={index}>
									<span className="text-muted-foreground">
										{scene.seconds}s
									</span>{" "}
									{scene.visual}
									{scene.onScreenText ? (
										<span className="text-muted-foreground">
											{" "}
											— “{scene.onScreenText}”
										</span>
									) : null}
								</li>
							))}
						</ol>
						{brief.data.voiceover ? (
							<p>
								<span className="font-medium">Voiceover:</span>{" "}
								{brief.data.voiceover}
							</p>
						) : null}
						{brief.data.assetsNeeded.length > 0 ? (
							<div>
								<p className="font-medium">Have ready:</p>
								<ul className="list-disc pl-5">
									{brief.data.assetsNeeded.map((asset) => (
										<li key={asset}>{asset}</li>
									))}
								</ul>
							</div>
						) : null}
					</div>
				</details>
			) : null}

			{props.canEdit ? (
				<div className="flex flex-wrap items-center gap-2">
					{editable ? (
						<fieldset
							className="m-0 flex min-w-0 rounded-md border p-0.5"
							aria-label="Post format"
						>
							{(Object.keys(FORMAT_META) as PostFormat[]).map((key) => {
								const { label, icon: Icon } = FORMAT_META[key];
								return (
									<button
										key={key}
										type="button"
										aria-pressed={props.format === key}
										disabled={format.isPending}
										onClick={() => format.mutate(key)}
										className={`inline-flex h-7 items-center gap-1 rounded-sm px-2 text-xs font-medium ${
											props.format === key
												? "bg-muted text-foreground"
												: "text-muted-foreground hover:text-foreground"
										}`}
									>
										<Icon className="size-3.5" aria-hidden /> {label}
									</button>
								);
							})}
						</fieldset>
					) : null}

					{editable && props.format === "image" ? (
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={regenerate.isPending}
							onClick={() => regenerate.mutate()}
						>
							<RefreshCw aria-hidden />
							{regenerate.isPending
								? "Making…"
								: picture?.kind === "generated"
									? "New image"
									: "Make image"}
						</Button>
					) : null}

					{editable && props.format === "image" ? (
						<MediaUpload
							kind="image"
							orgId={props.orgId}
							itemId={props.itemId}
							replacing={Boolean(picture)}
							onDone={refresh}
						/>
					) : null}

					{editable && props.format === "video" ? (
						<MediaUpload
							kind="video"
							orgId={props.orgId}
							itemId={props.itemId}
							replacing={Boolean(video)}
							onDone={refresh}
						/>
					) : null}

					{props.status === "approved" ? (
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={posted.isPending}
							onClick={() => posted.mutate()}
						>
							<CheckCheck aria-hidden /> Mark as posted
						</Button>
					) : null}
				</div>
			) : null}

			{error ? (
				<p className="type-caption text-destructive" role="alert">
					{error.message}
				</p>
			) : null}
		</div>
	);
}

const UPLOAD = {
	image: {
		accept: "image/jpeg,image/png,image/webp,image/heic,image/heif",
		fallbackType: "image/jpeg",
		upload: "Upload photo",
		replace: "Use my photo",
	},
	video: {
		accept: "video/mp4,video/quicktime,video/webm",
		fallbackType: "video/mp4",
		upload: "Upload video",
		replace: "Replace video",
	},
} as const;

/** Puts a person's own photo or video on the post, replacing any before it. */
function MediaUpload({
	kind,
	orgId,
	itemId,
	replacing,
	onDone,
}: {
	orgId: string;
	kind: "image" | "video";
	itemId: string;
	replacing: boolean;
	onDone: () => void;
}) {
	const meta = UPLOAD[kind];
	const input = useRef<HTMLInputElement>(null);
	const [progress, setProgress] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);

	// XMLHttpRequest rather than fetch: it reports upload progress, which a
	// 50 MB video on a phone connection needs.
	function upload(file: File) {
		setError(null);
		setProgress(0);
		const request = new XMLHttpRequest();
		request.open(
			"POST",
			`/api/content/${kind}/${itemId}?orgId=${encodeURIComponent(orgId)}`,
		);
		request.setRequestHeader("content-type", file.type || meta.fallbackType);
		request.setRequestHeader("x-filename", encodeURIComponent(file.name));
		request.upload.onprogress = (event) => {
			if (event.lengthComputable) setProgress(event.loaded / event.total);
		};
		request.onload = () => {
			setProgress(null);
			if (input.current) input.current.value = "";
			if (request.status >= 200 && request.status < 300) {
				onDone();
				return;
			}
			try {
				setError(
					(JSON.parse(request.responseText) as { error?: string }).error ??
						"Upload failed.",
				);
			} catch {
				setError("Upload failed.");
			}
		};
		request.onerror = () => {
			setProgress(null);
			setError("Upload failed. Check the connection and try again.");
		};
		request.send(file);
	}

	return (
		<>
			<input
				ref={input}
				type="file"
				accept={meta.accept}
				className="hidden"
				onChange={(e) => {
					const file = e.target.files?.[0];
					if (file) upload(file);
				}}
			/>
			<Button
				type="button"
				size="sm"
				variant="outline"
				disabled={progress !== null}
				onClick={() => input.current?.click()}
			>
				<Upload aria-hidden />
				{progress !== null
					? `Uploading ${Math.round(progress * 100)}%`
					: replacing
						? meta.replace
						: meta.upload}
			</Button>
			{error ? (
				<span className="type-caption text-destructive" role="alert">
					{error}
				</span>
			) : null}
		</>
	);
}
