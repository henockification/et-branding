/**
 * Plain names for the slices ad results come in: Meta's keys are
 * `25-34|female`, `instagram|instagram_reels`, `ET`. Shared by the Ads page
 * and the advisor, so the words on the page match the words in the advice.
 */

export type AdSliceKind =
	| "audience"
	| "country"
	| "region"
	| "placement"
	| "device"
	| "campaign";

const PLATFORMS: Record<string, string> = {
	facebook: "Facebook",
	instagram: "Instagram",
	messenger: "Messenger",
	audience_network: "Audience Network",
	threads: "Threads",
	whatsapp: "WhatsApp",
};

const POSITIONS: Record<string, string> = {
	feed: "Feed",
	facebook_reels: "Reels",
	facebook_reels_overlay: "Reels overlay",
	instagram_reels: "Reels",
	instagram_stories: "Stories",
	facebook_stories: "Stories",
	story: "Stories",
	instagram_explore: "Explore",
	instagram_explore_grid_home: "Explore home",
	instagram_profile_feed: "Profile feed",
	instagram_search: "Search",
	marketplace: "Marketplace",
	video_feeds: "Video feeds",
	instream_video: "In-stream video",
	search: "Search",
	right_hand_column: "Right column",
	messenger_inbox: "Inbox",
	messenger_stories: "Stories",
	an_classic: "Apps & sites",
	rewarded_video: "Rewarded video",
	threads_feed: "Feed",
};

const GENDERS: Record<string, string> = {
	female: "Women",
	male: "Men",
	unknown: "Unknown gender",
};

const DEVICES: Record<string, string> = {
	iphone: "iPhone",
	ipad: "iPad",
	android_smartphone: "Android phone",
	android_tablet: "Android tablet",
	desktop: "Computer",
	ipod: "iPod",
	other: "Other",
};

function words(value: string): string {
	const text = value.replace(/_/g, " ");
	return text.charAt(0).toUpperCase() + text.slice(1);
}

let countryNames: Intl.DisplayNames | null = null;
function countryName(code: string): string {
	try {
		countryNames ??= new Intl.DisplayNames(["en"], { type: "region" });
		return countryNames.of(code.toUpperCase()) ?? code;
	} catch {
		return code;
	}
}

export function sliceLabel(kind: AdSliceKind, key: string): string {
	if (key === "unknown" || key === "") return "Unknown";
	switch (kind) {
		case "audience": {
			const [age = "", gender = "unknown"] = key.split("|");
			const who = GENDERS[gender] ?? words(gender);
			return age && age !== "unknown" ? `${who} ${age}` : who;
		}
		case "country":
			return countryName(key);
		case "region":
			return key;
		case "placement": {
			const [platform = "", position = ""] = key.split("|");
			const where = PLATFORMS[platform] ?? words(platform);
			const spot = POSITIONS[position] ?? words(position);
			return position && position !== "unknown" ? `${where} ${spot}` : where;
		}
		case "device":
			return DEVICES[key] ?? words(key);
		case "campaign":
			return key;
	}
}
