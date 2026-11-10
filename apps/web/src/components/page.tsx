import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * The building blocks every signed-in screen is made of, so pages differ in
 * what they say rather than in how they are laid out.
 */

/** The width a page sits in. `narrow` for forms, `wide` for galleries. */
export function Page({
	width = "default",
	className,
	children,
}: {
	width?: "narrow" | "default" | "wide";
	className?: string;
	children: ReactNode;
}) {
	return (
		<main
			className={cn(
				"mx-auto w-full space-y-brand-6 px-brand-4 py-brand-6 sm:px-brand-6 lg:py-8",
				width === "narrow" && "max-w-3xl",
				width === "default" && "max-w-5xl",
				width === "wide" && "max-w-7xl",
				className,
			)}
		>
			{children}
		</main>
	);
}

export function PageHeader({
	kicker,
	title,
	description,
	actions,
	icon: Icon,
}: {
	kicker?: ReactNode;
	title: ReactNode;
	description?: ReactNode;
	actions?: ReactNode;
	icon?: LucideIcon;
}) {
	return (
		<header className="flex flex-wrap items-start justify-between gap-brand-4">
			<div className="flex min-w-0 items-start gap-brand-4">
				{Icon ? (
					<span className="hidden size-11 shrink-0 items-center justify-center rounded-md bg-brand-wash text-brand sm:flex">
						<Icon className="size-5" aria-hidden />
					</span>
				) : null}
				<div className="min-w-0 space-y-1">
					{kicker ? <p className="type-label text-brand">{kicker}</p> : null}
					<h1 className="type-heading break-words">{title}</h1>
					{description ? (
						<p className="type-body max-w-prose text-muted-foreground">
							{description}
						</p>
					) : null}
				</div>
			</div>
			{actions ? (
				<div className="flex flex-wrap items-center gap-2">{actions}</div>
			) : null}
		</header>
	);
}

/** A bordered card with an optional heading row. */
export function Panel({
	title,
	description,
	actions,
	id,
	className,
	bodyClassName,
	children,
}: {
	title?: ReactNode;
	description?: ReactNode;
	actions?: ReactNode;
	id?: string;
	className?: string;
	bodyClassName?: string;
	children: ReactNode;
}) {
	return (
		<section
			id={id}
			className={cn("scroll-mt-20 rounded-lg border bg-card", className)}
		>
			{title || actions ? (
				<div className="flex flex-wrap items-start justify-between gap-2 border-b px-brand-4 py-3 sm:px-brand-6">
					<div className="min-w-0 space-y-0.5">
						{title ? <h2 className="type-title">{title}</h2> : null}
						{description ? (
							<p className="type-caption text-muted-foreground">
								{description}
							</p>
						) : null}
					</div>
					{actions ? (
						<div className="flex items-center gap-2">{actions}</div>
					) : null}
				</div>
			) : null}
			<div className={cn("p-brand-4 sm:p-brand-6", bodyClassName)}>
				{children}
			</div>
		</section>
	);
}

/** What a list says when it has nothing in it, and what to do about it. */
export function EmptyState({
	icon: Icon,
	title,
	children,
	action,
	className,
}: {
	icon?: LucideIcon;
	title: ReactNode;
	children?: ReactNode;
	action?: ReactNode;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"flex flex-col items-center gap-2 rounded-lg border border-dashed px-brand-6 py-brand-12 text-center",
				className,
			)}
		>
			{Icon ? (
				<span className="mb-1 flex size-10 items-center justify-center rounded-full bg-brand-wash text-brand">
					<Icon className="size-5" aria-hidden />
				</span>
			) : null}
			<p className="type-title">{title}</p>
			{children ? (
				<div className="type-caption max-w-sm text-muted-foreground">
					{children}
				</div>
			) : null}
			{action ? <div className="mt-2">{action}</div> : null}
		</div>
	);
}

export function StatCard({
	label,
	value,
	hint,
	icon: Icon,
}: {
	label: ReactNode;
	value: ReactNode;
	hint?: ReactNode;
	icon?: LucideIcon;
}) {
	return (
		<div className="rounded-lg border bg-card p-brand-4">
			<dt className="flex items-center gap-1.5 type-caption text-muted-foreground">
				{Icon ? <Icon className="size-3.5" aria-hidden /> : null}
				{label}
			</dt>
			<dd className="mt-1 font-display text-2xl font-semibold tracking-tight">
				{value}
			</dd>
			{hint ? (
				<p className="mt-0.5 type-caption text-muted-foreground">{hint}</p>
			) : null}
		</div>
	);
}

/** A label above an input, with an optional hint between them. */
export function FormField({
	label,
	htmlFor,
	hint,
	className,
	children,
}: {
	label: ReactNode;
	htmlFor: string;
	hint?: ReactNode;
	className?: string;
	children: ReactNode;
}) {
	return (
		<div className={cn("space-y-1.5", className)}>
			<label htmlFor={htmlFor} className="block text-sm font-medium">
				{label}
			</label>
			{children}
			{hint ? (
				<p className="type-caption text-muted-foreground">{hint}</p>
			) : null}
		</div>
	);
}

/** One line of mutation feedback: saving, saved, or what went wrong. */
export function SaveStatus({
	pending,
	success,
	error,
	pendingText,
}: {
	pending?: boolean;
	success?: boolean;
	error?: { message: string } | null;
	pendingText?: string;
}) {
	if (pending && pendingText) {
		return (
			<span className="type-caption text-muted-foreground">{pendingText}</span>
		);
	}
	if (error) {
		return (
			<span className="type-caption text-destructive" role="alert">
				{error.message}
			</span>
		);
	}
	if (success) {
		return <span className="type-caption text-primary">Saved.</span>;
	}
	return null;
}
