import {
	DEFAULT_POSTING,
	defaultLanguage,
	type Language,
	POST_CHANNEL_LABELS,
	type PostChannel,
	type PostingSettings,
	resolvePosting,
	type VisualBrief,
	videoBriefSchema,
} from "@et/core";
import { generateObject } from "ai";
import { z } from "zod";
import type { CallCost } from "../cost.ts";
import { estimateCost } from "../cost.ts";
import {
	assertModelUsable,
	resolveModel,
	resolveModelId,
} from "../models/registry.ts";
import type { BrandContext } from "./content.ts";

export const WEEKDAYS = [
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
	"Sunday",
] as const;

/**
 * Flat optional fields rather than a discriminated union: structured output
 * from several providers handles unions badly, and a post whose visual is
 * missing can be repaired after the fact (see `toPlannedPost`).
 *
 * No length limits here. A model that runs a few characters over a `.max()`
 * fails the whole call, and one long caption used to cost the entire week.
 * Lengths are enforced afterwards, by trimming, in `toPlannedPost`.
 */
function plannedPostSchema(channels: readonly [PostChannel, ...PostChannel[]]) {
	return z.object({
		day: z.enum(WEEKDAYS),
		/** One line on why this post exists, for the human deciding. */
		angle: z.string(),
		format: z.enum(["text", "image", "video"]),
		channel: z.enum(channels),
		/** The draft itself, ready to approve. For a video, the caption. */
		body: z.string(),
		/** Image posts: the picture, for an image model. */
		imageConcept: z.string().optional(),
		/** Image posts: at most a few words printed on the picture. */
		onImageText: z.string().optional(),
		/** Video posts: the brief for whoever makes the video. */
		video: z
			.object({
				hook: z.string(),
				scenes: z.array(
					z.object({
						seconds: z.number(),
						visual: z.string(),
						onScreenText: z.string().optional(),
					}),
				),
				durationSecs: z.number(),
				voiceover: z.string().optional(),
				assetsNeeded: z.array(z.string()),
			})
			.optional(),
	});
}

/** Cuts at a word boundary near `max`, with an ellipsis when anything went. */
function clip(text: string, max: number): string {
	const trimmed = text.trim();
	if (trimmed.length <= max) return trimmed;
	const cut = trimmed.slice(0, max - 1);
	const space = cut.lastIndexOf(" ");
	return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

/** Brings a model's video brief inside the stored limits, or null if it is unusable. */
function toVideoBrief(
	raw: NonNullable<RawPlannedPost["video"]>,
): VisualBrief | null {
	const parsed = videoBriefSchema.safeParse({
		kind: "video",
		hook: clip(raw.hook, 200),
		scenes: raw.scenes.slice(0, 10).map((scene) => ({
			seconds: clamp(scene.seconds, 0.5, 60),
			visual: clip(scene.visual, 300),
			onScreenText: scene.onScreenText
				? clip(scene.onScreenText, 80)
				: undefined,
		})),
		durationSecs: clamp(Math.round(raw.durationSecs), 3, 120),
		voiceover: raw.voiceover ? clip(raw.voiceover, 800) : undefined,
		assetsNeeded: raw.assetsNeeded.slice(0, 10).map((a) => clip(a, 200)),
	});
	return parsed.success ? parsed.data : null;
}

type RawPlannedPost = z.infer<ReturnType<typeof plannedPostSchema>>;

export type PlannedPost = {
	day: (typeof WEEKDAYS)[number];
	angle: string;
	format: "text" | "image" | "video";
	channel: PostChannel;
	body: string;
	visual: VisualBrief | null;
};

/** Normalises what the model returned; a format without its brief degrades. */
function toPlannedPost(raw: RawPlannedPost): PlannedPost {
	const base = {
		day: raw.day,
		angle: clip(raw.angle, 200),
		channel: raw.channel,
		body: clip(raw.body, 1200),
	};
	const video =
		raw.format === "video" && raw.video ? toVideoBrief(raw.video) : null;
	if (video) return { ...base, format: "video", visual: video };
	if (
		(raw.format === "image" || raw.format === "video") &&
		raw.imageConcept &&
		raw.imageConcept.trim().length >= 10
	) {
		return {
			...base,
			format: "image",
			visual: {
				kind: "image",
				concept: clip(raw.imageConcept, 600),
				onImageText: raw.onImageText?.trim()
					? clip(raw.onImageText, 60)
					: undefined,
			},
		};
	}
	return { ...base, format: "text", visual: null };
}

export type WeekPlan = {
	posts: PlannedPost[];
	cost: CallCost;
	modelId: string;
	language: Language;
};

/**
 * Plans a week of posts.
 *
 * Structured output rather than prose: each post becomes its own approvable
 * draft, so the model has to commit to discrete items instead of returning an
 * essay someone then has to split up.
 *
 * Runs on the balanced tier. Planning is once a week and shapes everything
 * posted after it, which is a different economy from drafting a single caption
 * — and a weak plan wastes a human's whole week, not one approval.
 */
export async function planWeek(options: {
	brand: BrandContext;
	/** Posts already published or approved recently, so the plan does not repeat them. */
	recent?: readonly string[];
	language?: Language;
	weekStarting: Date;
	/** Channels and weekly mix. Defaults to `DEFAULT_POSTING`. */
	posting?: PostingSettings | null;
	/** From the brand kit: how images should feel. */
	imageStyle?: string;
}): Promise<WeekPlan> {
	const language = options.language ?? defaultLanguage();
	const modelId = resolveModelId("balanced");
	assertModelUsable(modelId);

	const posting = resolvePosting(options.posting ?? DEFAULT_POSTING);
	const channels = posting.channels as [PostChannel, ...PostChannel[]];
	const textPosts =
		posting.postsPerWeek - posting.imagesPerWeek - posting.videosPerWeek;

	const recent =
		options.recent && options.recent.length > 0
			? [
					"",
					"Already posted recently — do not repeat these, and do not rephrase them:",
					...options.recent.map((post) => `- ${post}`),
				]
			: [];

	const brandFacts = [
		`Brand: ${options.brand.name}`,
		options.brand.summary ? `What it is: ${options.brand.summary}` : null,
		options.brand.voice
			? `Voice: ${JSON.stringify(options.brand.voice)}`
			: null,
		options.brand.audience
			? `Audience: ${JSON.stringify(options.brand.audience)}`
			: null,
		options.brand.services
			? `Services: ${JSON.stringify(options.brand.services)}`
			: null,
	].filter((line): line is string => line !== null);

	const request = {
		model: resolveModel(modelId),
		schema: z.object({ posts: z.array(plannedPostSchema(channels)) }),
		system: [
			`You plan a week of social media posts for ${options.brand.name}.`,
			"",
			...brandFacts,
			...recent,
			"",
			`Write every post in ${language.promptName}.`,
			"",
			"Rules:",
			`- ${posting.postsPerWeek} posts, on different days: ${posting.imagesPerWeek} with an image, ${posting.videosPerWeek} with a video, ${Math.max(0, textPosts)} text only.`,
			`- Channels: ${channels.map((c) => POST_CHANNEL_LABELS[c]).join(", ")}. Pick the best one for each post: TikTok only for video; LinkedIn for professional, business-facing posts; Instagram for visual posts; Facebook for community and events.`,
			"- Vary the purpose: something useful, something human, something that asks for business. Not five adverts.",
			"- Each post must stand on its own. No 'part 2 of'.",
			"- Do not invent facts: no dates, prices, venues, names or numbers you were not given.",
			"- Keep each post short enough to read on a phone without tapping 'more': under 1,000 characters.",
			"- Instagram posts always carry an image or a video, never text only.",
			"",
			"Image posts: fill imageConcept with one concrete paragraph describing the picture for an image model — subject, setting, light, composition. No logos (the real logo is added afterwards; keep the bottom-right corner uncluttered). No readable text except onImageText, which is optional and at most 6 words. Never depict real, named people.",
			options.imageStyle
				? `Image style for this brand: ${options.imageStyle}`
				: "",
			"Video posts: fill video with a brief a human editor can shoot or assemble in an hour: a hook for the first two seconds, 3-6 scenes with seconds, what is on screen and any on-screen text, a total duration of 10-30 seconds, an optional voiceover, and assetsNeeded — the photos or clips the team must supply (e.g. 'three short clips of last Saturday's crowd'). Vertical 9:16. The body is the caption.",
			"Text posts: leave imageConcept and video empty.",
		]
			.filter((line, index, lines) => line !== "" || lines[index - 1] !== "")
			.join("\n"),
		prompt: `Plan the week beginning ${options.weekStarting.toISOString().slice(0, 10)}.`,
	};

	// One retry, cooler: a malformed answer is usually a one-off, and losing
	// the week to it is far worse than a second call.
	const result = await generateObject({ ...request, temperature: 0.9 }).catch(
		() => generateObject({ ...request, temperature: 0.6 }),
	);
	const usable = result.object.posts.filter(
		(post) => post.body.trim().length >= 10,
	);
	if (usable.length === 0) {
		throw new Error("The plan came back empty.");
	}

	return {
		posts: usable.slice(0, posting.postsPerWeek + 1).map(toPlannedPost),
		cost: estimateCost(modelId, result.usage),
		modelId,
		language,
	};
}

/** Monday of the week containing `date`, at midnight UTC. */
export function weekStart(date: Date): Date {
	const monday = new Date(
		Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
	);
	// getUTCDay: 0 is Sunday, so Sunday belongs to the week that began six days ago.
	const offset = (monday.getUTCDay() + 6) % 7;
	monday.setUTCDate(monday.getUTCDate() - offset);
	return monday;
}
