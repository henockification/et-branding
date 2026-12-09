import type { ReactNode } from "react";

/** The shared frame for Privacy and Data deletion: readable, plain, dated. */
export function LegalPage({
	title,
	updated,
	intro,
	children,
}: {
	title: string;
	updated: string;
	intro: ReactNode;
	children: ReactNode;
}) {
	return (
		<main className="page-wrap max-w-3xl py-brand-12 sm:py-16">
			<header className="space-y-3 border-b pb-brand-6">
				<p className="type-label text-brand">Last updated {updated}</p>
				<h1 className="type-display-l">{title}</h1>
				<div className="type-body text-lg text-muted-foreground">{intro}</div>
			</header>
			<div className="space-y-brand-12 pt-brand-6 text-[15px] leading-relaxed text-foreground/85 [&_h2]:mb-3 [&_h2]:text-xl [&_h2]:font-extrabold [&_h2]:tracking-tight [&_h2]:text-foreground [&_p+p]:mt-3 [&_p+ul]:mt-3 [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5 [&_ul+p]:mt-4">
				{children}
			</div>
		</main>
	);
}
