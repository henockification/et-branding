import { BRANDING } from "@et/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { LegalPage } from "#/components/legal-page";

export const Route = createFileRoute("/privacy")({
	head: () => ({ meta: [{ title: `Privacy policy · ${BRANDING.name}` }] }),
	component: Privacy,
});

function Privacy() {
	const email = BRANDING.contactEmail;
	return (
		<LegalPage
			title="Privacy policy"
			updated="18 December 2026"
			intro={
				<p>
					{BRANDING.name} helps brands plan, approve and publish social media
					posts, and answer comments on them. {BRANDING.name} is operated by{" "}
					{BRANDING.legalEntity} (“we”). This page says what we keep, why, who
					helps us run the service, and how to have it deleted.
				</p>
			}
		>
			<section>
				<h2>What we keep</h2>
				<ul>
					<li>
						<strong>Your account:</strong> your name, email address and a
						securely hashed password.
					</li>
					<li>
						<strong>Your workspace:</strong> what you tell us about your brand,
						past posts you add, the drafts and plans we write, your edits and
						approvals, and photos, pictures and videos you upload or we make for
						you.
					</li>
					<li>
						<strong>Telegram:</strong> your Telegram user id, if you connect the
						bot, so drafts and notices reach you there.
					</li>
					<li>
						<strong>Facebook and Instagram:</strong> when an owner connects a
						Facebook Page, we keep the Page's id and name, the linked Instagram
						account's id and username, and the access token Facebook gives us.
						Tokens are encrypted before they are stored. For each post we
						publish we keep the platform's id for it and its link.
					</li>
					<li>
						<strong>Comments:</strong> if a workspace turns on comment replies,
						we keep comments left on its Facebook and Instagram posts (the text,
						the commenter's public name and id, and when), how we sorted each
						one, and the reply that was sent.
					</li>
					<li>
						<strong>LinkedIn:</strong> when an owner connects LinkedIn, we keep
						the profile's id and name (or the company Page's id and name) and
						the access token LinkedIn gives us, encrypted. We ask only for
						permission to see who signed in, which Pages they administer, and to
						post.
					</li>
				</ul>
			</section>

			<section>
				<h2>What we use it for</h2>
				<p>
					Only to run the service for you: to write drafts in your brand's
					voice, plan your weeks, make pictures and promo videos, send you
					drafts and notices, publish the posts you approve, and answer comments
					on them. We never publish a post that a person in your workspace has
					not approved. Comment replies follow the workspace's setting: either a
					person approves each reply, or common questions are answered
					automatically from information the workspace provides, spam is hidden,
					and anything sensitive waits for a person.
				</p>
				<p>
					With Facebook, Instagram and LinkedIn we only publish to the Page,
					profile or account you chose, and only read comments on its posts when
					comment replies are on. We do not read your messages, connections,
					followers, ads or insights, and we do not post anywhere else.
				</p>
				<p>We do not sell your data, and we do not use it for advertising.</p>
			</section>

			<section>
				<h2>Who helps us run it</h2>
				<p>
					Some of the work is done by trusted services, each only for its part:
				</p>
				<ul>
					<li>Cloudflare — hosting, file storage and sending email.</li>
					<li>Neon — the database.</li>
					<li>
						OpenRouter and the AI model providers it connects to — writing
						drafts and making pictures and videos from your brand information.
					</li>
					<li>ElevenLabs and Microsoft Azure — voiceovers for promo videos.</li>
					<li>Telegram — delivering drafts and notices to you.</li>
					<li>
						Meta — publishing to the Facebook Pages and Instagram accounts you
						connect.
					</li>
					<li>
						LinkedIn — publishing to the profile or company Page you connect.
					</li>
				</ul>
			</section>

			<section>
				<h2>How long we keep it</h2>
				<p>
					For as long as your account or workspace exists. Disconnecting
					Facebook or LinkedIn deletes its tokens at once. When you ask us to
					delete your account, we delete your data within 30 days, apart from
					what the law requires us to keep.
				</p>
			</section>

			<section>
				<h2>Your choices</h2>
				<p>
					You can see and change your workspace's information in the app at any
					time, disconnect social accounts under Settings → Channels, and ask
					for a copy or for deletion of your data. See{" "}
					<Link to="/data-deletion">how to delete your data</Link>.
				</p>
			</section>

			<section>
				<h2>Contact</h2>
				<p>
					{BRANDING.name} is operated by {BRANDING.legalEntity}. Questions about
					privacy: <a href={`mailto:${email}`}>{email}</a>.
				</p>
			</section>
		</LegalPage>
	);
}
