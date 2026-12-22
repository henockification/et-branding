import { createFileRoute } from "@tanstack/react-router";
import { readAccess } from "#/server/access";
import { afterMetaLogin } from "#/server/ads/accounts";
import { saveMetaLogin } from "#/server/social/channels";
import {
	exchangeCode,
	listAdAccounts,
	listPages,
	metaAdsEnabled,
	metaRedirectUri,
	whoAmI,
} from "#/server/social/meta";
import { appOrigin, verifyToken } from "#/server/social/secrets";

/**
 * Where Facebook sends the owner back. Turns the code into tokens, stores
 * them encrypted, and returns to the Channels page with how it went.
 */
export const Route = createFileRoute("/api/integrations/meta/callback")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const search = new URL(request.url).searchParams;
				const state = await verifyToken<{ orgId: string; userId: string }>(
					"oauth-state",
					search.get("state") ?? "",
				);
				if (!state) {
					return new Response(
						"This sign-in link has expired. Go back to Channels and connect again.",
						{ status: 400 },
					);
				}

				const back = (outcome: string) =>
					Response.redirect(
						`${appOrigin()}/workspace/${state.orgId}/channels?meta=${outcome}`,
						302,
					);

				// The same person, still an owner, in the same browser.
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
					const { token, expiresAt } = await exchangeCode(
						code,
						metaRedirectUri(),
					);
					const [user, pages, adAccounts] = await Promise.all([
						whoAmI(token),
						listPages(token),
						// Ads are a bonus: a refusal here never stops the Page connecting.
						metaAdsEnabled()
							? listAdAccounts(token).catch((error) => {
									console.warn("meta connect: ad accounts", error);
									return [];
								})
							: [],
					]);
					const outcome = await saveMetaLogin({
						orgId: state.orgId,
						user,
						token,
						expiresAt,
						pages,
						adAccounts,
					});
					await afterMetaLogin({
						orgId: state.orgId,
						accounts: adAccounts,
						userToken: token,
						expiresAt,
					}).catch((error) => {
						console.error("meta connect: ad account", error);
					});
					return back(outcome);
				} catch (error) {
					console.error("meta connect failed", error);
					return back("failed");
				}
			},
		},
	},
});
