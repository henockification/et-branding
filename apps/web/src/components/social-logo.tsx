import { useId } from "react";

/**
 * The platforms' own logos, so a channel is recognised at a glance.
 *
 * Paths from Simple Icons (CC0), in each brand's own colour. Instagram is
 * drawn as its app icon (white glyph on the gradient tile) and TikTok with
 * its cyan and red offsets, as the platforms show them.
 */

export type SocialNetwork =
	| "facebook"
	| "instagram"
	| "telegram"
	| "linkedin"
	| "tiktok";

const PATHS: Record<SocialNetwork, string> = {
	facebook:
		"M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z",
	instagram:
		"M12 0C8.74 0 8.333.015 7.053.072 5.775.132 4.905.333 4.14.63c-.789.306-1.459.717-2.126 1.384S.935 3.35.63 4.14C.333 4.905.131 5.775.072 7.053.012 8.333 0 8.74 0 12s.015 3.667.072 4.947c.06 1.277.261 2.148.558 2.913.306.788.717 1.459 1.384 2.126.667.666 1.336 1.079 2.126 1.384.766.296 1.636.499 2.913.558C8.333 23.988 8.74 24 12 24s3.667-.015 4.947-.072c1.277-.06 2.148-.262 2.913-.558.788-.306 1.459-.718 2.126-1.384.666-.667 1.079-1.335 1.384-2.126.296-.765.499-1.636.558-2.913.06-1.28.072-1.687.072-4.947s-.015-3.667-.072-4.947c-.06-1.277-.262-2.149-.558-2.913-.306-.789-.718-1.459-1.384-2.126C21.319 1.347 20.651.935 19.86.63c-.765-.297-1.636-.499-2.913-.558C15.667.012 15.26 0 12 0zm0 2.16c3.203 0 3.585.016 4.85.071 1.17.055 1.805.249 2.227.415.562.217.96.477 1.382.896.419.42.679.819.896 1.381.164.422.36 1.057.413 2.227.057 1.266.07 1.646.07 4.85s-.015 3.585-.074 4.85c-.061 1.17-.256 1.805-.421 2.227-.224.562-.479.96-.899 1.382-.419.419-.824.679-1.38.896-.42.164-1.065.36-2.235.413-1.274.057-1.649.07-4.859.07-3.211 0-3.586-.015-4.859-.074-1.171-.061-1.816-.256-2.236-.421-.569-.224-.96-.479-1.379-.899-.421-.419-.69-.824-.9-1.38-.165-.42-.359-1.065-.42-2.235-.045-1.26-.061-1.649-.061-4.844 0-3.196.016-3.586.061-4.861.061-1.17.255-1.814.42-2.234.21-.57.479-.96.9-1.381.419-.419.81-.689 1.379-.898.42-.166 1.051-.361 2.221-.421 1.275-.045 1.65-.06 4.859-.06l.045.03zm0 3.678c-3.405 0-6.162 2.76-6.162 6.162 0 3.405 2.76 6.162 6.162 6.162 3.405 0 6.162-2.76 6.162-6.162 0-3.405-2.76-6.162-6.162-6.162zM12 16c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4zm7.846-10.405c0 .795-.646 1.44-1.44 1.44-.795 0-1.44-.646-1.44-1.44 0-.794.646-1.439 1.44-1.439.793-.001 1.44.645 1.44 1.439z",
	telegram:
		"M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z",
	linkedin:
		"M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z",
	tiktok:
		"M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z",
};

export const SOCIAL_NAMES: Record<SocialNetwork, string> = {
	facebook: "Facebook",
	instagram: "Instagram",
	telegram: "Telegram",
	linkedin: "LinkedIn",
	tiktok: "TikTok",
};

export function isSocialNetwork(value: string): value is SocialNetwork {
	return value in PATHS;
}

export function SocialLogo({
	network,
	size = 24,
	className,
	title,
}: {
	network: SocialNetwork;
	size?: number;
	className?: string;
	/** Name it for screen readers; without it the logo is decoration. */
	title?: string;
}) {
	const path = PATHS[network];
	// Each logo needs its own gradient id: several can share a page.
	const id = useId();

	if (network === "instagram") {
		return (
			<svg
				width={size}
				height={size}
				viewBox="0 0 24 24"
				className={className}
				role="img"
				aria-label={title}
				aria-hidden={title ? undefined : true}
			>
				<defs>
					<radialGradient id={id} cx="30%" cy="107%" r="150%">
						<stop offset="0" stopColor="#fdf497" />
						<stop offset="0.05" stopColor="#fdf497" />
						<stop offset="0.45" stopColor="#fd5949" />
						<stop offset="0.6" stopColor="#d6249f" />
						<stop offset="0.9" stopColor="#285AEB" />
					</radialGradient>
				</defs>
				<rect width="24" height="24" rx="6" fill={`url(#${id})`} />
				<g transform="translate(4.2 4.2) scale(0.65)">
					<path d={path} fill="#fff" />
				</g>
			</svg>
		);
	}

	if (network === "tiktok") {
		return (
			<svg
				width={size}
				height={size}
				viewBox="0 0 24 24"
				className={className}
				role="img"
				aria-label={title}
				aria-hidden={title ? undefined : true}
			>
				<path d={path} fill="#25F4EE" transform="translate(-0.6 -0.6)" />
				<path d={path} fill="#FE2C55" transform="translate(0.6 0.6)" />
				<path d={path} className="fill-[#000] dark:fill-[#fff]" />
			</svg>
		);
	}

	const colour = {
		facebook: "#0866FF",
		telegram: "#26A5E4",
		linkedin: "#0A66C2",
	}[network];
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			className={className}
			role="img"
			aria-label={title}
			aria-hidden={title ? undefined : true}
		>
			<path d={path} fill={colour} />
		</svg>
	);
}

/** A post's channel: its logo and name, for lists and cards. */
export function ChannelTag({
	channel,
	label,
	size = 14,
	className,
}: {
	channel: string;
	/** The name to show; the logo alone when omitted. */
	label?: string;
	size?: number;
	className?: string;
}) {
	return (
		<span
			className={`inline-flex min-w-0 items-center gap-1.5 ${className ?? ""}`}
		>
			{isSocialNetwork(channel) ? (
				<SocialLogo
					network={channel}
					size={size}
					className="shrink-0"
					title={label ? undefined : SOCIAL_NAMES[channel]}
				/>
			) : null}
			{label ? <span className="truncate">{label}</span> : null}
		</span>
	);
}
