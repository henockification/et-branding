import {
	BRAND_COLOR_ROLES,
	type BrandColorRole,
	POST_CHANNEL_LABELS,
	POST_CHANNELS,
	type PostChannel,
	type PostingSettings,
	type ReplySettings,
	resolvePosting,
	resolveReplies,
	type VisualIdentity,
} from "@et/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { Download, ImagePlus, Trash2, Upload } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { FormField, Panel, SaveStatus } from "#/components/page";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { Switch } from "#/components/ui/switch";
import { Textarea } from "#/components/ui/textarea";
import {
	type BrandAssetView,
	deleteBrandAsset,
	fetchBrandKit,
	saveBrandKit,
} from "#/server/brand-kit";

const COLOR_LABELS: Record<BrandColorRole, string> = {
	primary: "Primary",
	secondary: "Secondary",
	accent: "Accent",
	background: "Background",
	text: "Text",
};

type Kit = Extract<Awaited<ReturnType<typeof fetchBrandKit>>, { found: true }>;

export function brandKitQuery(orgId: string) {
	return {
		queryKey: ["brand-kit", orgId] as const,
		queryFn: () => fetchBrandKit({ data: { orgId } }),
	};
}

/**
 * The "Look & posting" tab: logo, colours, fonts, tagline, image style, the
 * photo library image generation draws on, and the weekly posting mix.
 */
export function BrandKit({ orgId }: { orgId: string }) {
	const query = useQuery(brandKitQuery(orgId));
	if (query.isPending) {
		return <p className="type-caption text-muted-foreground">Loading…</p>;
	}
	if (query.error || !query.data?.found) {
		return (
			<p className="type-caption text-destructive">
				Could not load the brand kit.
			</p>
		);
	}
	return <KitForm orgId={orgId} kit={query.data} />;
}

function KitForm({ orgId, kit }: { orgId: string; kit: Kit }) {
	const queryClient = useQueryClient();
	const readOnly = !kit.canEdit;
	const [visual, setVisual] = useState<VisualIdentity>(kit.visualIdentity);
	const [posting, setPosting] = useState<Required<PostingSettings>>(
		kit.posting,
	);

	const logos = kit.assets.filter((asset) => asset.kind === "logo");
	const photos = kit.assets.filter((asset) => asset.kind !== "logo");
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: ["brand-kit", orgId] });

	const save = useMutation({
		mutationFn: () =>
			saveBrandKit({
				data: {
					orgId,
					visualIdentity: clean(visual),
					posting: resolvePosting(posting),
				},
			}),
		onSuccess: refresh,
	});

	const setColor = (role: BrandColorRole, value: string) =>
		setVisual((current) => ({
			...current,
			colors: { ...current.colors, [role]: value || undefined },
		}));

	const replies = resolveReplies(posting.replies);
	const setReplies = (patch: Partial<ReplySettings>) =>
		setPosting((current) => ({
			...current,
			replies: { ...resolveReplies(current.replies), ...patch },
		}));

	const toggleChannel = (channel: PostChannel, on: boolean) =>
		setPosting((current) => ({
			...current,
			channels: on
				? [...current.channels, channel]
				: current.channels.filter((c) => c !== channel),
		}));

	return (
		<form
			className="space-y-brand-6"
			onSubmit={(event) => {
				event.preventDefault();
				if (!readOnly) save.mutate();
			}}
		>
			<Panel
				title="Logo"
				description="Stamped on every generated image, bottom right. A PNG with a transparent background works best."
				actions={
					<a
						href={`/api/brand/kit/${orgId}`}
						className="inline-flex items-center gap-1.5 type-caption font-medium text-brand hover:underline"
					>
						<Download className="size-3.5" aria-hidden /> Brand kit (JSON)
					</a>
				}
			>
				<div className="space-y-brand-4">
					<div className="flex flex-wrap gap-brand-4">
						{logos.map((logo) => (
							<LogoChoice
								key={logo.id}
								logo={logo}
								orgId={orgId}
								readOnly={readOnly}
								isMain={visual.logoAssetId === logo.id}
								isDark={visual.logoOnDarkAssetId === logo.id}
								onMain={() =>
									setVisual((v) => ({ ...v, logoAssetId: logo.id }))
								}
								onDark={() =>
									setVisual((v) => ({
										...v,
										logoOnDarkAssetId:
											v.logoOnDarkAssetId === logo.id ? undefined : logo.id,
									}))
								}
								onDeleted={() => {
									setVisual((v) => ({
										...v,
										logoAssetId:
											v.logoAssetId === logo.id ? undefined : v.logoAssetId,
										logoOnDarkAssetId:
											v.logoOnDarkAssetId === logo.id
												? undefined
												: v.logoOnDarkAssetId,
									}));
									refresh();
								}}
							/>
						))}
					</div>
					{readOnly ? null : (
						<UploadButton
							orgId={orgId}
							kind="logo"
							label="Upload logo"
							onUploaded={(ids) => {
								// The first logo uploaded becomes the logo.
								if (!visual.logoAssetId && ids[0]) {
									setVisual((v) => ({ ...v, logoAssetId: ids[0] }));
								}
								refresh();
							}}
						/>
					)}
				</div>
			</Panel>

			<Panel
				title="Colours & type"
				description="Given to the image model, and exported in the brand kit for video tools."
			>
				<div className="space-y-brand-4">
					<div className="grid grid-cols-2 gap-brand-4 sm:grid-cols-5">
						{BRAND_COLOR_ROLES.map((role) => (
							<ColorField
								key={role}
								id={`color-${role}`}
								label={COLOR_LABELS[role]}
								value={visual.colors?.[role] ?? ""}
								disabled={readOnly}
								onChange={(value) => setColor(role, value)}
							/>
						))}
					</div>
					<div className="grid gap-brand-4 sm:grid-cols-2">
						<Field id="font-heading" label="Heading font">
							<Input
								id="font-heading"
								value={visual.fonts?.heading ?? ""}
								maxLength={80}
								placeholder="e.g. Montserrat Bold"
								disabled={readOnly}
								onChange={(e) =>
									setVisual((v) => ({
										...v,
										fonts: { ...v.fonts, heading: e.target.value },
									}))
								}
							/>
						</Field>
						<Field id="font-body" label="Body font">
							<Input
								id="font-body"
								value={visual.fonts?.body ?? ""}
								maxLength={80}
								placeholder="e.g. Inter"
								disabled={readOnly}
								onChange={(e) =>
									setVisual((v) => ({
										...v,
										fonts: { ...v.fonts, body: e.target.value },
									}))
								}
							/>
						</Field>
					</div>
					<Field
						id="tagline"
						label="Tagline"
						hint="The brand's own line. Used sparingly on images."
					>
						<Input
							id="tagline"
							value={visual.tagline ?? ""}
							maxLength={160}
							disabled={readOnly}
							onChange={(e) =>
								setVisual((v) => ({ ...v, tagline: e.target.value }))
							}
						/>
					</Field>
					<Field
						id="image-style"
						label="Image style"
						hint="How pictures should feel: lighting, mood, setting. e.g. “night-time energy, warm stage light, real Addis crowds, no stock-photo look”."
					>
						<Textarea
							id="image-style"
							rows={8}
							maxLength={4000}
							className="field-sizing-content max-h-[32rem] min-h-40"
							value={visual.imageStyle ?? ""}
							disabled={readOnly}
							onChange={(e) =>
								setVisual((v) => ({ ...v, imageStyle: e.target.value }))
							}
						/>
					</Field>
				</div>
			</Panel>

			<Panel
				title="Brand photos"
				description="Real photos (venue, crowd, past events) the image model uses as reference, so generated images look like you."
			>
				<div className="space-y-brand-4">
					{photos.length === 0 ? (
						<p className="type-caption text-muted-foreground">
							No photos yet. Five to ten good ones go a long way.
						</p>
					) : (
						<div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
							{photos.map((photo) => (
								<AssetTile
									key={photo.id}
									asset={photo}
									orgId={orgId}
									readOnly={readOnly}
									onDeleted={refresh}
								/>
							))}
						</div>
					)}
					{readOnly ? null : (
						<UploadButton
							orgId={orgId}
							kind="photo"
							label="Add photos"
							multiple
							onUploaded={refresh}
						/>
					)}
				</div>
			</Panel>

			<Panel
				title="Posting"
				description="What the weekly plan aims for. Each idea goes to the channels it suits, approved once. Post Brain makes sure there is always something ready."
			>
				<div className="space-y-brand-4">
					<div className="space-y-2">
						<p className="text-sm font-medium">Channels</p>
						<div className="flex flex-wrap gap-x-brand-6 gap-y-2">
							{POST_CHANNELS.map((channel) => (
								<label
									key={channel}
									className="flex items-center gap-2 text-sm"
									htmlFor={`channel-${channel}`}
								>
									<Switch
										id={`channel-${channel}`}
										checked={posting.channels.includes(channel)}
										disabled={readOnly}
										onCheckedChange={(on) => toggleChannel(channel, on)}
									/>
									{POST_CHANNEL_LABELS[channel]}
								</label>
							))}
						</div>
					</div>
					<fieldset className="space-y-2">
						<legend className="text-sm font-medium">
							When one idea goes to several channels
						</legend>
						<div className="grid gap-2 sm:grid-cols-2">
							{(
								[
									{
										value: "adapted",
										title: "Write it for each channel",
										detail:
											"Same idea, with the caption suited to each: shorter for Instagram, more professional for LinkedIn.",
									},
									{
										value: "same",
										title: "Same caption everywhere",
										detail: "One caption, word for word, on every channel.",
									},
								] as const
							).map((option) => (
								<label
									key={option.value}
									className={cn(
										"flex cursor-pointer flex-col gap-0.5 rounded-lg border p-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
										posting.captions === option.value
											? "border-brand ring-1 ring-brand"
											: "hover:border-foreground/30",
										readOnly && "cursor-default opacity-70",
									)}
								>
									<input
										type="radio"
										name="captions"
										className="sr-only"
										value={option.value}
										checked={posting.captions === option.value}
										disabled={readOnly}
										onChange={() =>
											setPosting((p) => ({ ...p, captions: option.value }))
										}
									/>
									<span className="font-medium">{option.title}</span>
									<span className="type-caption text-muted-foreground">
										{option.detail}
									</span>
								</label>
							))}
						</div>
					</fieldset>
					<div className="grid grid-cols-3 gap-brand-4">
						<NumberField
							id="posts-per-week"
							label="Ideas a week"
							min={3}
							max={7}
							value={posting.postsPerWeek}
							disabled={readOnly}
							onChange={(n) =>
								setPosting((p) => resolvePosting({ ...p, postsPerWeek: n }))
							}
						/>
						<NumberField
							id="images-per-week"
							label="With an image"
							min={0}
							max={posting.postsPerWeek}
							value={posting.imagesPerWeek}
							disabled={readOnly}
							onChange={(n) =>
								setPosting((p) => resolvePosting({ ...p, imagesPerWeek: n }))
							}
						/>
						<NumberField
							id="videos-per-week"
							label="With a video"
							min={0}
							max={posting.postsPerWeek}
							value={posting.videosPerWeek}
							disabled={readOnly}
							onChange={(n) =>
								setPosting((p) => resolvePosting({ ...p, videosPerWeek: n }))
							}
						/>
					</div>
					<label
						className="flex items-start gap-2 text-sm"
						htmlFor="auto-images"
					>
						<Switch
							id="auto-images"
							className="mt-0.5"
							checked={posting.autoImages}
							disabled={readOnly}
							onCheckedChange={(on) =>
								setPosting((p) => ({ ...p, autoImages: on }))
							}
						/>
						<span>
							<span className="font-medium">Generate images automatically</span>
							<span className="block type-caption text-muted-foreground">
								Image posts arrive with a picture already made, using a
								Marketing Studio credit each. Off: you send a photo instead.
								Video posts always come with a brief for you to make the video.
							</span>
						</span>
					</label>
				</div>
			</Panel>

			<Panel
				title="Comment replies"
				description="Replies to comments on your Facebook and Instagram posts. Spam is hidden; anything sensitive always waits for you, on Telegram and under Comments."
			>
				<div className="space-y-brand-4">
					<fieldset className="space-y-2">
						<legend className="text-sm font-medium">How replies go out</legend>
						<div className="grid gap-2 sm:grid-cols-3">
							{(
								[
									{
										value: "off",
										title: "Off",
										detail: "Post Brain doesn't read comments.",
									},
									{
										value: "ask",
										title: "Ask me first",
										detail:
											"Every comment comes to you with a suggested reply. Nothing is sent until you approve.",
									},
									{
										value: "auto",
										title: "Reply automatically",
										detail:
											"Common questions and thanks are answered. If it's unsure, it says you'll get back to them and tells you.",
									},
								] as const
							).map((option) => (
								<label
									key={option.value}
									className={cn(
										"flex cursor-pointer flex-col gap-0.5 rounded-lg border p-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
										replies.mode === option.value
											? "border-brand ring-1 ring-brand"
											: "hover:border-foreground/30",
										readOnly && "cursor-default opacity-70",
									)}
								>
									<input
										type="radio"
										name="reply-mode"
										className="sr-only"
										value={option.value}
										checked={replies.mode === option.value}
										disabled={readOnly}
										onChange={() => setReplies({ mode: option.value })}
									/>
									<span className="font-medium">{option.title}</span>
									<span className="type-caption text-muted-foreground">
										{option.detail}
									</span>
								</label>
							))}
						</div>
					</fieldset>
					<Field
						id="reply-guide"
						label="What to know when replying"
						hint="Prices, opening hours, how to order, links, what never to promise. The AI only answers from this and your brand profile."
					>
						<Textarea
							id="reply-guide"
							rows={5}
							maxLength={4000}
							value={replies.guide}
							disabled={readOnly}
							placeholder="e.g. Delivery in Addis is free over 1,000 birr. Orders by DM or on 0911…. Never discuss refunds in public; ask them to DM us."
							onChange={(event) => setReplies({ guide: event.target.value })}
						/>
					</Field>
					<Field
						id="reply-holding"
						label="When it isn't sure"
						hint="Sent on automatic when the answer needs you. Leave empty for a friendly default."
					>
						<Input
							id="reply-holding"
							maxLength={300}
							value={replies.holding}
							disabled={readOnly}
							placeholder="Thanks for asking! We'll get back to you shortly."
							onChange={(event) => setReplies({ holding: event.target.value })}
						/>
					</Field>
				</div>
			</Panel>

			{readOnly ? null : (
				<div className="sticky bottom-0 z-10 -mx-brand-4 flex items-center gap-brand-4 border-t bg-background/90 px-brand-4 py-3 backdrop-blur-md sm:mx-0 sm:rounded-lg sm:border">
					<Button type="submit" disabled={save.isPending}>
						{save.isPending ? "Saving…" : "Save look & posting"}
					</Button>
					<SaveStatus success={save.isSuccess} error={save.error} />
				</div>
			)}
		</form>
	);
}

/** Drops empty strings so the schema sees "not set", not "set to nothing". */
function clean(visual: VisualIdentity): VisualIdentity {
	const text = (value: string | undefined) => value?.trim() || undefined;
	const colors = Object.fromEntries(
		Object.entries(visual.colors ?? {}).filter(([, value]) =>
			/^#[0-9a-f]{6}$/i.test(value ?? ""),
		),
	);
	return {
		...visual,
		colors,
		fonts: {
			heading: text(visual.fonts?.heading),
			body: text(visual.fonts?.body),
		},
		tagline: text(visual.tagline),
		imageStyle: text(visual.imageStyle),
	};
}

function Field({
	id,
	label,
	hint,
	children,
}: {
	id: string;
	label: string;
	hint?: string;
	children: ReactNode;
}) {
	return (
		<FormField htmlFor={id} label={label} hint={hint}>
			{children}
		</FormField>
	);
}

function ColorField({
	id,
	label,
	value,
	disabled,
	onChange,
}: {
	id: string;
	label: string;
	value: string;
	disabled: boolean;
	onChange: (value: string) => void;
}) {
	const valid = /^#[0-9a-f]{6}$/i.test(value);
	return (
		<Field id={id} label={label}>
			<div className="flex items-center gap-2">
				<input
					type="color"
					aria-label={`${label} colour picker`}
					className="size-9 shrink-0 cursor-pointer rounded border bg-transparent p-0.5 disabled:cursor-not-allowed"
					value={valid ? value : "#000000"}
					disabled={disabled}
					onChange={(e) => onChange(e.target.value)}
				/>
				<Input
					id={id}
					value={value}
					placeholder="#000000"
					maxLength={7}
					className="font-mono"
					disabled={disabled}
					aria-invalid={value !== "" && !valid}
					onChange={(e) => onChange(e.target.value.trim())}
				/>
			</div>
		</Field>
	);
}

function NumberField({
	id,
	label,
	min,
	max,
	value,
	disabled,
	onChange,
}: {
	id: string;
	label: string;
	min: number;
	max: number;
	value: number;
	disabled: boolean;
	onChange: (value: number) => void;
}) {
	return (
		<Field id={id} label={label}>
			<Input
				id={id}
				type="number"
				min={min}
				max={max}
				value={value}
				disabled={disabled}
				onChange={(e) => {
					const n = Number(e.target.value);
					if (Number.isInteger(n)) onChange(Math.min(max, Math.max(min, n)));
				}}
			/>
		</Field>
	);
}

function UploadButton({
	orgId,
	kind,
	label,
	multiple = false,
	onUploaded,
}: {
	orgId: string;
	kind: "logo" | "photo";
	label: string;
	multiple?: boolean;
	onUploaded: (ids: string[]) => void;
}) {
	const input = useRef<HTMLInputElement>(null);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function upload(files: FileList) {
		setPending(true);
		setError(null);
		try {
			const form = new FormData();
			form.set("orgId", orgId);
			form.set("kind", kind);
			for (const file of Array.from(files)) form.append("files", file);
			const response = await fetch("/api/brand/assets", {
				method: "POST",
				body: form,
			});
			const body = (await response.json().catch(() => ({}))) as {
				created?: { id: string }[];
				error?: string;
			};
			// Some files may have landed before one failed; show those too.
			onUploaded((body.created ?? []).map((c) => c.id));
			if (!response.ok) throw new Error(body.error ?? "Upload failed.");
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setPending(false);
			if (input.current) input.current.value = "";
		}
	}

	return (
		<div className="flex flex-wrap items-center gap-brand-4">
			<input
				ref={input}
				type="file"
				accept={
					kind === "logo" ? "image/png,image/webp,image/svg+xml" : "image/*"
				}
				multiple={multiple}
				className="hidden"
				onChange={(e) => {
					if (e.target.files?.length) upload(e.target.files);
				}}
			/>
			<Button
				type="button"
				variant="outline"
				disabled={pending}
				onClick={() => input.current?.click()}
			>
				{kind === "logo" ? <Upload aria-hidden /> : <ImagePlus aria-hidden />}
				{pending ? "Uploading…" : label}
			</Button>
			{error ? (
				<p className="type-caption text-destructive" role="alert">
					{error}
				</p>
			) : null}
		</div>
	);
}

function useDeleteAsset(orgId: string, assetId: string, onDeleted: () => void) {
	return useMutation({
		mutationFn: () => deleteBrandAsset({ data: { orgId, assetId } }),
		onSuccess: onDeleted,
	});
}

function LogoChoice({
	logo,
	orgId,
	readOnly,
	isMain,
	isDark,
	onMain,
	onDark,
	onDeleted,
}: {
	logo: BrandAssetView;
	orgId: string;
	readOnly: boolean;
	isMain: boolean;
	isDark: boolean;
	onMain: () => void;
	onDark: () => void;
	onDeleted: () => void;
}) {
	const remove = useDeleteAsset(orgId, logo.id, onDeleted);
	return (
		<div className="w-40 space-y-2 rounded-md border p-2">
			<div className="flex h-24 items-center justify-center rounded bg-[repeating-conic-gradient(var(--color-muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px]">
				<img
					src={logo.url}
					alt={logo.label ?? "Logo"}
					className="max-h-20 max-w-full object-contain"
				/>
			</div>
			{readOnly ? (
				<p className="type-caption text-muted-foreground">
					{isMain ? "Main logo" : isDark ? "On dark" : logo.label}
				</p>
			) : (
				<div className="flex flex-wrap gap-1">
					<Button
						type="button"
						size="sm"
						variant={isMain ? "default" : "outline"}
						onClick={onMain}
					>
						Main
					</Button>
					<Button
						type="button"
						size="sm"
						variant={isDark ? "default" : "outline"}
						onClick={onDark}
						title="Used on dark images"
					>
						On dark
					</Button>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						aria-label="Remove logo"
						disabled={remove.isPending}
						onClick={() => remove.mutate()}
					>
						<Trash2 aria-hidden />
					</Button>
				</div>
			)}
		</div>
	);
}

function AssetTile({
	asset,
	orgId,
	readOnly,
	onDeleted,
}: {
	asset: BrandAssetView;
	orgId: string;
	readOnly: boolean;
	onDeleted: () => void;
}) {
	const remove = useDeleteAsset(orgId, asset.id, onDeleted);
	return (
		<div className="group relative aspect-square overflow-hidden rounded-md border bg-muted">
			<img
				src={asset.url}
				alt={asset.label ?? "Brand photo"}
				loading="lazy"
				className="size-full object-cover"
			/>
			{readOnly ? null : (
				<button
					type="button"
					aria-label={`Remove ${asset.label ?? "photo"}`}
					disabled={remove.isPending}
					onClick={() => remove.mutate()}
					className="absolute top-1 right-1 rounded bg-background/90 p-1 opacity-0 shadow transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
				>
					<Trash2 className="size-4" aria-hidden />
				</button>
			)}
		</div>
	);
}
