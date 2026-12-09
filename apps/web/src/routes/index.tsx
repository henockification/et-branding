import { BRANDING } from "@et/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	ArrowRight,
	Brain,
	CalendarCheck,
	Check,
	Clapperboard,
	MessageCircle,
} from "lucide-react";
import { SocialLogo } from "#/components/social-logo";
import { Button } from "#/components/ui/button";

export const Route = createFileRoute("/")({ component: Landing });

const inviteHref = `mailto:${BRANDING.contactEmail}?subject=${encodeURIComponent("Post Brain access")}`;

const STEPS = [
	{
		title: "Teach it your brand",
		body: "Tell Post Brain what you sell, who it's for and how you sound. Add a few posts you were proud of.",
	},
	{
		title: "Approve the week",
		body: "Every Monday a week of posts arrives — on the web and in Telegram. Approve, edit or reject in a tap.",
	},
	{
		title: "It posts for you",
		body: "Approved posts go out to Facebook and Instagram at 10:00 on their day. You get a message when they're live.",
	},
] as const;

const FEATURES = [
	{
		icon: Brain,
		title: "Learns your voice",
		body: "Every edit and every rejection teaches it. Drafts sound more like you each week.",
	},
	{
		icon: MessageCircle,
		title: "Approve from Telegram",
		body: "Drafts come to your phone with Approve and Edit buttons. No app to open.",
	},
	{
		icon: CalendarCheck,
		title: "Never runs dry",
		body: "A plan for every week, pictures made for posts that need one, and a nudge before a day goes empty.",
	},
	{
		icon: Clapperboard,
		title: "Promo studio",
		body: "Turn a product photo into promo images and short videos, with a voiceover in English or Amharic.",
	},
] as const;

function Landing() {
	return (
		<main>
			<section className="relative overflow-hidden">
				<div
					className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(50rem_28rem_at_75%_0%,var(--brand-wash),transparent)]"
					aria-hidden
				/>
				<div className="page-wrap grid items-center gap-brand-12 py-brand-12 sm:py-20 lg:grid-cols-[1.1fr_1fr]">
					<div className="rise-in space-y-brand-6">
						<p className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-sm font-semibold">
							<SocialLogo network="facebook" size={16} />
							<SocialLogo network="instagram" size={16} />
							Now posting to Facebook & Instagram
						</p>
						<h1 className="type-display-xl">
							Social posts that never quietly stop.
						</h1>
						<p className="max-w-xl text-lg leading-relaxed text-muted-foreground">
							Post Brain learns your brand, plans the week's posts and publishes
							them for you — but only the ones you approve.
						</p>
						<div className="flex flex-wrap gap-3">
							<Button asChild size="lg">
								<a href={inviteHref}>
									Get started <ArrowRight aria-hidden />
								</a>
							</Button>
							<Button asChild size="lg" variant="outline">
								<Link to="/dashboard">Sign in</Link>
							</Button>
						</div>
						<p className="text-sm text-muted-foreground">
							Invite only for now — write to us and we'll set you up.
						</p>
					</div>

					<HeroPreview />
				</div>
			</section>

			<section className="border-y bg-card/60">
				<div className="page-wrap flex flex-wrap items-center justify-center gap-x-10 gap-y-4 py-6 text-sm font-semibold text-muted-foreground">
					<span className="flex items-center gap-2">
						<SocialLogo network="facebook" size={22} /> Facebook
					</span>
					<span className="flex items-center gap-2">
						<SocialLogo network="instagram" size={22} /> Instagram
					</span>
					<span className="flex items-center gap-2">
						<SocialLogo network="telegram" size={22} /> Telegram approvals
					</span>
					<span className="flex items-center gap-2 opacity-70">
						<SocialLogo network="linkedin" size={22} /> LinkedIn · soon
					</span>
					<span className="flex items-center gap-2 opacity-70">
						<SocialLogo network="tiktok" size={22} /> TikTok · soon
					</span>
				</div>
			</section>

			<section id="how-it-works" className="page-wrap scroll-mt-20 py-20">
				<div className="mb-brand-12 max-w-2xl space-y-3">
					<p className="type-label text-brand">How it works</p>
					<h2 className="type-display-l">Plan it. Approve it. It posts.</h2>
				</div>
				<ol className="grid gap-brand-6 md:grid-cols-3">
					{STEPS.map((step, index) => (
						<li key={step.title} className="space-y-3">
							<span className="flex size-11 items-center justify-center rounded-xl bg-brand text-lg font-extrabold text-on-brand">
								{index + 1}
							</span>
							<h3 className="type-title">{step.title}</h3>
							<p className="type-body text-muted-foreground">{step.body}</p>
						</li>
					))}
				</ol>
			</section>

			<section id="features" className="scroll-mt-20 bg-card/60 py-20">
				<div className="page-wrap">
					<div className="mb-brand-12 max-w-2xl space-y-3">
						<p className="type-label text-brand">Features</p>
						<h2 className="type-display-l">
							You stay in charge. It does the work.
						</h2>
					</div>
					<div className="grid gap-brand-4 sm:grid-cols-2">
						{FEATURES.map((feature) => (
							<article
								key={feature.title}
								className="space-y-3 rounded-2xl border bg-card p-brand-6"
							>
								<span className="flex size-11 items-center justify-center rounded-xl bg-brand-wash text-brand">
									<feature.icon className="size-5" aria-hidden />
								</span>
								<h3 className="type-title">{feature.title}</h3>
								<p className="type-body text-muted-foreground">
									{feature.body}
								</p>
							</article>
						))}
					</div>
				</div>
			</section>

			<section className="page-wrap py-20">
				<div className="flex flex-col items-start gap-brand-6 rounded-3xl bg-brand px-brand-6 py-brand-12 text-on-brand sm:px-brand-12 md:flex-row md:items-center md:justify-between">
					<div className="max-w-xl space-y-2">
						<h2 className="type-heading">Stop worrying about what to post.</h2>
						<p className="text-on-brand/85">
							Tell us about your brand and we'll have your first week planned.
						</p>
					</div>
					<Button
						asChild
						size="lg"
						className="bg-card text-brand-deep hover:bg-card/90"
					>
						<a href={inviteHref}>
							Get started <ArrowRight aria-hidden />
						</a>
					</Button>
				</div>
			</section>
		</main>
	);
}

/** A still of the app: today's post waiting, and the moment it goes live. */
function HeroPreview() {
	return (
		<div className="relative mx-auto w-full max-w-md pb-14" aria-hidden>
			<div className="overflow-hidden rounded-3xl border bg-card shadow-[0_30px_80px_-30px_rgb(59_19_143/0.35)]">
				<div className="flex items-center gap-2.5 border-b px-4 py-3">
					<span className="flex size-8 items-center justify-center rounded-full bg-foreground text-xs font-bold text-background">
						B
					</span>
					<span className="text-sm font-bold">yourbrand</span>
					<SocialLogo network="instagram" size={20} className="ml-auto" />
				</div>
				<div className="relative flex aspect-[4/3] flex-col justify-between bg-[linear-gradient(140deg,#3b138f,#6a2be0_55%,#c06bff)] p-5 text-white">
					<span className="self-start rounded-full bg-needs-wash px-2.5 py-1 text-xs font-bold text-needs">
						Today · needs you
					</span>
					<span className="space-y-1">
						<span className="block text-xs font-bold tracking-[0.2em] text-white/70 uppercase">
							Friday · Doors 6 pm
						</span>
						<span className="block text-4xl leading-none font-extrabold tracking-tight">
							Live DJ
							<br />
							all night
						</span>
					</span>
					<span
						className="absolute top-6 right-6 size-20 rounded-full bg-[#c8f03c]/90 blur-[2px]"
						aria-hidden
					/>
				</div>
				<div className="space-y-3 p-4">
					<p className="text-sm leading-relaxed">
						<span className="font-bold">yourbrand</span> Friday's sound is set.
						Doors at 6, music till late — tickets in bio.
					</p>
					<div className="flex gap-2">
						<span className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand text-sm font-bold text-on-brand">
							<Check className="size-4" /> Approve and post
						</span>
						<span className="flex h-11 items-center rounded-xl border px-4 text-sm font-bold text-brand-deep dark:text-brand-soft">
							Edit
						</span>
					</div>
				</div>
			</div>

			<div className="absolute bottom-0 -left-2 flex items-center gap-2.5 rounded-2xl border bg-card px-4 py-3 shadow-lg sm:-left-10">
				<SocialLogo network="telegram" size={28} />
				<span className="text-sm">
					<span className="block font-bold">Posted to Instagram</span>
					<span className="block text-xs text-muted-foreground">
						Today at 10:00 · See the post
					</span>
				</span>
			</div>
		</div>
	);
}
