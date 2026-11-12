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
 */
function plannedPostSchema(channels: readonly [PostChannel, ...PostChannel[]]) {
	return z.object({
		day: z.enum(WEEKDAYS),
		/** One line on why this post exists, for the human deciding. */
		angle: z.string().min(3).max(200),
		format: z.enum(["text", "image", "video"]),
		channel: z.enum(channels),
		/** The draft itself, ready to approve. For a video, the caption. */
		body: z.string().min(10).max(1200),
		/** Image posts: the picture, for an image model. */
		imageConcept: z.string().max(600).optional(),
		/** Image posts: at most a few words printed on the picture. */
		onImageText: z.string().max(60).optional(),
		/** Video posts: the brief for whoever makes the video. */
		video: videoBriefSchema.omit({ kind: true }).optional(),
	});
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
		angle: raw.angle,
		channel: raw.channel,
		body: raw.body,
	};
	if (raw.format === "video" && raw.video) {
		return {
			...base,
			format: "video",
			visual: { kind: "video", ...raw.video },
		};
	}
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
				concept: raw.imageConcept.trim(),
				onImageText: raw.onImageText?.trim() || undefined,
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

	const result = await generateObject({
		model: resolveModel(modelId),
		schema: z.object({
			posts: z
				.array(plannedPostSchema(channels))
				.min(3)
				.max(posting.postsPerWeek + 1),
		}),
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
			"- Keep each post short enough to read on a phone without tapping 'more'.",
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
		temperature: 0.9,
	});

	return {
		posts: result.object.posts.map(toPlannedPost),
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
