import { BRANDING } from "@et/core";
import { Link } from "@tanstack/react-router";
import { BrandMark } from "#/components/brand-mark";

export function AppFooter() {
	return (
		<footer className="mt-auto border-t py-brand-6">
			<div className="page-wrap flex flex-wrap items-center justify-between gap-brand-4 type-caption text-muted-foreground">
				<span className="inline-flex items-center gap-2">
					<BrandMark size={18} />
					{BRANDING.name} is a product of {BRANDING.legalEntity} · ©{" "}
					{new Date().getFullYear()}
				</span>
				<nav aria-label="Legal" className="flex flex-wrap gap-x-5 gap-y-2">
					<Link
						to="/privacy"
						className="text-muted-foreground no-underline hover:text-foreground"
					>
						Privacy
					</Link>
					<Link
						to="/data-deletion"
						className="text-muted-foreground no-underline hover:text-foreground"
					>
						Delete your data
					</Link>
					<a
						href={`mailto:${BRANDING.contactEmail}`}
						className="text-muted-foreground no-underline hover:text-foreground"
					>
						{BRANDING.contactEmail}
					</a>
				</nav>
			</div>
		</footer>
	);
}
