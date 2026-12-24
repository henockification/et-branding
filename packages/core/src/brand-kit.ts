import { z } from "zod";

/**
 * The brand's look, and how it wants to post.
 *
 * Kept apart from the voice/audience half of the Brand Brain because it is read
 * by different things: the look goes to image generation and to the brand-kit
 * export (for whatever tool the videos are made in), the posting settings go to
 * the weekly planner. Both are JSON columns, so new fields need no migration.
 */

const hex = z
	.string()
	.trim()
	.regex(/^#[0-9a-f]{6}$/i, "Use a hex colour like #1a2b3c");

export const BRAND_COLOR_ROLES = [
	"primary",
	"secondary",
	"accent",
	"background",
	"text",
] as const;
export type BrandColorRole = (typeof BRAND_COLOR_ROLES)[number];

export const visualIdentitySchema = z.object({
	colors: z
		.object({
			primary: hex.optional(),
			secondary: hex.optional(),
			accent: hex.optional(),
			background: hex.optional(),
			text: hex.optional(),
		} satisfies Record<BrandColorRole, unknown>)
		.optional(),
	fonts: z
		.object({
			heading: z.string().trim().max(80).optional(),
			body: z.string().trim().max(80).optional(),
		})
		.optional(),
	/** The brand's own line, e.g. "Feel the pulse of Addis". */
	tagline: z.string().trim().max(160).optional(),
	/** How images should feel: "bold, nightlife, high contrast, warm light". */
	imageStyle: z.string().trim().max(4000).optional(),
	/** `brand_assets` ids. The dark variant is stamped on light images and vice versa. */
	logoAssetId: z.string().uuid().optional(),
	logoOnDarkAssetId: z.string().uuid().optional(),
});
export type VisualIdentity = z.infer<typeof visualIdentitySchema>;

/** Where a brand posts. Mirrors the `content_channel` enum, minus "other". */
export const POST_CHANNELS = [
	"facebook",
	"instagram",
	"tiktok",
	"linkedin",
	"telegram",
] as const;
export type PostChannel = (typeof POST_CHANNELS)[number];

export const POST_CHANNEL_LABELS: Record<PostChannel, string> = {
	facebook: "Facebook",
	instagram: "Instagram",
	tiktok: "TikTok",
	linkedin: "LinkedIn",
	telegram: "Telegram",
};

/** What a post carries besides its words. */
export const POST_FORMATS = ["text", "image", "video"] as const;
export type PostFormat = (typeof POST_FORMATS)[number];

/**
 * Answering comments on the brand's posts.
 * - `off`: comments are left alone.
 * - `ask`: every reply waits for a person. The way to start, to see how it
 *   answers.
 * - `auto`: common comments are answered straight away; unsure ones get a
 *   "we'll get back to you"; sensitive ones still wait for a person.
 */
export const COMMENT_REPLY_MODES = ["off", "ask", "auto"] as const;
export type CommentReplyMode = (typeof COMMENT_REPLY_MODES)[number];

export const replySettingsSchema = z.object({
	mode: z.enum(COMMENT_REPLY_MODES).optional(),
	/**
	 * What replies may rely on: opening hours, prices, how to book, where to
	 * find you, what never to say. Replies only state facts from here and the
	 * brand profile.
	 */
	guide: z.string().trim().max(4000).optional(),
	/** The "we'll get back to you" line, in the brand's words. */
	holding: z.string().trim().max(300).optional(),
});
export type ReplySettings = z.infer<typeof replySettingsSchema>;

export const DEFAULT_REPLIES: Required<ReplySettings> = {
	mode: "off",
	guide: "",
	holding: "",
};

export function resolveReplies(
	settings: ReplySettings | null | undefined,
): Required<ReplySettings> {
	return { ...DEFAULT_REPLIES, ...(settings ?? {}) };
}

/**
 * What a paid ad is for, so platforms and audiences are compared on what the
 * brand actually wants from its money.
 */
export const AD_GOALS = [
	"reach",
	"clicks",
	"leads",
	"messages",
	"registrations",
] as const;
export type AdGoal = (typeof AD_GOALS)[number];

export const AD_GOAL_LABELS: Record<AdGoal, { label: string; unit: string }> = {
	reach: { label: "Reach (views)", unit: "1,000 views" },
	clicks: { label: "Link clicks", unit: "click" },
	leads: { label: "Leads", unit: "lead" },
	messages: { label: "Messages", unit: "conversation" },
	registrations: { label: "Registrations", unit: "registration" },
};

export const adSettingsSchema = z.object({
	goal: z.enum(AD_GOALS).optional(),
	/** Roughly what the brand spends on ads a month, in the ad account's currency. */
	monthlyBudget: z.number().int().min(0).max(100_000_000).optional(),
	/**
	 * The most boosts launched from Post Brain may add up to in a calendar
	 * month, in the ad account's currency. Unset: boosting is off.
	 */
	boostCap: z.number().int().min(0).max(100_000_000).optional(),
});
export type AdSettings = z.infer<typeof adSettingsSchema>;

export function resolveAds(settings: AdSettings | null | undefined): {
	goal: AdGoal;
	monthlyBudget: number | null;
	boostCap: number | null;
} {
	return {
		goal: settings?.goal ?? "clicks",
		monthlyBudget: settings?.monthlyBudget ?? null,
		boostCap: settings?.boostCap ?? null,
	};
}

export const postingSettingsSchema = z.object({
	channels: z.array(z.enum(POST_CHANNELS)).max(POST_CHANNELS.length).optional(),
	/** Posts per week the planner aims for. */
	postsPerWeek: z.number().int().min(3).max(7).optional(),
	/** Roughly how many of those carry an image or a video. The rest are text. */
	imagesPerWeek: z.number().int().min(0).max(7).optional(),
	videosPerWeek: z.number().int().min(0).max(7).optional(),
	/** Generate the image for image posts automatically (spends Marketing credits). */
	autoImages: z.boolean().optional(),
	/**
	 * One idea on several channels: a caption written for each channel, or
	 * the same caption everywhere.
	 */
	captions: z.enum(["adapted", "same"]).optional(),
	/** Comment replies. Kept with posting: it is how the brand shows up. */
	replies: replySettingsSchema.optional(),
	/** Ads Insights: what the brand's ads are for. */
	ads: adSettingsSchema.optional(),
});
export type PostingSettings = z.infer<typeof postingSettingsSchema>;

export const DEFAULT_POSTING: Required<PostingSettings> = {
	channels: ["facebook", "instagram"],
	postsPerWeek: 5,
	imagesPerWeek: 2,
	videosPerWeek: 1,
	autoImages: true,
	captions: "adapted",
	replies: DEFAULT_REPLIES,
	ads: {},
};

/** Fills in what the brand has not set, and keeps the counts consistent. */
export function resolvePosting(
	settings: PostingSettings | null | undefined,
): Required<PostingSettings> {
	const merged = {
		...DEFAULT_POSTING,
		...(settings ?? {}),
		replies: resolveReplies(settings?.replies),
	};
	const channels =
		merged.channels.length > 0 ? merged.channels : DEFAULT_POSTING.channels;
	const videos = Math.min(merged.videosPerWeek, merged.postsPerWeek);
	const images = Math.min(merged.imagesPerWeek, merged.postsPerWeek - videos);
	return { ...merged, channels, videosPerWeek: videos, imagesPerWeek: images };
}

/** The shape image posts are generated in, per channel. Feeds prefer portrait. */
export function imageAspectFor(channel: PostChannel | "other"): "4:5" | "1:1" {
	return channel === "linkedin" ? "1:1" : "4:5";
}

/** What the planner writes for an image post. */
export const imageBriefSchema = z.object({
	kind: z.literal("image"),
	/** The picture, described for an image model. */
	concept: z.string().min(10).max(600),
	/** At most a few words printed on the image. Empty for none. */
	onImageText: z.string().max(60).optional(),
});

/** What the planner writes for a video post, for whoever makes the video. */
export const videoBriefSchema = z.object({
	kind: z.literal("video"),
	/** The first two seconds: what stops the scroll. */
	hook: z.string().min(3).max(200),
	scenes: z
		.array(
			z.object({
				seconds: z.number().min(0.5).max(60),
				visual: z.string().min(3).max(300),
				onScreenText: z.string().max(80).optional(),
			}),
		)
		.min(1)
		.max(10),
	durationSecs: z.number().int().min(3).max(120),
	/** Spoken words, if any. */
	voiceover: z.string().max(800).optional(),
	/** What the human has to supply: "3 clips of the crowd", "the DJ's photo". */
	assetsNeeded: z.array(z.string().max(200)).max(10),
});

export const visualBriefSchema = z.discriminatedUnion("kind", [
	imageBriefSchema,
	videoBriefSchema,
]);
export type ImageBrief = z.infer<typeof imageBriefSchema>;
export type VideoBrief = z.infer<typeof videoBriefSchema>;
export type VisualBrief = z.infer<typeof visualBriefSchema>;
