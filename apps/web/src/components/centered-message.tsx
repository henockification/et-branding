import { Link } from "@tanstack/react-router";
import { Button } from "#/components/ui/button";

/** Not-found and error pages: a short headline and one way out. */
export function CenteredMessage({
	kicker,
	title,
	body,
	inApp = false,
}: {
	kicker: string;
	title: string;
	body: string;
	/** Inside the signed-in app the way out is the workspaces, not the home page. */
	inApp?: boolean;
}) {
	return (
		<main className="mx-auto flex max-w-xl flex-col items-center justify-center gap-brand-4 px-brand-6 py-brand-12 text-center">
			<p className="type-label text-brand">{kicker}</p>
			<h1 className={inApp ? "type-heading" : "type-display-l"}>{title}</h1>
			<p className="type-body max-w-prose text-muted-foreground">{body}</p>
			<Button asChild className="mt-2">
				{inApp ? (
					<Link to="/dashboard">Back to your workspaces</Link>
				) : (
					<Link to="/">Back to home</Link>
				)}
			</Button>
		</main>
	);
}
