import {
	createFileRoute,
	type ErrorComponentProps,
	Outlet,
	redirect,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AppShell } from "#/components/app-shell";
import { CenteredMessage } from "#/components/centered-message";
import { organizationsQuery } from "#/lib/queries";
import { fetchSession } from "#/server/session";

/**
 * Everything nested under this pathless layout requires a signed-in user.
 *
 * This is a UI guard, not an authorization boundary: server functions and
 * server routes are reachable on their own, so each one still has to check the
 * session itself. Its job is to keep signed-out visitors off screens they
 * cannot use, and to put the user in route context for the pages below.
 */
export const Route = createFileRoute("/_authed")({
	beforeLoad: async ({ location }) => {
		const session = await fetchSession();

		if (!session) {
			throw redirect({
				to: "/sign-in",
				search: { redirect: location.href },
			});
		}

		return { session, user: session.user };
	},
	// The sidebar's workspaces and modules. Cached, so moving between pages
	// does not ask again until the entry goes stale or is invalidated.
	loader: ({ context }) =>
		context.queryClient.ensureQueryData(organizationsQuery),
	component: AuthedLayout,
	// Both fallbacks replace this layout's own output, so they bring the shell.
	notFoundComponent: () => (
		<InShell>
			<CenteredMessage
				inApp
				kicker="404"
				title="Nothing here"
				body="The link may be out of date, or this isn't part of a workspace you're in."
			/>
		</InShell>
	),
	errorComponent: ({ error }: ErrorComponentProps) => (
		<InShell>
			<CenteredMessage
				inApp
				kicker="Error"
				title="Something went wrong"
				body={error instanceof Error ? error.message : "Unknown error."}
			/>
		</InShell>
	),
});

/** The shell when there is a user to show it for; the bare page otherwise. */
function InShell({ children }: { children: ReactNode }) {
	const context = Route.useRouteContext() as { user?: { email: string } };
	return context.user ? (
		<AppShell user={context.user}>{children}</AppShell>
	) : (
		children
	);
}

function AuthedLayout() {
	const { user } = Route.useRouteContext();
	return (
		<AppShell user={user}>
			<Outlet />
		</AppShell>
	);
}
