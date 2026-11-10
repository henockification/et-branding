import type { ModuleKey } from "@et/core";
import {
	CalendarDays,
	Clapperboard,
	Image,
	type LucideIcon,
	MessageCircle,
	Mic,
	PenLine,
	Sparkles,
	Video,
	Wand2,
} from "lucide-react";

/**
 * How each module presents itself in the app: its icon, a one-line promise,
 * and the features it brings. `MODULES` in @et/core stays the source of truth
 * for names and metering; this is only the shop window's copy.
 *
 * A new module needs an entry here and a branch in `ModuleLink`.
 */
export const MODULE_CATALOG: Record<
	ModuleKey,
	{
		icon: LucideIcon;
		tagline: string;
		/** What the module's own page is called in navigation. */
		navLabel: string;
		features: readonly { icon: LucideIcon; title: string; body: string }[];
	}
> = {
	content: {
		icon: PenLine,
		tagline: "Posts in your voice, reviewed before they go out.",
		navLabel: "Content Studio",
		features: [
			{
				icon: PenLine,
				title: "Drafts on demand",
				body: "Ask the Telegram bot for a post and get one written from your Brand Brain.",
			},
			{
				icon: CalendarDays,
				title: "Weekly plan",
				body: "A week of posts proposed every Monday, ready to review.",
			},
			{
				icon: Wand2,
				title: "Photo polish",
				body: "Send the bot a photo and get it polished, with a caption to match.",
			},
			{
				icon: MessageCircle,
				title: "Review anywhere",
				body: "Approve, edit or reject here or in Telegram. Every edit makes the next draft better.",
			},
		],
	},
	marketing: {
		icon: Clapperboard,
		tagline: "Product photos in, promo images and videos out.",
		navLabel: "Marketing Studio",
		features: [
			{
				icon: Image,
				title: "Promo images",
				body: "Your product, exactly as photographed, in a scene made for it.",
			},
			{
				icon: Video,
				title: "Promo videos",
				body: "Short vertical or wide clips that open on your product.",
			},
			{
				icon: Mic,
				title: "Voiceovers",
				body: "Narration in English or Amharic, plus the MP3 on its own.",
			},
			{
				icon: Sparkles,
				title: "Monthly credits",
				body: "A credit allowance each month. Failed promos give their credits back.",
			},
		],
	},
};
