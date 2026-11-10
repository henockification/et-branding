import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Button } from "#/components/ui/button";
import { useSession } from "#/lib/auth-client";

/**
 * The public header's call to action: sign in, or straight back into the app.
 *
 * Renders a placeholder while the session is still loading so the header does
 * not flip from "Sign in" to "Open app" on every page load.
 */
export function UserMenu() {
	const { data: session, isPending } = useSession();

	if (isPending) {
		return <span className="h-9 w-24" aria-hidden="true" />;
	}

	if (!session) {
		return (
			<Button asChild size="sm">
				<Link to="/sign-in">Sign in</Link>
			</Button>
		);
	}

	return (
		<Button asChild size="sm">
			<Link to="/dashboard">
				Open app <ArrowRight aria-hidden />
			</Link>
		</Button>
	);
}
