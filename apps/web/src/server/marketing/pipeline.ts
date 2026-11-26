import {
	createVideoJob,
	downloadVideo,
	generateImage,
	getVideoJob,
	MediaGenerationError,
	toDataUrl,
	type VideoJob,
	videoJobError,
	writePromoBrief,
} from "@et/agents";
import { LANGUAGES } from "@et/core";
import {
	agentRun,
	and,
	brandProfile,
	eq,
	getDb,
	inArray,
	isNotNull,
	lte,
	type MarketingGeneration,
	marketingGeneration,
	marketingProduct,
	type PromoBrief,
	type PromoStatus,
	type SQL,
} from "@et/db";
import { resolveSpeechModel } from "@et/elevenlabs";
import {
	amharicVoice,
	isAzureSpeechConfigured,
	synthesizeAzure,
} from "#/server/marketing/azure-speech";
import {
	defaultVoiceId,
	getElevenLabs,
	isVoiceConfigured,
	videoCallbackUrl,
} from "#/server/marketing/provider";
import { getPhoto, marketingKeys, preview, putMedia } from "#/server/media";
import { refundCredits } from "#/server/modules";

/**
 * Turns a queued promo into a stored image or video.
 *
 * Video + voice: ElevenLabs records the voiceover, then the voice-video
 * model (Wan 2.7) builds the clip around it; if that path fails anywhere,
 * the default model (Veo) narrates the script in its own voice instead.
 *
 *   image:         queued → briefing → storing → completed
 *   video:         queued → briefing → rendering → storing → completed
 *   video + voice: queued → briefing → voicing → rendering → storing → completed
 *
 * Everything up to submitting the video runs inside the request that asked
 * for it: a Worker's deferred work is cut off ~30s after the response, and
 * a brief plus an image can take longer. Only `rendering` a video waits on
 * the provider, for minutes; its webhook or the cron poll finishes it, in
 * whichever isolate is running then.
 *
 * Every transition is a conditional UPDATE from the expected status, so a
 * duplicate webhook, a poll racing a webhook, or a retried request can never
 * run a step twice. Any failure refunds the credits.
 */

const AGENT = "promo";

/** Photos the brief agent and the image model look at. */
const MAX_BRIEF_IMAGES = 6;
const MAX_REFERENCE_IMAGES = 6;

/** A video still rendering after this is given up on. */
const RENDER_TIMEOUT_MS = 60 * 60 * 1000;

/** Our own steps only stall if their request died. */
const LOCAL_STEP_TIMEOUT_MS = 15 * 60 * 1000;

/** Leave a fresh job to its webhook or request before checking on it. */
const POLL_AFTER_MS = 2 * 60 * 1000;

const ACTIVE: PromoStatus[] = [
	"queued",
	"briefing",
	"voicing",
	"rendering",
	"storing",
];

/**
 * The Amharic voice could not be put on the video. There is no fallback:
 * the default video model narrates only in English, and a silent video is
 * not what was paid for.
 */
class AmharicVoiceError extends Error {}

const AMHARIC_VOICE_FAILED =
	"Couldn't add the Amharic voice this time. Your credits have been returned.";

/** The language the voiceover is spoken in; English unless chosen. */
function voiceLanguage(row: MarketingGeneration): "en" | "am" {
	return row.kind === "video_voice" && row.settings.language === "am"
		? "am"
		: "en";
}

/** Words a requester sees; the provider's raw error goes to the logs. */
function userFacingError(error: unknown): string {
	if (error instanceof AmharicVoiceError) return AMHARIC_VOICE_FAILED;
	if (error instanceof MediaGenerationError && error.status === 400) {
		return "The media model refused these settings or photos. Try another shape, length or direction.";
	}
	return "Something went wrong while making this promo. Your credits have been returned.";
}

export async function transition(
	id: string,
	from: PromoStatus,
	to: PromoStatus,
	fields: Partial<typeof marketingGeneration.$inferInsert> = {},
): Promise<MarketingGeneration | null> {
	const [row] = await getDb()
		.update(marketingGeneration)
		.set({
			...fields,
			status: to,
			stepStartedAt: new Date(),
			updatedAt: new Date(),
		})
		.where(
			and(eq(marketingGeneration.id, id), eq(marketingGeneration.status, from)),
		)
		.returning();
	return row ?? null;
}

export async function fail(
	row: MarketingGeneration,
	reason: string,
	detail?: unknown,
): Promise<void> {
	console.error(`promo ${row.id}: failed at ${row.status}`, detail ?? reason);

	const [failed] = await getDb()
		.update(marketingGeneration)
		.set({
			status: "failed",
			error: reason,
			pendingExternalId: null,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(marketingGeneration.id, row.id),
				// Never overwrite an outcome that is already final.
				inArray(marketingGeneration.status, ACTIVE),
			),
		)
		.returning({ id: marketingGeneration.id });
	if (!failed) return;

	await refundCredits({
		orgId: row.orgId,
		module: "marketing",
		amount: row.credits,
		generationId: row.id,
		note: reason,
	});
}

async function reload(id: string): Promise<MarketingGeneration | null> {
	const [row] = await getDb()
		.select()
		.from(marketingGeneration)
		.where(eq(marketingGeneration.id, id))
		.limit(1);
	return row ?? null;
}

/** The product's stored photos, normalised JPEGs, at most `limit`. */
async function productPhotos(
	productId: string | null,
	limit: number,
): Promise<Uint8Array<ArrayBuffer>[]> {
	if (!productId) throw new Error("This generation has no product.");
	const [product] = await getDb()
		.select({ photos: marketingProduct.photos })
		.from(marketingProduct)
		.where(eq(marketingProduct.id, productId))
		.limit(1);

	const jpegs: Uint8Array<ArrayBuffer>[] = [];
	for (const photo of (product?.photos ?? []).slice(0, limit)) {
		const jpeg = await getPhoto(photo.key);
		if (jpeg) jpegs.push(jpeg);
	}
	if (jpegs.length === 0) {
		throw new Error("The product has no photos left to work from.");
	}
	return jpegs;
}

/**
 * The product's photos with the one the brief judged most complete first:
 * reference order matters to image models, and a photo of loose contents
 * must not lead when there is one of the packaging.
 */
async function photosHeroFirst(
	row: MarketingGeneration,
	limit: number,
): Promise<Uint8Array<ArrayBuffer>[]> {
	const photos = await productPhotos(row.productId, MAX_BRIEF_IMAGES);
	const hero = (row.brief?.heroPhoto ?? 1) - 1;
	const ordered =
		hero > 0 && hero < photos.length
			? [
					photos[hero] as Uint8Array<ArrayBuffer>,
					...photos.filter((_, i) => i !== hero),
				]
			: photos;
	return ordered.slice(0, limit);
}

/**
 * The picture the video opens on: the product already placed in the
 * requested scene, made by the image model from all the product photos.
 *
 * Image-to-video animates *from* its first frame, so opening on a raw upload
 * (say, loose beans on a table) pins the whole clip to that photo whatever
 * the prompt asks for. If the frame cannot be made, the best photo is used.
 */
async function openingFrame(row: MarketingGeneration): Promise<{
	dataUrl: string;
	heroKey?: string;
	heroUsd?: number;
}> {
	// biome-ignore lint/style/noNonNullAssertion: set by the brief step.
	const brief = row.brief!;
	const photos = await photosHeroFirst(row, MAX_REFERENCE_IMAGES);
	try {
		const image = await generateImage({
			prompt: brief.imagePrompt,
			aspectRatio: row.settings.aspectRatio,
			references: photos.map((jpeg) => toDataUrl(jpeg, "image/jpeg")),
		});
		const extension = image.mediaType === "image/jpeg" ? "jpg" : "png";
		const heroKey = marketingKeys.hero(row.orgId, row.id, extension);
		await putMedia(heroKey, image.bytes, image.mediaType);
		return {
			dataUrl: toDataUrl(image.bytes, image.mediaType),
			heroKey,
			heroUsd: image.usd,
		};
	} catch (error) {
		console.error(`promo ${row.id}: opening frame failed, using photo`, error);
		const [photo] = photos;
		if (!photo) throw new Error("The product has no photos.");
		return { dataUrl: toDataUrl(photo, "image/jpeg") };
	}
}

/**
 * Runs a queued generation as far as it can go in this request. Never
 * throws: a failure is recorded on the row and refunded. Safe to call more
 * than once; only the first call gets past `queued`.
 */
export async function runPipeline(id: string): Promise<void> {
	const row = await transition(id, "queued", "briefing");
	if (!row) return;

	try {
		const brief = await writeBrief(row);
		const briefed = { ...row, brief };

		if (row.kind === "image") {
			await renderImage(briefed);
		} else {
			await startVideo(briefed);
		}
	} catch (error) {
		await fail((await reload(id)) ?? row, userFacingError(error), error);
	}
}

/** Looks at the product and writes the prompts and voiceover. */
async function writeBrief(row: MarketingGeneration): Promise<PromoBrief> {
	const db = getDb();
	const productId = row.productId;
	if (!productId) throw new Error("This generation has no product.");
	const [[product], [brand]] = await Promise.all([
		db
			.select()
			.from(marketingProduct)
			.where(eq(marketingProduct.id, productId))
			.limit(1),
		db
			.select({
				name: brandProfile.name,
				summary: brandProfile.summary,
				voice: brandProfile.voice,
				audience: brandProfile.audience,
			})
			.from(brandProfile)
			.where(eq(brandProfile.orgId, row.orgId))
			.limit(1),
	]);
	if (!product) throw new Error("The product was deleted.");

	const photos = await productPhotos(productId, MAX_BRIEF_IMAGES);
	const previews = await Promise.all(photos.map((jpeg) => preview(jpeg)));

	const [run] = await db
		.insert(agentRun)
		.values({
			orgId: row.orgId,
			agent: AGENT,
			input: {
				generationId: row.id,
				kind: row.kind,
				settings: row.settings,
				photos: previews.length,
			},
			status: "running",
		})
		.returning({ id: agentRun.id });

	try {
		const result = await writePromoBrief({
			images: previews.map((bytes) => ({ bytes, mediaType: "image/jpeg" })),
			product: { name: product.name, notes: product.notes },
			brand: brand ?? { name: product.name },
			kind: row.kind,
			aspectRatio: row.settings.aspectRatio,
			durationSecs: row.settings.durationSecs,
			request: row.settings.notes,
			language: LANGUAGES[voiceLanguage(row)],
		});

		const { cost, modelId, ...brief } = result;
		// A script the requester wrote wins over the drafted one.
		if (row.settings.script?.trim()) {
			brief.voiceoverScript = row.settings.script.trim();
		}

		if (run) {
			await db
				.update(agentRun)
				.set({
					modelId,
					output: brief,
					inputTokens: cost.inputTokens,
					outputTokens: cost.outputTokens,
					usd: cost.usd.toFixed(6),
					status: "succeeded",
					finishedAt: new Date(),
				})
				.where(eq(agentRun.id, run.id));
		}

		await db
			.update(marketingGeneration)
			.set({ brief, agentRunId: run?.id ?? null, updatedAt: new Date() })
			.where(eq(marketingGeneration.id, row.id));

		return brief;
	} catch (error) {
		if (run) {
			await db
				.update(agentRun)
				.set({
					status: "failed",
					error: error instanceof Error ? error.message : String(error),
					finishedAt: new Date(),
				})
				.where(eq(agentRun.id, run.id));
		}
		throw error;
	}
}

/** An image is synchronous: render, store, done. */
async function renderImage(row: MarketingGeneration): Promise<void> {
	// biome-ignore lint/style/noNonNullAssertion: set by the brief step.
	const brief = row.brief!;
	const photos = await photosHeroFirst(row, MAX_REFERENCE_IMAGES);

	const image = await generateImage({
		prompt: brief.imagePrompt,
		aspectRatio: row.settings.aspectRatio,
		references: photos.map((jpeg) => toDataUrl(jpeg, "image/jpeg")),
	});

	const claimed = await transition(row.id, "briefing", "storing");
	if (!claimed) return;

	const extension = image.mediaType === "image/jpeg" ? "jpg" : "png";
	const key = marketingKeys.output(row.orgId, row.id, extension);
	await putMedia(key, image.bytes, image.mediaType);

	await transition(row.id, "storing", "completed", {
		outputKey: key,
		outputMime: image.mediaType,
		providerCost: image.usd.toFixed(6),
		completedAt: new Date(),
	});
}

/**
 * Submits the video job. For video + voice with a recorded voiceover, the
 * voice-video model builds the clip around that recording, so it speaks in
 * the chosen voice. If that submission is refused — it relies on an
 * undocumented provider option — the default model narrates the script in
 * its own voice instead, so the requester still gets a voiced promo.
 */
async function submitVideo(
	row: MarketingGeneration,
	voiceover: Uint8Array | null,
	firstFrame: string,
): Promise<{ id: string; withVoice: boolean }> {
	// biome-ignore lint/style/noNonNullAssertion: set by the brief step.
	const brief = row.brief!;

	const common = {
		durationSecs: row.settings.durationSecs ?? 8,
		aspectRatio: row.settings.aspectRatio,
		firstFrame,
		generateAudio: true,
		callbackUrl: videoCallbackUrl(),
	};

	if (row.kind === "video_voice" && voiceover) {
		try {
			const job = await createVideoJob({
				...common,
				prompt: `${brief.videoPrompt}\n\nA narrated product ad set to the supplied voiceover; nobody on screen speaks. Soft background music under the voice.`,
				audio: toDataUrl(voiceover, "audio/mpeg"),
			});
			return { id: job.id, withVoice: true };
		} catch (error) {
			if (voiceLanguage(row) === "am") {
				throw new AmharicVoiceError("Voiced video refused.", { cause: error });
			}
			console.error(
				`promo ${row.id}: voiced video refused, narrating instead`,
				error,
			);
		}
	}

	if (voiceLanguage(row) === "am") {
		throw new AmharicVoiceError("No Amharic voiceover to put on the video.");
	}

	const job = await createVideoJob({
		...common,
		prompt:
			row.kind === "video_voice"
				? `${brief.videoPrompt}\n\nA warm, clear narrator voiceover (nobody on screen speaks) says: "${brief.voiceoverScript}" Soft background music under the voice.`
				: `${brief.videoPrompt}\n\nSound: fitting background music and natural ambient sound. No speech.`,
	});
	return { id: job.id, withVoice: false };
}

/**
 * The voiceover, in the promo's language: Azure for Amharic (nobody else
 * speaks it), ElevenLabs for English. Null when English voice is not set up.
 */
async function recordVoiceover(
	row: MarketingGeneration,
	script: string,
): Promise<Uint8Array<ArrayBuffer> | null> {
	if (voiceLanguage(row) === "am") {
		if (!isAzureSpeechConfigured()) {
			throw new Error("Azure Speech is not configured.");
		}
		return synthesizeAzure({
			voice: amharicVoice(row.settings.voiceId),
			text: script,
		});
	}

	const voice = row.settings.voiceId || defaultVoiceId();
	if (!isVoiceConfigured() || !voice) return null;
	return getElevenLabs().textToSpeech({
		voiceId: voice,
		text: script,
		modelId: resolveSpeechModel(),
	});
}

/** Records the voiceover (video + voice), then submits the video. */
async function startVideo(row: MarketingGeneration): Promise<void> {
	// biome-ignore lint/style/noNonNullAssertion: set by the brief step.
	const brief = row.brief!;
	let from: PromoStatus = "briefing";
	let voiceover: Uint8Array<ArrayBuffer> | null = null;

	if (row.kind === "video_voice") {
		if (!brief.voiceoverScript) {
			throw new Error("The voiceover script is empty.");
		}
		if (!(await transition(row.id, "briefing", "voicing"))) return;
		from = "voicing";

		try {
			voiceover = await recordVoiceover(row, brief.voiceoverScript);
			if (voiceover) {
				const key = marketingKeys.voiceover(row.orgId, row.id);
				await putMedia(key, voiceover, "audio/mpeg");
				await getDb()
					.update(marketingGeneration)
					.set({ voiceoverKey: key, updatedAt: new Date() })
					.where(eq(marketingGeneration.id, row.id));
			}
		} catch (error) {
			if (voiceLanguage(row) === "am") {
				throw new AmharicVoiceError("Amharic voiceover failed.", {
					cause: error,
				});
			}
			// Without the recording the video narrates the script itself:
			// a voiced promo either way, just not in the chosen voice.
			console.error(`promo ${row.id}: voiceover failed`, error);
			voiceover = null;
		}
	}

	const frame = await openingFrame(row);
	const job = await submitVideo(row, voiceover, frame.dataUrl);

	await transition(row.id, from, "rendering", {
		externalIds: {
			video: job.id,
			withVoice: job.withVoice,
			heroKey: frame.heroKey,
			heroUsd: frame.heroUsd,
		},
		pendingExternalId: job.id,
	});
}

/**
 * A voiced render failed at the provider: try once more with the default
 * model narrating the script, rather than failing the promo. Claimed by
 * swapping the pending job id, so the webhook and the poll cannot both retry.
 */
async function retryNarrated(
	row: MarketingGeneration,
	failedJob: VideoJob,
): Promise<boolean> {
	console.error(
		`promo ${row.id}: voiced video failed, narrating instead`,
		videoJobError(failedJob),
	);
	// Open on the same frame as the voiced attempt, if one was made.
	const stored = row.externalIds.heroKey
		? await getPhoto(row.externalIds.heroKey)
		: null;
	const firstFrame = stored
		? toDataUrl(
				stored,
				row.externalIds.heroKey?.endsWith(".jpg") ? "image/jpeg" : "image/png",
			)
		: (await openingFrame(row)).dataUrl;
	const job = await submitVideo(row, null, firstFrame);

	const [claimed] = await getDb()
		.update(marketingGeneration)
		.set({
			externalIds: {
				...row.externalIds,
				video: job.id,
				withVoice: false,
				fallback: true,
			},
			pendingExternalId: job.id,
			stepStartedAt: new Date(),
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(marketingGeneration.id, row.id),
				eq(marketingGeneration.status, "rendering"),
				eq(marketingGeneration.pendingExternalId, failedJob.id),
			),
		)
		.returning({ id: marketingGeneration.id });
	return Boolean(claimed);
}

/**
 * Moves a rendering video on, given the provider's latest word on it.
 * Called by the webhook and the poll alike; whichever comes second finds the
 * status already changed and does nothing.
 */
export async function advance(
	row: MarketingGeneration,
	job: VideoJob,
): Promise<void> {
	if (row.status !== "rendering" || job.id !== row.pendingExternalId) return;
	if (job.status === "pending" || job.status === "in_progress") return;

	if (job.status !== "completed") {
		if (voiceLanguage(row) === "am") {
			await fail(row, AMHARIC_VOICE_FAILED, videoJobError(job));
			return;
		}
		if (row.externalIds.withVoice && !row.externalIds.fallback) {
			try {
				if (await retryNarrated(row, job)) return;
			} catch (error) {
				console.error(`promo ${row.id}: narrated retry failed`, error);
			}
		}
		await fail(
			row,
			"The video model could not make this promo. Your credits have been returned.",
			videoJobError(job),
		);
		return;
	}

	const url = job.unsigned_urls?.[0];
	if (!url) {
		await fail(row, userFacingError(null), "Completed job had no URL.");
		return;
	}

	const claimed = await transition(row.id, "rendering", "storing", {
		pendingExternalId: null,
	});
	if (!claimed) return;

	try {
		const download = await downloadVideo(url);
		const key = marketingKeys.output(row.orgId, row.id, "mp4");
		await putMedia(key, download, "video/mp4");

		await transition(row.id, "storing", "completed", {
			outputKey: key,
			outputMime: "video/mp4",
			providerCost: (
				(job.usage?.cost ?? 0) + (row.externalIds.heroUsd ?? 0)
			).toFixed(6),
			completedAt: new Date(),
		});
	} catch (error) {
		await fail(claimed, userFacingError(error), error);
	}
}

/** For the webhook: the row waiting on this video job, if any. */
export async function advanceByExternalId(jobId: string): Promise<void> {
	const [row] = await getDb()
		.select()
		.from(marketingGeneration)
		.where(eq(marketingGeneration.pendingExternalId, jobId))
		.limit(1);
	if (!row) return;

	// The payload is only a hint; the API is the source of truth.
	await advance(row, await getVideoJob(jobId));
}

/** How long a video must have been rendering before a page visit checks on it. */
const PAGE_CHECK_AFTER_MS = 20 * 1000;

/**
 * Moves stalled generations along: finishes videos that are done at the
 * provider, and gives up on ones that will never finish, refunding their
 * credits. There is no background poll — the webhook does the normal work,
 * and this runs when someone is looking (the product page) or on the daily
 * picture run.
 */
async function settleStale(
	scope: SQL,
	minAgeMs: number,
	now = new Date(),
): Promise<void> {
	const stale = await getDb()
		.select()
		.from(marketingGeneration)
		.where(
			and(
				scope,
				inArray(marketingGeneration.status, ACTIVE),
				lte(
					marketingGeneration.stepStartedAt,
					new Date(now.getTime() - minAgeMs),
				),
			),
		)
		.limit(5);

	await Promise.all(
		stale.map(async (row) => {
			const age = now.getTime() - row.stepStartedAt.getTime();
			try {
				if (row.status === "rendering" && row.pendingExternalId) {
					if (age > RENDER_TIMEOUT_MS) {
						await fail(
							row,
							"This promo took too long and was stopped. Your credits have been returned.",
						);
						return;
					}
					await advance(row, await getVideoJob(row.pendingExternalId));
				} else if (age > LOCAL_STEP_TIMEOUT_MS) {
					// Our own step, abandoned when its request went away.
					await fail(
						row,
						"This promo was interrupted. Your credits have been returned.",
					);
				}
			} catch (error) {
				// One stuck row must not stop the rest.
				console.error(`promo ${row.id}: check failed`, error);
			}
		}),
	);
}

/**
 * Run from the product page's own polling, so someone watching sees a video
 * within seconds of it finishing, and a stalled promo is stopped and refunded
 * when its owner looks.
 */
export async function refreshRendering(productId: string): Promise<void> {
	await settleStale(
		eq(marketingGeneration.productId, productId),
		PAGE_CHECK_AFTER_MS,
	);
}

/**
 * Run before the daily picture run: a post picture whose request died would
 * otherwise block that post from ever getting another, and hold its credit.
 */
export async function settleStalePostImages(now = new Date()): Promise<void> {
	await settleStale(
		isNotNull(marketingGeneration.contentItemId),
		POLL_AFTER_MS,
		now,
	);
}
