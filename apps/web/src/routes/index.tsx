import { BRANDING, MODULE_KEYS, MODULES } from "@et/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Brain, Check, MessageCircle, Rocket } from "lucide-react";
import { Button } from "#/components/ui/button";
import { MODULE_CATALOG } from "#/lib/module-catalog";

export const Route = createFileRoute("/")({ component: Home });

const STEPS = [
	{
		icon: Brain,
		title: "Teach it your brand",
		body: "Fill in the Brand Brain: what you sell, who it's for, how you sound. Add a few posts you were proud of.",
	},
	{
		icon: MessageCircle,
		title: "Review what it makes",
		body: "Drafts and promos arrive here and in Telegram. Approve, edit or reject. Every edit teaches it.",
	},
	{
		icon: Rocket,
		title: "Show up everywhere",
		body: "Post on schedule with a voice that stays yours, without a full agency behind you.",
	},
] as const;

function Home() {
	return (
		<main>
			<section className="relative overflow-hidden border-b">
				<div
					className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60rem_30rem_at_80%_-10%,var(--brand-wash),transparent)]"
					aria-hidden
				/>
				<div className="page-wrap py-brand-12 sm:py-24">
					<div className="rise-in max-w-3xl space-y-brand-6">
						{/* The one spark moment on this screen. Lime carries ink, never white. */}
						<span className="spark-badge">Now with Marketing Studio</span>

						<h1 className="type-display-xl">{BRANDING.tagline}</h1>

						<p className="type-body max-w-prose text-lg text-muted-foreground">
							{BRANDING.description}
						</p>

						<div className="flex flex-wrap gap-2">
							<Button asChild size="lg">
								<Link to="/dashboard">
									Open your workspace <ArrowRight aria-hidden />
								</Link>
							</Button>
							<Button asChild size="lg" variant="outline">
								<a href="#modules">See what's inside</a>
							</Button>
						</div>
					</div>
				</div>
			</section>

			<section id="modules" className="page-wrap scroll-mt-20 py-brand-12">
				<div className="mb-brand-6 max-w-2xl space-y-2">
					<p className="type-label text-brand">Modules</p>
					<h2 className="type-heading">One workspace, the studios you need</h2>
					<p className="type-body text-muted-foreground">
						Each workspace is one brand. Switch on the studios that fit it, and
						add more as you grow.
					</p>
				</div>

				<div className="grid gap-brand-4 md:grid-cols-2">
					{MODULE_KEYS.map((key) => {
						const catalog = MODULE_CATALOG[key];
						const Icon = catalog.icon;
						return (
							<article
								key={key}
								className="flex flex-col rounded-lg border bg-card p-brand-6"
							>
								<div className="flex items-center gap-3">
									<span className="flex size-10 items-center justify-center rounded-md bg-brand-wash text-brand">
										<Icon className="size-5" aria-hidden />
									</span>
									<div>
										<h3 className="type-title">{MODULES[key].label}</h3>
										<p className="type-caption text-muted-foreground">
											{catalog.tagline}
										</p>
									</div>
								</div>
								<ul className="mt-brand-6 space-y-3">
									{catalog.features.map((feature) => (
										<li key={feature.title} className="flex gap-3">
											<Check
												className="mt-0.5 size-4 shrink-0 text-brand"
												aria-hidden
											/>
											<span className="type-caption">
												<span className="font-semibold">{feature.title}.</span>{" "}
												<span className="text-muted-foreground">
													{feature.body}
												</span>
											</span>
										</li>
									))}
								</ul>
							</article>
						);
					})}
				</div>
			</section>

			<section
				id="how-it-works"
				className="scroll-mt-20 border-t bg-card/50 py-brand-12"
			>
				<div className="page-wrap">
					<div className="mb-brand-6 max-w-2xl space-y-2">
						<p className="type-label text-brand">How it works</p>
						<h2 className="type-heading">From brand to posts in three steps</h2>
					</div>
					<ol className="grid gap-brand-4 md:grid-cols-3">
						{STEPS.map((step, index) => (
							<li
								key={step.title}
								className="rounded-lg border bg-card p-brand-6"
							>
								<div className="flex items-center gap-3">
									<span className="flex size-8 items-center justify-center rounded-full bg-brand text-sm font-bold text-on-brand">
										{index + 1}
									</span>
									<step.icon className="size-5 text-brand" aria-hidden />
								</div>
								<h3 className="mt-brand-4 type-title">{step.title}</h3>
								<p className="mt-1 type-caption text-muted-foreground">
									{step.body}
								</p>
							</li>
						))}
					</ol>
				</div>
			</section>
		</main>
	);
}
