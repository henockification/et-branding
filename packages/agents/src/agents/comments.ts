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

/**
 * Reads one comment on a brand's post and decides what to do about it.
 *
 * The model sorts and drafts; it never decides on its own to say something
 * risky. Code, not the model, turns the category into an action: only
 * `answer` can ever go out without a person, and only when the workspace
 * allows it.
 */

export const COMMENT_CATEGORIES = [
	"answer",
	"unsure",
	"sensitive",
	"spam",
	"no_reply",
] as const;
export type CommentCategory = (typeof COMMENT_CATEGORIES)[number];

const triageSchema = z.object({
	category: z.enum(COMMENT_CATEGORIES),
	/** One short line on why, for the person reviewing. */
	reason: z.string(),
	/** The reply, in the commenter's language. Empty for spam and no_reply. */
	reply: z.string(),
});

export type CommentTriage = {
	category: CommentCategory;
	reason: string;
	reply: string;
	cost: CallCost;
	modelId: string;
};

export async function triageComment(input: {
	brand: BrandContext;
	/** The brand's own reply guide: facts, prices, hours, what never to say. */
	guide: string;
	/** The brand's "we'll get back to you" line, if it wrote one. */
	holding: string;
	platform: "facebook" | "instagram" | "linkedin" | "tiktok";
	/** The post the comment is on, when known. */
	post: string | null;
	/** The comment it answers, when it is a reply in a thread. */
	parent: string | null;
	comment: { author: string | null; message: string };
	/** Replies people approved or wrote before: the voice to match. */
	examples: readonly { comment: string; reply: string }[];
}): Promise<CommentTriage> {
	const modelId = resolveModelId("balanced");
	assertModelUsable(modelId);

	const facts = [
		`Brand: ${input.brand.name}`,
		input.brand.summary ? `What it is: ${input.brand.summary}` : null,
		input.brand.voice ? `Voice: ${JSON.stringify(input.brand.voice)}` : null,
		input.brand.services
			? `Services: ${JSON.stringify(input.brand.services)}`
			: null,
		input.guide.trim()
			? `The brand's reply guide (the only source for facts like prices, hours, places, how to book):\n${input.guide.trim()}`
			: "The brand has written no reply guide yet, so you know no prices, hours, addresses or booking details.",
	].filter((line): line is string => line !== null);

	const examples =
		input.examples.length > 0
			? [
					"",
					"Replies the brand's team approved or wrote — match their tone:",
					...input.examples.map(
						(e) => `- Comment: ${e.comment}\n  Reply: ${e.reply}`,
					),
				]
			: [];

	const system = [
		`You manage the comments on ${input.brand.name}'s ${input.platform} posts.`,
		"",
		...facts,
		...examples,
		"",
		"Sort the comment into exactly one category:",
		"- answer: praise, thanks, simple greetings, or a common question whose answer is fully stated above. Reply warmly and briefly.",
		"- unsure: a genuine question or request you cannot answer with certainty from the information above (availability, a price not listed, a custom request). Do not guess.",
		"- sensitive: a complaint, a refund or payment problem, anger, a safety, legal or health issue, anything about a specific person or their personal data, politics or religion, or anything where a wrong word could embarrass the brand. Draft a calm, caring reply that invites them to continue privately, but it will be checked by a person first.",
		"- spam: scams, suspicious links, crypto or follower offers, bots, insults or harassment aimed at anyone.",
		"- no_reply: nothing that needs an answer — only tagging friends, a lone emoji or sticker, or a conversation between other people.",
		"",
		"Rules for the reply:",
		"- Write in the language of the comment (Amharic gets Amharic, English gets English).",
		"- One to three short sentences. No hashtags. At most one emoji, only if the brand's voice uses them.",
		"- Never invent facts: no prices, dates, times, addresses, phone numbers or promises that are not stated above.",
		"- Never argue, never blame the customer, never share anyone's personal details.",
		"- Address them by first name only when it reads naturally.",
		input.holding.trim()
			? `- For unsure, the reply is this line, in the comment's language: "${input.holding.trim()}"`
			: "- For unsure, reply with a short thank-you that says the team will get back to them soon.",
		"- For spam and no_reply, leave the reply empty.",
		"",
		"When in doubt between answer and unsure, choose unsure. When in doubt between unsure and sensitive, choose sensitive.",
	].join("\n");

	const prompt = [
		input.post
			? `The post:\n${input.post.slice(0, 1500)}`
			: "The post: (not available)",
		input.parent
			? `\nThe comment it replies to:\n${input.parent.slice(0, 500)}`
			: "",
		`\nThe comment, from ${input.comment.author ?? "someone"}:\n${input.comment.message.slice(0, 2000)}`,
	].join("\n");

	const result = await generateObject({
		model: resolveModel(modelId),
		schema: triageSchema,
		system,
		prompt,
		temperature: 0.3,
	});

	const category = result.object.category;
	return {
		category,
		reason: result.object.reason.trim().slice(0, 300),
		reply:
			category === "spam" || category === "no_reply"
				? ""
				: result.object.reply.trim().slice(0, 1000),
		cost: estimateCost(modelId, result.usage),
		modelId,
	};
}
