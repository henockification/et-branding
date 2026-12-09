import { createFileRoute } from "@tanstack/react-router";
import { readAccess } from "#/server/access";
import {
	authorizeUrl,
	metaConfigured,
	metaRedirectUri,
} from "#/server/social/meta";
import { appOrigin, signToken } from "#/server/social/secrets";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ten minutes to get through Facebook's screens. */
const STATE_TTL_SECONDS = 600;

/**
 * Sends a workspace owner to Facebook to connect their Page and Instagram.
 *
 * The state is signed and names both the workspace and the person, so the
 * callback cannot be pointed at someone else's workspace, and a link that
 * leaks cannot be finished by anybody else.
 */
export const Route = createFileRoute("/api/integrations/meta/start")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const orgId = new URL(request.url).searchParams.get("orgId") ?? "";
				if (!UUID.test(orgId))
					return new Response("Not Found", { status: 404 });

				const access = await readAccess(orgId, request.headers);
				if (!access) return new Response("Not Found", { status: 404 });
				if (access.role !== "owner") {
					return new Response("Only a workspace owner can connect channels.", {
						status: 403,
					});
				}
				if (!metaConfigured()) {
					return Response.redirect(
						`${appOrigin()}/workspace/${orgId}/channels?meta=unavailable`,
						302,
					);
				}

				const state = await signToken(
					"oauth-state",
					{ orgId, userId: access.viewer.userId },
					STATE_TTL_SECONDS,
				);
				return Response.redirect(authorizeUrl(metaRedirectUri(), state), 302);
			},
		},
	},
});
