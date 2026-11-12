import { linesToList, listToLines, profileCompleteness } from "@et/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { Brain, FileText, MessagesSquare, Palette } from "lucide-react";
import { type ReactNode, useState } from "react";
import { z } from "zod";
import { BrandKit } from "#/components/brand-kit";
import {
	FormField,
	Page,
	PageHeader,
	Panel,
	SaveStatus,
} from "#/components/page";
import { PastPosts } from "#/components/past-posts";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "#/components/ui/tabs";
import { Textarea } from "#/components/ui/textarea";
import { organizationsQuery } from "#/lib/queries";
import { fetchBrandProfile, saveBrandProfile } from "#/server/brand-profile";

export const Route = createFileRoute("/_authed/workspace/$orgId/brand")({
	validateSearch: z.object({
		tab: z.enum(["profile", "look", "posts"]).optional(),
	}),
	loader: async ({ params }) => {
		const result = await fetchBrandProfile({ data: { orgId: params.orgId } });
		if (!result.found) throw notFound();
		return result;
	},
	component: WorkspaceBrand,
});

function WorkspaceBrand() {
	const { orgId } = Route.useParams();
	const search = Route.useSearch();
	const navigate = Route.useNavigate();
	const queryClient = useQueryClient();
	const loaded = Route.useLoaderData();
	const readOnly = !loaded.canEdit;

	const [name, setName] = useState(loaded.name);
	const [summary, setSummary] = useState(loaded.summary);
	const [tone, setTone] = useState(loaded.voice.tone ?? "");
	const [dos, setDos] = useState(listToLines(loaded.voice.dos));
	const [donts, setDonts] = useState(listToLines(loaded.voice.donts));
	const [primary, setPrimary] = useState(loaded.audience.primary ?? "");
	const [segments, setSegments] = useState(
		listToLines(loaded.audience.segments),
	);
	const [services, setServices] = useState(listToLines(loaded.services.items));

	const save = useMutation({
		mutationFn: () =>
			saveBrandProfile({
				data: {
					orgId,
					profile: {
						name: name.trim(),
						summary: summary.trim() || undefined,
						voice: {
							tone: tone.trim() || undefined,
							dos: linesToList(dos),
							donts: linesToList(donts),
						},
						audience: {
							primary: primary.trim() || undefined,
							segments: linesToList(segments),
						},
						services: { items: linesToList(services) },
					},
				},
			}),
		// The sidebar and the overview show the brand's name and progress.
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: organizationsQuery.queryKey });
			queryClient.invalidateQueries({ queryKey: ["brand-profile", orgId] });
		},
	});

	// Recomputed from what is on screen, so the meter responds as you type.
	const progress = profileCompleteness({
		summary,
		voice: { tone, dos: linesToList(dos), donts: linesToList(donts) },
		audience: { primary, segments: linesToList(segments) },
		services: { items: linesToList(services) },
		visualIdentity: loaded.visualIdentity,
	});

	const tab = search.tab ?? "profile";

	return (
		<Page width="narrow">
			<PageHeader
				icon={Brain}
				kicker="Brand Brain"
				title={loaded.orgName}
				description="Everything here is handed to the agents before they write a word. The fuller it is, the less generic the drafts."
			/>

			<div className="space-y-2 rounded-lg border bg-card p-brand-4">
				<div className="flex items-center justify-between gap-2 type-caption">
					<span className="font-medium">Profile completeness</span>
					<span className="text-muted-foreground tabular-nums">
						{progress.filled} of {progress.total} sections
					</span>
				</div>
				<div className="h-2 overflow-hidden rounded-full bg-muted">
					<div
						className="h-full rounded-full bg-brand transition-[width] duration-500"
						style={{ width: `${(progress.filled / progress.total) * 100}%` }}
					/>
				</div>
			</div>

			<Tabs
				value={tab}
				onValueChange={(value) =>
					navigate({
						search: {
							tab: value === "posts" || value === "look" ? value : undefined,
						},
						replace: true,
					})
				}
			>
				<TabsList>
					<TabsTrigger value="profile">
						<FileText aria-hidden /> Profile
					</TabsTrigger>
					<TabsTrigger value="look">
						<Palette aria-hidden /> Look &amp; posting
					</TabsTrigger>
					<TabsTrigger value="posts">
						<MessagesSquare aria-hidden /> Past posts
					</TabsTrigger>
				</TabsList>

				<TabsContent value="profile">
					<form
						className="space-y-brand-6"
						onSubmit={(event) => {
							event.preventDefault();
							if (!readOnly) save.mutate();
						}}
					>
						<Panel
							title="The basics"
							description="What the business is and does."
						>
							<div className="space-y-brand-4">
								<Field
									id="name"
									label="Brand name"
									hint="What the agents call it."
								>
									<Input
										id="name"
										value={name}
										maxLength={120}
										required
										disabled={readOnly}
										onChange={(event) => setName(event.target.value)}
									/>
								</Field>

								<Field
									id="summary"
									label="What it is"
									hint="One paragraph an agent can lead with. What the business does, for whom."
								>
									<Textarea
										id="summary"
										rows={4}
										value={summary}
										disabled={readOnly}
										onChange={(event) => setSummary(event.target.value)}
									/>
								</Field>

								<Field id="services" label="What it sells" hint="One per line.">
									<Textarea
										id="services"
										rows={4}
										value={services}
										disabled={readOnly}
										onChange={(event) => setServices(event.target.value)}
									/>
								</Field>
							</div>
						</Panel>

						<Panel title="Voice" description="How every post should sound.">
							<div className="space-y-brand-4">
								<Field
									id="tone"
									label="Tone"
									hint="Confident? Warm? Dry? Write it as you would describe it to a new copywriter."
								>
									<Textarea
										id="tone"
										rows={3}
										value={tone}
										disabled={readOnly}
										onChange={(event) => setTone(event.target.value)}
									/>
								</Field>

								<div className="grid gap-brand-4 sm:grid-cols-2">
									<Field
										id="dos"
										label="Always"
										hint="One per line. Short sentences. Lead with the outcome."
									>
										<Textarea
											id="dos"
											rows={5}
											value={dos}
											disabled={readOnly}
											onChange={(event) => setDos(event.target.value)}
										/>
									</Field>

									<Field
										id="donts"
										label="Never"
										hint="One per line. These stop a draft sounding wrong."
									>
										<Textarea
											id="donts"
											rows={5}
											value={donts}
											disabled={readOnly}
											onChange={(event) => setDonts(event.target.value)}
										/>
									</Field>
								</div>
							</div>
						</Panel>

						<Panel title="Audience" description="Who the posts are for.">
							<div className="space-y-brand-4">
								<Field
									id="primary"
									label="Main audience"
									hint="Who this is mainly for."
								>
									<Textarea
										id="primary"
										rows={3}
										value={primary}
										disabled={readOnly}
										onChange={(event) => setPrimary(event.target.value)}
									/>
								</Field>

								<Field
									id="segments"
									label="Segments"
									hint="One per line. Groups worth addressing differently."
								>
									<Textarea
										id="segments"
										rows={3}
										value={segments}
										disabled={readOnly}
										onChange={(event) => setSegments(event.target.value)}
									/>
								</Field>
							</div>
						</Panel>

						{readOnly ? (
							<p className="rounded-md border border-dashed p-brand-4 type-caption text-muted-foreground">
								You have view-only access to this workspace.
							</p>
						) : (
							<div className="sticky bottom-0 z-10 -mx-brand-4 flex items-center gap-brand-4 border-t bg-background/90 px-brand-4 py-3 backdrop-blur-md sm:mx-0 sm:rounded-lg sm:border">
								<Button type="submit" disabled={save.isPending || !name.trim()}>
									{save.isPending ? "Saving…" : "Save brand"}
								</Button>
								<SaveStatus success={save.isSuccess} error={save.error} />
							</div>
						)}
					</form>
				</TabsContent>

				<TabsContent value="look">
					<BrandKit orgId={orgId} />
				</TabsContent>

				<TabsContent value="posts">
					<PastPosts orgId={orgId} />
				</TabsContent>
			</Tabs>
		</Page>
	);
}

function Field({
	id,
	label,
	hint,
	children,
}: {
	id: string;
	label: string;
	hint: string;
	children: ReactNode;
}) {
	return (
		<FormField htmlFor={id} label={label} hint={hint}>
			{children}
		</FormField>
	);
}
