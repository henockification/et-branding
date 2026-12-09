import { createFileRoute } from "@tanstack/react-router";
import { mediaResponse, socialJpeg } from "#/server/media";
import type { PublicMediaClaim } from "#/server/social/public-media";
import { verifyToken } from "#/server/social/secrets";

/**
 * A post's picture or video for Facebook and Instagram to download.
 *
 * No session: the signed, expiring token is the permission, and it names
 * exactly one object. Pictures are re-encoded to a JPEG in Instagram's aspect
 * range on the way out; videos stream as stored, with Range.
 */
export const Route = createFileRoute("/api/public-media/$token")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const notFound = () => new Response("Not Found", { status: 404 });
				const token = params.token.replace(/\.(jpg|mp4)$/, "");
				const claim = await verifyToken<PublicMediaClaim>(
					"public-media",
					token,
				);
				if (!claim || typeof claim.key !== "string") return notFound();

				if (claim.as === "file") {
					return (await mediaResponse(claim.key, request)) ?? notFound();
				}

				const jpeg = await socialJpeg(claim.key);
				if (!jpeg) return notFound();
				return new Response(jpeg, {
					headers: {
						"content-type": "image/jpeg",
						"content-length": String(jpeg.byteLength),
						"cache-control": "public, max-age=3600",
					},
				});
			},
		},
	},
});
