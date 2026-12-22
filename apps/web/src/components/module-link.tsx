import type { ModuleKey } from "@et/core";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

/**
 * A link into a module's own page. One branch per module, because each has
 * its own route and the router types them separately.
 */
export function ModuleLink({
	module,
	orgId,
	className,
	activeClassName,
	children,
	onClick,
}: {
	module: ModuleKey;
	orgId: string;
	className?: string;
	activeClassName?: string;
	children: ReactNode;
	onClick?: () => void;
}) {
	const activeProps = activeClassName
		? { className: activeClassName }
		: undefined;

	switch (module) {
		case "content":
			return (
				<Link
					to="/content/$orgId"
					params={{ orgId }}
					className={className}
					activeProps={activeProps}
					onClick={onClick}
				>
					{children}
				</Link>
			);
		case "ads":
			return (
				<Link
					to="/ads/$orgId"
					params={{ orgId }}
					className={className}
					activeProps={activeProps}
					onClick={onClick}
				>
					{children}
				</Link>
			);
		case "marketing":
			return (
				<Link
					to="/marketing/$orgId"
					params={{ orgId }}
					className={className}
					activeProps={activeProps}
					onClick={onClick}
				>
					{children}
				</Link>
			);
	}
}
