import { useQuery } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	notFound,
	useNavigate,
} from "@tanstack/react-router";
import {
	Clapperboard,
	ImageIcon,
	ImagePlus,
	Package,
	Plus,
	Sparkles,
	Upload,
	X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { CreditsBadge } from "#/components/credits-badge";
import { EmptyState, Page, PageHeader, Panel } from "#/components/page";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { Textarea } from "#/components/ui/textarea";
import { fetchMarketingHome } from "#/server/marketing/studio";

/** Mirrors the upload route's limits, so the form refuses before uploading. */
const MAX_PHOTOS = 6;
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

export const Route = createFileRoute("/_authed/marketing/$orgId/")({
	loader: async ({ params }) => {
		const result = await fetchMarketingHome({ data: { orgId: params.orgId } });
		// Not a member, or no Marketing Studio: the same not-found either way.
		if (!result.found) throw notFound();
		return result;
	},
	component: MarketingHome,
});

function MarketingHome() {
	const { orgId } = Route.useParams();
	const home = useQuery({
		queryKey: ["marketing-home", orgId],
		queryFn: async () => {
			const result = await fetchMarketingHome({ data: { orgId } });
			if (!result.found) throw new Error("Not found.");
			return result;
		},
		initialData: Route.useLoaderData(),
	});
	const data = home.data;

	// Nothing to show yet: open the form instead of an empty gallery.
	const [adding, setAdding] = useState(data.products.length === 0);

	return (
		<Page width="wide">
			<PageHeader
				icon={Clapperboard}
				kicker="Marketing Studio"
				title="Products"
				description="Add a product with a few good photos, then turn it into promo images and videos. The product stays exactly as photographed; the scene around it is made for you."
				actions={
					<>
						<CreditsBadge credits={data.credits} />
						{data.canEdit && !adding ? (
							<Button onClick={() => setAdding(true)}>
								<Plus aria-hidden /> New product
							</Button>
						) : null}
					</>
				}
			/>

			{data.canEdit && adding ? (
				<NewProduct
					orgId={orgId}
					onCancel={
						data.products.length > 0 ? () => setAdding(false) : undefined
					}
				/>
			) : null}

			<section className="space-y-brand-4">
				{data.products.length === 0 ? (
					data.canEdit ? null : (
						<EmptyState icon={Package} title="No products yet">
							An owner or approver can add them.
						</EmptyState>
					)
				) : (
					<ul className="grid gap-brand-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
						{data.products.map((product) => (
							<li key={product.id}>
								<Link
									to="/marketing/$orgId/$productId"
									params={{ orgId, productId: product.id }}
									className="group block overflow-hidden rounded-lg border bg-card no-underline transition-all hover:border-brand/40 hover:shadow-md"
								>
									<div className="aspect-square overflow-hidden bg-muted">
										{product.photoIds[0] ? (
											<img
												src={`/api/marketing/photo/${product.id}/${product.photoIds[0]}`}
												alt=""
												loading="lazy"
												className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
											/>
										) : (
											<div className="flex size-full items-center justify-center text-muted-foreground">
												<Package className="size-8" aria-hidden />
											</div>
										)}
									</div>
									<div className="space-y-1 p-brand-4">
										<h3 className="truncate text-sm font-semibold text-foreground">
											{product.name}
										</h3>
										<p className="flex items-center gap-3 type-caption text-muted-foreground">
											<span className="inline-flex items-center gap-1">
												<ImageIcon className="size-3.5" aria-hidden />
												{product.photoIds.length} photo
												{product.photoIds.length === 1 ? "" : "s"}
											</span>
											<span className="inline-flex items-center gap-1">
												<Sparkles className="size-3.5" aria-hidden />
												{product.promos} promo{product.promos === 1 ? "" : "s"}
											</span>
										</p>
									</div>
								</Link>
							</li>
						))}
					</ul>
				)}
			</section>
		</Page>
	);
}

function NewProduct({
	orgId,
	onCancel,
}: {
	orgId: string;
	onCancel?: () => void;
}) {
	const navigate = useNavigate();
	const [name, setName] = useState("");
	const [notes, setNotes] = useState("");
	const [files, setFiles] = useState<File[]>([]);
	const [previews, setPreviews] = useState<string[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);

	// Object URLs hold the file in memory until revoked.
	useEffect(() => {
		const urls = files.map((file) => URL.createObjectURL(file));
		setPreviews(urls);
		return () => {
			for (const url of urls) URL.revokeObjectURL(url);
		};
	}, [files]);

	function addFiles(list: FileList | null) {
		if (!list) return;
		setError(null);
		const incoming = [...list].filter((file) => file.type.startsWith("image/"));
		const tooBig = incoming.find((file) => file.size > MAX_PHOTO_BYTES);
		if (tooBig) {
			setError(`${tooBig.name} is over 20 MB.`);
			return;
		}
		setFiles((current) => [...current, ...incoming].slice(0, MAX_PHOTOS));
	}

	async function submit() {
		setPending(true);
		setError(null);
		try {
			const form = new FormData();
			form.set("orgId", orgId);
			form.set("name", name.trim());
			form.set("notes", notes.trim());
			for (const file of files) form.append("photos", file);

			const response = await fetch("/api/marketing/products", {
				method: "POST",
				body: form,
			});
			const body = (await response.json().catch(() => ({}))) as {
				productId?: string;
				error?: string;
			};
			if (!response.ok || !body.productId) {
				throw new Error(body.error ?? "Could not add that product.");
			}
			await navigate({
				to: "/marketing/$orgId/$productId",
				params: { orgId, productId: body.productId },
			});
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setPending(false);
		}
	}

	return (
		<Panel
			title="New product"
			description="A name and at least one clear photo is all it takes."
			actions={
				onCancel ? (
					<Button variant="ghost" size="sm" onClick={onCancel}>
						Cancel
					</Button>
				) : null
			}
		>
			<form
				className="space-y-brand-4"
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
			>
				<div className="grid gap-brand-4 sm:grid-cols-2">
					<div className="space-y-1.5">
						<Label htmlFor="product-name">Name</Label>
						<Input
							id="product-name"
							required
							maxLength={120}
							value={name}
							placeholder="Yirgacheffe single origin, 250 g"
							onChange={(event) => setName(event.target.value)}
						/>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="product-notes">About it (optional)</Label>
						<Textarea
							id="product-notes"
							maxLength={1000}
							rows={2}
							value={notes}
							placeholder="Floral, light roast. Sold in shops and online."
							onChange={(event) => setNotes(event.target.value)}
						/>
					</div>
				</div>

				<div className="space-y-2">
					<Label htmlFor="product-photos">
						Photos ({files.length}/{MAX_PHOTOS})
					</Label>
					<p className="type-caption text-muted-foreground">
						Clear, well-lit shots of the product itself — front, label, a second
						angle. Plain backgrounds work best.
					</p>
					<div className="flex flex-wrap gap-2">
						{previews.map((url, index) => (
							<div key={url} className="relative">
								<img
									src={url}
									alt={files[index]?.name ?? ""}
									className="size-24 rounded-md bg-muted object-cover"
								/>
								<button
									type="button"
									aria-label={`Remove ${files[index]?.name ?? "photo"}`}
									className="absolute top-1 right-1 rounded-full bg-background/90 p-0.5"
									onClick={() =>
										setFiles((current) => current.filter((_, i) => i !== index))
									}
								>
									<X className="size-3.5" aria-hidden />
								</button>
							</div>
						))}
						{files.length < MAX_PHOTOS ? (
							<label
								htmlFor="product-photos"
								className="flex size-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed type-caption text-muted-foreground hover:bg-accent"
							>
								<ImagePlus className="size-5" aria-hidden />
								Add
							</label>
						) : null}
						<input
							id="product-photos"
							type="file"
							accept="image/*"
							multiple
							className="sr-only"
							onChange={(event) => {
								addFiles(event.target.files);
								event.target.value = "";
							}}
						/>
					</div>
				</div>

				<div className="flex items-center gap-brand-4">
					<Button
						type="submit"
						disabled={pending || !name.trim() || files.length === 0}
					>
						<Upload aria-hidden />
						{pending ? "Uploading…" : "Add product"}
					</Button>
					{error ? (
						<span className="type-caption text-destructive">{error}</span>
					) : null}
				</div>
			</form>
		</Panel>
	);
}
