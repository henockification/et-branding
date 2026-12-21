import { generateImage, toDataUrl } from "@et/agents";
import {
	type ImageBrief,
	imageAspectFor,
	imageBriefSchema,
	type PostChannel,
	type VisualIdentity,
} from "@et/core";
import {
	and,
	asc,
	brandAsset,
	brandProfile,
	type ContentMedia,
	contentItem,
	eq,
	getDb,
	inArray,
	type MarketingGeneration,
	marketingGeneration,
	organization,
	orgModule,
	sql,
} from "@et/db";
import { escapeHtml, formatRef } from "@et/telegram";
import { loadBrandKit, loadLogo } from "#/server/brand-kit-store";
import { RequestError } from "#/server/errors";
import { fail, transition } from "#/server/marketing/pipeline";
import {
	getPhoto,
	imageSize,
	marketingKeys,
	putMedia,
	stampLogo,
} from "#/server/media";
import { hasModule, spendCredits } from "#/server/modules";
import { postingPilotOrgs } from "#/server/pilot";
import { spreadMedia } from "#/server/post-groups";
import { getTelegram } from "#/server/telegram/client";
import { formatLine, generatedImageKeyboard } from "#/server/telegram/context";
import { approverChats } from "#/server/telegram/recipients";

/**
 * Pictures for image posts.
 *
 * Runs on the Marketing Studio rails — a `marketing_generations` row with a
 * `content_item_id` instead of a product, one credit, refunded on failure —
 * but builds its own prompt: the planner already wrote the concept, so no
 * brief step is needed.
 *
 * The daily picture run picks posts up a couple at a time (`fillPostImages`),
 * soonest first, rather than making a whole week's images inside the
 * planner's run, which keeps each invocation small enough for the Workers
 * free plan. The post's own "make picture" action works at any time.
 */

const POST_IMAGE_CREDITS = 1;

/** Brand photos handed to the image model as references. Few: each costs CPU to encode. */
const MAX_REFERENCES = 3;

/**
 * Per daily run. Two: a generation is ~15 outbound requests (database,
 * provider, Telegram) and the free plan allows 50 per run, leaving room for
 * the settling step before it. Soonest first, so a typical week keeps up.
 */
const IMAGES_PER_RUN = 2;

/** After a failure, leave the post alone this long before trying again. */
const RETRY_AFTER_HOURS = 6;

export type PostImageOutcome =
	| { status: "done"; generationId: string }
	| { status: "skipped"; reason: string }
	| { status: "failed"; reason: string };

/** Everything the image model is told, built from the plan and the brand kit. */
export function postImagePrompt(options: {
	brief: ImageBrief;
	brandName: string;
	visual: VisualIdentity;
	aspectRatio: string;
	hasReferences: boolean;
}): string {
	const { brief, visual } = options;
	const palette = Object.entries(visual.colors ?? {})
		.filter(([, hex]) => Boolean(hex))
		.map(([role, hex]) => `${role} ${hex}`)
		.join(", ");
	const text = brief.onImageText?.trim();

	return [
		brief.concept,
		`Made for ${options.brandName}'s social media.`,
		visual.imageStyle ? `Style guide:\n${visual.imageStyle}` : "",
		palette
			? `Brand colours (${palette}): weave them in naturally through light, props, clothing or graphic accents. Do not just tint the photo.`
			: "",
		options.hasReferences
			? "The reference photos show the brand's real setting and people. Match their look, place and atmosphere, but compose a new picture."
			: "",
		text
			? `The only text in the image is "${text}", in large, clean, legible type${visual.fonts?.heading ? ` like ${visual.fonts.heading}` : ""}. Spell it exactly.`
			: "No text, letters, numbers or watermarks anywhere in the image.",
		"No logos or brand marks. Keep the bottom-right corner calm and uncluttered: the real logo is placed there afterwards.",
		"Never depict a real, identifiable public figure.",
		`Framed for ${options.aspectRatio}. High quality, natural, not stock-photo looking.`,
	]
		.filter(Boolean)
		.join("\n");
}

async function brandReferences(orgId: string): Promise<string[]> {
	const photos = await getDb()
		.select({ key: brandAsset.key })
		.from(brandAsset)
		.where(and(eq(brandAsset.orgId, orgId), eq(brandAsset.kind, "photo")))
		.orderBy(asc(brandAsset.createdAt));

	// A different few each time, so a week of images does not echo one photo.
	const chosen = photos
		.map((photo) => ({ photo, order: Math.random() }))
		.sort((a, b) => a.order - b.order)
		.slice(0, MAX_REFERENCES);

	const urls: string[] = [];
	for (const { photo } of chosen) {
		const jpeg = await getPhoto(photo.key);
		if (jpeg) urls.push(toDataUrl(jpeg, "image/jpeg"));
	}
	return urls;
}

/**
 * Makes (or remakes) the picture for one image post and attaches it, replacing
 * any earlier generated picture. Never throws for expected refusals; those come
 * back as `skipped`.
 */
export async function generatePostImage(
	itemId: string,
	options: { userId: string | null; notify?: boolean },
): Promise<PostImageOutcome> {
	const db = getDb();
	const [item] = await db
		.select({
			id: contentItem.id,
			orgId: contentItem.orgId,
			status: contentItem.status,
			channel: contentItem.channel,
			plannedFor: contentItem.plannedFor,
			angle: contentItem.angle,
			visualBrief: contentItem.visualBrief,
			body: contentItem.body,
			brandName: brandProfile.name,
		})
		.from(contentItem)
		.leftJoin(brandProfile, eq(brandProfile.orgId, contentItem.orgId))
		.where(eq(contentItem.id, itemId))
		.limit(1);

	if (!item) return { status: "skipped", reason: "post not found" };
	if (item.status === "rejected" || item.status === "published") {
		return { status: "skipped", reason: `post is ${item.status}` };
	}

	// A post planned before images existed, or switched to image by a person,
	// has no concept yet: the post itself is the next best description.
	const parsed = imageBriefSchema.safeParse(item.visualBrief);
	const brief: ImageBrief = parsed.success
		? parsed.data
		: {
				kind: "image",
				concept: `A photo that illustrates this social media post: ${item.body.slice(0, 500)}`,
			};

	const [busy] = await db
		.select({ id: marketingGeneration.id })
		.from(marketingGeneration)
		.where(
			and(
				eq(marketingGeneration.contentItemId, item.id),
				inArray(marketingGeneration.status, ["queued", "briefing", "storing"]),
			),
		)
		.limit(1);
	if (busy) return { status: "skipped", reason: "already being made" };

	if (!(await hasModule(item.orgId, "marketing"))) {
		return { status: "skipped", reason: "Marketing Studio is not on" };
	}

	const aspectRatio = imageAspectFor(item.channel as PostChannel);
	const id = crypto.randomUUID();
	const base = {
		id,
		orgId: item.orgId,
		contentItemId: item.id,
		kind: "image" as const,
		settings: { aspectRatio },
		createdBy: options.userId,
	};

	try {
		await spendCredits({
			orgId: item.orgId,
			module: "marketing",
			amount: POST_IMAGE_CREDITS,
			generationId: id,
			userId: options.userId,
		});
	} catch (error) {
		if (error instanceof RequestError && error.status === 402) {
			// Recorded, so the daily run backs off instead of asking again at once.
			await db.insert(marketingGeneration).values({
				...base,
				status: "failed",
				credits: 0,
				error: "No Marketing Studio credits left this month.",
			});
			return { status: "skipped", reason: "no credits left" };
		}
		throw error;
	}

	const kit = await loadBrandKit(item.orgId);
	const references = await brandReferences(item.orgId);
	const prompt = postImagePrompt({
		brief,
		brandName: item.brandName ?? "the brand",
		visual: kit.visualIdentity,
		aspectRatio,
		hasReferences: references.length > 0,
	});

	const [row] = await db
		.insert(marketingGeneration)
		.values({
			...base,
			status: "briefing",
			credits: POST_IMAGE_CREDITS,
			brief: {
				productDescription: "",
				imagePrompt: prompt,
				videoPrompt: "",
				voiceoverScript: "",
			},
		})
		.returning();
	if (!row) throw new Error("Could not record the image generation.");

	let output: { key: string; bytes: Uint8Array<ArrayBuffer>; mime: string };
	try {
		const image = await generateImage({ prompt, aspectRatio, references });

		const logo = await loadLogo(item.orgId, kit.visualIdentity);
		const size = logo ? await imageSize(image.bytes) : null;
		const bytes =
			logo && size
				? await stampLogo({
						image: image.bytes,
						imageWidth: size.width,
						logo,
					})
				: image.bytes;
		const mime = logo && size ? "image/jpeg" : image.mediaType;

		const claimed = await transition(id, "briefing", "storing");
		if (!claimed) return { status: "skipped", reason: "superseded" };

		const key = marketingKeys.output(
			item.orgId,
			id,
			mime === "image/png" ? "png" : "jpg",
		);
		await putMedia(key, bytes, mime);
		await transition(id, "storing", "completed", {
			outputKey: key,
			outputMime: mime,
			providerCost: image.usd.toFixed(6),
			completedAt: new Date(),
		});
		output = { key, bytes, mime };
	} catch (error) {
		const reason =
			"Couldn't make the image for this post. The credit has been returned.";
		await fail(await reloadOr(row), reason, error);
		return { status: "failed", reason };
	}

	await attachGenerated(item.id, {
		kind: "generated",
		id,
		key: output.key,
		mime: output.mime,
		generationId: id,
	});

	if (options.notify !== false) {
		await notifyImage({
			orgId: item.orgId,
			itemId: item.id,
			plannedFor: item.plannedFor,
			angle: item.angle,
			channel: item.channel,
			bytes: output.bytes,
		});
	}

	return { status: "done", generationId: id };
}

async function reloadOr(
	row: MarketingGeneration,
): Promise<MarketingGeneration> {
	const [fresh] = await getDb()
		.select()
		.from(marketingGeneration)
		.where(eq(marketingGeneration.id, row.id))
		.limit(1);
	return fresh ?? row;
}

/** Replaces any earlier generated picture; photos people sent stay. */
async function attachGenerated(
	itemId: string,
	media: Extract<ContentMedia, { kind: "generated" }>,
): Promise<void> {
	await getDb()
		.update(contentItem)
		.set({
			media: sql`(
				select coalesce(jsonb_agg(m), '[]'::jsonb)
				from jsonb_array_elements(coalesce(${contentItem.media}, '[]'::jsonb)) m
				where m->>'kind' <> 'generated'
			) || ${JSON.stringify([media])}::jsonb`,
			updatedAt: new Date(),
		})
		.where(eq(contentItem.id, itemId));
	await spreadMedia(itemId);
}

/** Drops the generated picture so the scheduler makes a new one. */
export async function clearGeneratedImage(itemId: string): Promise<void> {
	await getDb()
		.update(contentItem)
		.set({
			media: sql`(
				select coalesce(jsonb_agg(m), '[]'::jsonb)
				from jsonb_array_elements(coalesce(${contentItem.media}, '[]'::jsonb)) m
				where m->>'kind' <> 'generated'
			)`,
			updatedAt: new Date(),
		})
		.where(eq(contentItem.id, itemId));
	await spreadMedia(itemId);
}

function dayName(plannedFor: string | null): string {
	if (!plannedFor) return "Post";
	return new Date(`${plannedFor}T00:00:00Z`).toLocaleDateString("en-GB", {
		weekday: "long",
		timeZone: "UTC",
	});
}

async function notifyImage(input: {
	orgId: string;
	itemId: string;
	plannedFor: string | null;
	angle: string | null;
	channel: string;
	bytes: Uint8Array<ArrayBuffer>;
}): Promise<void> {
	const telegram = getTelegram();
	const caption = [
		`<b>${escapeHtml(dayName(input.plannedFor))}</b>${input.angle ? ` — <i>${escapeHtml(input.angle)}</i>` : ""}`,
		formatLine("image", input.channel),
		"The picture for this post. Approve the text when you're happy, or reply with your own photo to use that instead.",
		`<i>${formatRef(input.itemId, "draft")}</i>`,
	].join("\n");

	for (const chatId of await approverChats(input.orgId)) {
		await telegram
			.sendPhoto({
				chatId,
				photo: input.bytes,
				caption,
				replyMarkup: generatedImageKeyboard(input.itemId),
			})
			.catch(() => {});
	}
}

/**
 * Scheduled: makes pictures for image posts that still need one, soonest
 * first. Returns how many it attempted. A post is picked up when it is an upcoming image post,
 * has no photo or picture yet, its brand generates images automatically, the
 * workspace has Marketing Studio, and nothing for it is in flight or failed
 * recently.
 */
export async function fillPostImages(): Promise<number> {
	const pilot = postingPilotOrgs();
	if (pilot?.length === 0) return 0;
	const db = getDb();
	const due = await db
		.select({ id: contentItem.id })
		.from(contentItem)
		.innerJoin(organization, eq(organization.id, contentItem.orgId))
		.innerJoin(brandProfile, eq(brandProfile.orgId, contentItem.orgId))
		.innerJoin(
			orgModule,
			and(
				eq(orgModule.orgId, contentItem.orgId),
				eq(orgModule.module, "marketing"),
			),
		)
		.where(
			and(
				eq(contentItem.format, "image"),
				inArray(contentItem.status, ["draft", "approved"]),
				// One picture per idea: made for the group's main post and
				// shared with the rest.
				sql`(${contentItem.groupId} is null or ${contentItem.groupId} = ${contentItem.id})`,
				...(pilot ? [inArray(contentItem.orgId, pilot)] : []),
				eq(organization.status, "active"),
				eq(orgModule.enabled, true),
				sql`(${orgModule.paidUntil} is null or ${orgModule.paidUntil} >= current_date)`,
				sql`(${contentItem.plannedFor} is null or ${contentItem.plannedFor} >= current_date)`,
				sql`coalesce((${brandProfile.posting}->>'autoImages')::boolean, true)`,
				sql`not exists (
					select 1 from jsonb_array_elements(coalesce(${contentItem.media}, '[]'::jsonb)) m
					where m->>'kind' in ('photo', 'generated')
				)`,
				sql`not exists (
					select 1 from ${marketingGeneration} g
					where g.content_item_id = ${contentItem.id}
					and (
						g.status in ('queued', 'briefing', 'storing')
						or (g.status = 'failed' and g.created_at > now() - make_interval(hours => ${RETRY_AFTER_HOURS}))
					)
				)`,
			),
		)
		.orderBy(sql`${contentItem.plannedFor} asc nulls last`)
		.limit(IMAGES_PER_RUN);

	for (const { id } of due) {
		try {
			const outcome = await generatePostImage(id, { userId: null });
			if (outcome.status !== "done") {
				console.log(`post image ${id}: ${outcome.status} (${outcome.reason})`);
			}
		} catch (error) {
			console.error(`post image ${id}: failed`, error);
		}
	}
	return due.length;
}
