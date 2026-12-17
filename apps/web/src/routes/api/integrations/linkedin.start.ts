import { createFileRoute } from "@tanstack/react-router";
import { readAccess } from "#/server/access";
import {
	type LinkedInApp,
	linkedInAuthorizeUrl,
	linkedInConfigured,
} from "#/server/social/linkedin";
import { appOrigin, signToken } from "#/server/social/secrets";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATE_TTL_SECONDS = 600;

/**
 * Sends a workspace owner to LinkedIn: `as=member` to post as themselves,
 * `as=org` to post as a company Page they administer. The signed state names
 * the workspace, the person and which LinkedIn app, as for Meta.
 */
export const Route = createFileRoute("/api/integrations/linkedin/start")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const search = new URL(request.url).searchParams;
				const orgId = search.get("orgId") ?? "";
				const app: LinkedInApp = search.get("as") === "org" ? "org" : "member";
				if (!UUID.test(orgId))
					return new Response("Not Found", { status: 404 });

				const access = await readAccess(orgId, request.headers);
				if (!access) return new Response("Not Found", { status: 404 });
				if (access.role !== "owner") {
					return new Response("Only a workspace owner can connect channels.", {
						status: 403,
					});
				}
				if (!linkedInConfigured(app)) {
					return Response.redirect(
						`${appOrigin()}/workspace/${orgId}/channels?linkedin=unavailable`,
						302,
					);
				}

				const state = await signToken(
					"oauth-state",
					{ orgId, userId: access.viewer.userId, app },
					STATE_TTL_SECONDS,
				);
				return Response.redirect(linkedInAuthorizeUrl(app, state), 302);
			},
		},
	},
});
