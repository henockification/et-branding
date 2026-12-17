import { BRANDING } from "@et/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { LegalPage } from "#/components/legal-page";

export const Route = createFileRoute("/data-deletion")({
	head: () => ({ meta: [{ title: `Delete your data · ${BRANDING.name}` }] }),
	component: DataDeletion,
});

function DataDeletion() {
	const email = BRANDING.contactEmail;
	const request = `mailto:${email}?subject=${encodeURIComponent("Delete my Post Brain data")}&body=${encodeURIComponent("Please delete my account and data.\n\nAccount email: \nWorkspace (if you own one): ")}`;
	return (
		<LegalPage
			title="Delete your data"
			updated="9 December 2026"
			intro={
				<p>
					You can remove {BRANDING.name}'s access to your social accounts at any
					time, and have your account and everything in it deleted.
				</p>
			}
		>
			<section>
				<h2>Disconnect Facebook and Instagram</h2>
				<p>Either of these stops all posting and removes our access at once:</p>
				<ul>
					<li>
						In {BRANDING.name}:{" "}
						<strong>
							Settings → Channels → Disconnect Facebook and Instagram
						</strong>{" "}
						(workspace owners). The stored tokens are deleted immediately.
					</li>
					<li>
						On Facebook:{" "}
						<strong>
							Settings &amp; privacy → Settings → Business integrations
						</strong>
						, then remove {BRANDING.name}.
					</li>
				</ul>
			</section>

			<section>
				<h2>Disconnect LinkedIn</h2>
				<ul>
					<li>
						In {BRANDING.name}:{" "}
						<strong>Settings → Channels → Disconnect LinkedIn</strong>{" "}
						(workspace owners). The stored tokens are deleted immediately.
					</li>
					<li>
						On LinkedIn:{" "}
						<strong>Settings → Data privacy → Permitted services</strong>, then
						remove {BRANDING.name}.
					</li>
				</ul>
			</section>

			<section>
				<h2>Delete your account and data</h2>
				<p>
					Email <a href={request}>{email}</a> from the address you sign in with
					and ask us to delete your account. We confirm by email and delete
					within 30 days:
				</p>
				<ul>
					<li>your account and sign-in details;</li>
					<li>your Telegram connection;</li>
					<li>
						if you are the only owner of a workspace, the workspace with its
						brand information, drafts, plans, photos, videos and connected
						accounts;
					</li>
					<li>
						if others still use a workspace with you, only your own membership.
					</li>
				</ul>
				<p>
					Posts already published to Facebook, Instagram or LinkedIn belong to
					your Page or profile and stay there; delete them on the platform if
					you want them gone.
				</p>
			</section>

			<section>
				<h2>More</h2>
				<p>
					What we keep and why is in the{" "}
					<Link to="/privacy">privacy policy</Link>.
				</p>
			</section>
		</LegalPage>
	);
}
