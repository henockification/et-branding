import { BRANDING } from "@et/core";
import { Link } from "@tanstack/react-router";
import { BrandLockup } from "#/components/brand-mark";
import { ThemeToggle } from "#/components/theme-toggle";
import { UserMenu } from "#/components/user-menu";

/** The public pages' header. The signed-in app has its own sidebar. */
export function AppHeader() {
	return (
		<header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur-md">
			<div className="page-wrap flex h-16 items-center gap-brand-6">
				<Link
					to="/"
					className="no-underline"
					aria-label={`${BRANDING.name} home`}
				>
					<BrandLockup size={28} />
				</Link>

				<nav
					className="hidden items-center gap-brand-4 type-caption sm:flex"
					aria-label="Main"
				>
					<a
						href="/#features"
						className="text-muted-foreground no-underline transition-colors hover:text-foreground"
					>
						Features
					</a>
					<a
						href="/#how-it-works"
						className="text-muted-foreground no-underline transition-colors hover:text-foreground"
					>
						How it works
					</a>
				</nav>

				<div className="ml-auto flex items-center gap-2">
					<ThemeToggle />
					<UserMenu />
				</div>
			</div>
		</header>
	);
}
