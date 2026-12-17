import { createFileRoute } from "@tanstack/react-router";
import { readAccess } from "#/server/access";
import {
	exchangeLinkedInCode,
	type LinkedInApp,
	linkedInMember,
	linkedInOrganizations,
} from "#/server/social/linkedin";
import {
	saveLinkedInMember,
	saveLinkedInPagesLogin,
} from "#/server/social/linkedin-channels";
import { appOrigin, verifyToken } from "#/server/social/secrets";

/** Where LinkedIn sends the owner back, for both LinkedIn apps. */
export const Route = createFileRoute("/api/integrations/linkedin/callback")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const search = new URL(request.url).searchParams;
				const state = await verifyToken<{
					orgId: string;
					userId: string;
					app: LinkedInApp;
				}>("oauth-state", search.get("state") ?? "");
				if (!state?.app) {
					return new Response(
						"This sign-in link has expired. Go back to Channels and connect again.",
						{ status: 400 },
					);
				}

				const back = (outcome: string) =>
					Response.redirect(
						`${appOrigin()}/workspace/${state.orgId}/channels?linkedin=${outcome}`,
						302,
					);

				const access = await readAccess(state.orgId, request.headers);
				if (
					!access ||
					access.role !== "owner" ||
					access.viewer.userId !== state.userId
				) {
					return new Response("Not Found", { status: 404 });
				}

				const code = search.get("code");
				if (!code) return back("denied");

				try {
					const tokens = await exchangeLinkedInCode(state.app, code);
					if (state.app === "member") {
						const member = await linkedInMember(tokens.token);
						return back(
							await saveLinkedInMember({ orgId: state.orgId, member, tokens }),
						);
					}
					const organizations = await linkedInOrganizations(tokens.token);
					return back(
						await saveLinkedInPagesLogin({
							orgId: state.orgId,
							tokens,
							organizations,
						}),
					);
				} catch (error) {
					console.error("linkedin connect failed", error);
					return back("failed");
				}
			},
		},
	},
});
