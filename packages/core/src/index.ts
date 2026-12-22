/**
 * Shared, framework-free domain types and schemas.
 *
 * Both the web app and the agents import from here so a change to the domain
 * shows up as a type error on both sides at once. Zod schemas (not bare types)
 * are the convention: agents need runtime validation of model output, and the
 * web app needs it for form and request payloads.
 */

export {
	AD_GOAL_LABELS,
	AD_GOALS,
	type AdGoal,
	type AdSettings,
	adSettingsSchema,
	BRAND_COLOR_ROLES,
	type BrandColorRole,
	COMMENT_REPLY_MODES,
	type CommentReplyMode,
	DEFAULT_POSTING,
	DEFAULT_REPLIES,
	type ImageBrief,
	imageAspectFor,
	imageBriefSchema,
	POST_CHANNEL_LABELS,
	POST_CHANNELS,
	POST_FORMATS,
	type PostChannel,
	type PostFormat,
	type PostingSettings,
	postingSettingsSchema,
	type ReplySettings,
	replySettingsSchema,
	resolveAds,
	resolvePosting,
	resolveReplies,
	type VideoBrief,
	type VisualBrief,
	type VisualIdentity,
	videoBriefSchema,
	visualBriefSchema,
	visualIdentitySchema,
} from "./brand-kit.ts";
export {
	type BrandAudience,
	type BrandProfileInput,
	type BrandServices,
	type BrandVoice,
	brandProfileInputSchema,
	linesToList,
	listToLines,
	profileCompleteness,
} from "./brand-profile.ts";
export type { Branding } from "./branding.ts";
export { BRANDING, LOGO, LOGO_RULES } from "./branding.ts";
export type { Language, LanguageCode } from "./languages.ts";
export {
	defaultLanguage,
	enabledLanguages,
	isLanguageCode,
	isLanguageEnabled,
	LANGUAGES,
} from "./languages.ts";
export type {
	ModuleKey,
	ModuleSpec,
	PromoAspectRatio,
	PromoDuration,
	PromoKind,
	PromoVoiceLanguage,
} from "./modules.ts";
export {
	isModuleKey,
	MODULE_KEYS,
	MODULES,
	PROMO_ASPECT_RATIOS,
	PROMO_DURATIONS,
	PROMO_KIND_LABELS,
	PROMO_KINDS,
	PROMO_VOICE_LANGUAGES,
	promoCreditCost,
	VIDEO_ASPECT_RATIOS,
	voiceoverWordLimit,
} from "./modules.ts";
