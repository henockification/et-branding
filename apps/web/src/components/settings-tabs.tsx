import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";

type Tab = "channels" | "team" | "plan";

const tabClass =
	"inline-flex min-h-11 items-center border-b-[3px] px-3.5 text-[15px] no-underline transition-colors";

/**
 * Settings is one place with three tabs — where posts go, who is in, and
 * what the workspace has — rather than three items in the main menu.
 */
export function SettingsHeader({
	orgId,
	active,
	children,
}: {
	orgId: string;
	active: Tab;
	/** A line under the tabs about this tab. */
	children?: ReactNode;
}) {
	const look = (tab: Tab) =>
		cn(
			tabClass,
			tab === active
				? "border-brand font-bold text-foreground"
				: "border-transparent font-semibold text-muted-foreground hover:text-foreground",
		);
	const current = (tab: Tab) => (tab === active ? "page" : undefined);

	return (
		<header className="space-y-brand-4">
			<h1 className="type-heading">Settings</h1>
			<nav
				aria-label="Settings sections"
				className="flex flex-wrap gap-1 border-b"
			>
				<Link
					to="/workspace/$orgId/channels"
					params={{ orgId }}
					className={look("channels")}
					aria-current={current("channels")}
				>
					Channels
				</Link>
				<Link
					to="/workspace/$orgId/team"
					params={{ orgId }}
					className={look("team")}
					aria-current={current("team")}
				>
					Team
				</Link>
				<Link
					to="/workspace/$orgId/modules"
					params={{ orgId }}
					className={look("plan")}
					aria-current={current("plan")}
				>
					Plan
				</Link>
			</nav>
			{children ? (
				<p className="type-body max-w-prose text-muted-foreground">
					{children}
				</p>
			) : null}
		</header>
	);
}
