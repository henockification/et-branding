import type { ModuleKey } from "@et/core";
import { useQuery } from "@tanstack/react-query";
import {
	Link,
	useMatches,
	useParams,
	useRouter,
	useRouterState,
} from "@tanstack/react-router";
import { cn } from "cn";
import {
	Brain,
	Building2,
	ChartColumn,
	Check,
	ChevronRight,
	ChevronsUpDown,
	FileText,
	House,
	Lock,
	LogOut,
	Menu,
	MessageCircle,
	Monitor,
	Moon,
	Plus,
	Settings,
	Shield,
	Sparkles,
	Sun,
	type Users,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { BrandLockup } from "#/components/brand-mark";
import { ThemeToggle } from "#/components/theme-toggle";
import { Button } from "#/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { Sheet, SheetContent } from "#/components/ui/sheet";
import { signOut } from "#/lib/auth-client";
import { organizationsQuery, type Workspace } from "#/lib/queries";
import { type ThemePreference, useTheme } from "#/lib/theme";

type ShellUser = { name?: string | null; email: string };

/**
 * The signed-in app's frame: a sidebar that follows the workspace in the URL,
 * and a top bar with where-you-are. On phones the sidebar becomes a drawer
 * behind the menu button, and the main sections sit in a bottom tab bar.
 */
export function AppShell({
	user,
	children,
}: {
	user: ShellUser;
	children: ReactNode;
}) {
	const [drawerOpen, setDrawerOpen] = useState(false);
	const pathname = useRouterState({ select: (s) => s.location.pathname });

	// Any navigation closes the drawer, whichever link caused it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger, not an input.
	useEffect(() => {
		setDrawerOpen(false);
	}, [pathname]);

	return (
		<div className="min-h-dvh bg-background lg:pl-64">
			<aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r bg-sidebar lg:flex lg:flex-col">
				<SidebarContent user={user} />
			</aside>

			<Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
				<SheetContent title="Navigation" side="left">
					<SidebarContent user={user} />
				</SheetContent>
			</Sheet>

			<div className="flex min-h-dvh min-w-0 flex-col">
				<Topbar onOpenMenu={() => setDrawerOpen(true)} />
				<div className="flex-1 pb-20 lg:pb-0">{children}</div>
			</div>

			<MobileTabs />
		</div>
	);
}

/** The workspace the URL is about, if any. */
function useCurrentWorkspace() {
	const params = useParams({ strict: false }) as { orgId?: string };
	const { data } = useQuery(organizationsQuery);
	const current = params.orgId
		? data?.organizations.find((org) => org.id === params.orgId)
		: undefined;
	return {
		orgId: params.orgId,
		current,
		workspaces: data?.organizations ?? [],
		isAdmin: data?.isAdmin ?? false,
	};
}

function workspaceName(org: Workspace): string {
	return org.brandName ?? org.name;
}

function initials(text: string): string {
	const words = text.trim().split(/\s+/).filter(Boolean);
	const letters =
		words.length > 1
			? `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`
			: text.slice(0, 2);
	return letters.toUpperCase() || "?";
}

/**
 * The five places in a workspace. Posts and Studio are paid modules; the
 * rest are always there. Settings gathers Channels, Team and Plan.
 */
type Section =
	| "home"
	| "posts"
	| "comments"
	| "studio"
	| "ads"
	| "brand"
	| "settings";

const SECTION_NAV: {
	key: Section;
	label: string;
	icon: typeof Users;
	module?: ModuleKey;
}[] = [
	{ key: "home", label: "Home", icon: House },
	{ key: "posts", label: "Posts", icon: FileText, module: "content" },
	{
		key: "comments",
		label: "Comments",
		icon: MessageCircle,
		module: "content",
	},
	{ key: "studio", label: "Studio", icon: Sparkles, module: "marketing" },
	{ key: "ads", label: "Ads", icon: ChartColumn, module: "ads" },
	{ key: "brand", label: "Brand", icon: Brain },
];

/** Which section the URL is in, for highlighting. */
function useSection(): Section | null {
	const pathname = useRouterState({ select: (s) => s.location.pathname });
	if (/^\/content\/[^/]+\/comments/.test(pathname)) return "comments";
	if (pathname.startsWith("/content/")) return "posts";
	if (pathname.startsWith("/marketing/")) return "studio";
	if (pathname.startsWith("/ads/")) return "ads";
	if (/^\/workspace\/[^/]+\/brand/.test(pathname)) return "brand";
	if (/^\/workspace\/[^/]+\/(channels|team|modules)/.test(pathname)) {
		return "settings";
	}
	if (/^\/workspace\/[^/]+\/?$/.test(pathname)) return "home";
	return null;
}

/** A link to one section of a workspace; a closed module goes to Plan. */
function SectionLink({
	orgId,
	section,
	className,
	children,
	locked,
}: {
	orgId: string;
	section: Section;
	className?: string;
	children: ReactNode;
	locked?: boolean;
}) {
	const params = { orgId };
	if (locked) {
		return (
			<Link
				to="/workspace/$orgId/modules"
				params={params}
				className={className}
			>
				{children}
			</Link>
		);
	}
	switch (section) {
		case "home":
			return (
				<Link to="/workspace/$orgId" params={params} className={className}>
					{children}
				</Link>
			);
		case "posts":
			return (
				<Link to="/content/$orgId" params={params} className={className}>
					{children}
				</Link>
			);
		case "comments":
			return (
				<Link
					to="/content/$orgId/comments"
					params={params}
					className={className}
				>
					{children}
				</Link>
			);
		case "studio":
			return (
				<Link to="/marketing/$orgId" params={params} className={className}>
					{children}
				</Link>
			);
		case "ads":
			return (
				<Link to="/ads/$orgId" params={params} className={className}>
					{children}
				</Link>
			);
		case "brand":
			return (
				<Link
					to="/workspace/$orgId/brand"
					params={params}
					className={className}
				>
					{children}
				</Link>
			);
		case "settings":
			return (
				<Link
					to="/workspace/$orgId/channels"
					params={params}
					className={className}
				>
					{children}
				</Link>
			);
	}
}

function SidebarContent({ user }: { user: ShellUser }) {
	const { current, isAdmin } = useCurrentWorkspace();
	const section = useSection();
	const usable = current && current.status !== "suspended";

	return (
		<div className="flex h-full flex-col">
			<div className="flex h-16 shrink-0 items-center px-5">
				<Link
					to="/dashboard"
					className="no-underline"
					aria-label="All workspaces"
				>
					<BrandLockup size={28} />
				</Link>
			</div>

			<div className="px-3 pb-3">
				<WorkspaceSwitcher />
			</div>

			<nav
				className="flex-1 space-y-brand-6 overflow-y-auto px-3 py-2"
				aria-label="Main"
			>
				{current ? (
					<WorkspaceNav org={current} section={section} />
				) : (
					<ul className="space-y-1">
						<li>
							<Link
								to="/dashboard"
								className={navItemClass}
								activeProps={{ className: navItemActiveClass }}
							>
								<Building2 className="size-5" aria-hidden />
								Workspaces
							</Link>
						</li>
					</ul>
				)}

				{isAdmin ? (
					<div className="space-y-1">
						<p className="px-3 pb-1 type-label text-muted-foreground">
							Platform
						</p>
						<ul>
							<li>
								<Link
									to="/admin"
									className={navItemClass}
									activeProps={{ className: navItemActiveClass }}
								>
									<Shield className="size-5" aria-hidden />
									Admin console
								</Link>
							</li>
						</ul>
					</div>
				) : null}
			</nav>

			<div className="space-y-1 border-t p-3">
				{usable ? (
					<SectionLink
						orgId={current.id}
						section="settings"
						className={cn(
							navItemClass,
							section === "settings" && navItemActiveClass,
						)}
					>
						<Settings className="size-5" aria-hidden />
						Settings
					</SectionLink>
				) : null}
				<AccountMenu user={user} />
			</div>
		</div>
	);
}

function WorkspaceNav({
	org,
	section,
}: {
	org: Workspace;
	section: Section | null;
}) {
	if (org.status === "suspended") {
		return (
			<div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
				<p className="flex items-center gap-1.5 type-caption font-semibold text-destructive">
					<Lock className="size-3.5" aria-hidden /> Workspace suspended
				</p>
				<p className="type-caption text-muted-foreground">
					Nothing here opens until it is reactivated. Your content is kept.
				</p>
			</div>
		);
	}

	return (
		<ul className="space-y-1">
			{SECTION_NAV.map((item) => {
				const state = item.module
					? org.modules.find((m) => m.module === item.module)
					: undefined;
				const locked = Boolean(item.module && !state?.open);
				const active = section === item.key;
				return (
					<li key={item.key}>
						<SectionLink
							orgId={org.id}
							section={item.key}
							locked={locked}
							className={cn(
								navItemClass,
								active && navItemActiveClass,
								locked && "text-muted-foreground",
							)}
						>
							<item.icon className="size-5" aria-hidden />
							<span className="flex-1 truncate">{item.label}</span>
							{locked ? (
								<Lock
									className="size-3.5"
									aria-label={
										state?.closedReason === "expired"
											? "Expired"
											: "Not on your plan"
									}
								/>
							) : item.key === "posts" && org.waiting > 0 ? (
								<span
									className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-on-brand tabular-nums"
									title={`${org.waiting} waiting for approval`}
								>
									{org.waiting}
								</span>
							) : item.key === "comments" && org.commentsWaiting > 0 ? (
								<span
									className="flex h-5 min-w-5 items-center justify-center rounded-full bg-needs px-1.5 text-[11px] font-bold text-white tabular-nums"
									title={`${org.commentsWaiting} comments need you`}
								>
									{org.commentsWaiting}
								</span>
							) : item.key === "studio" && state?.credits ? (
								<span
									className="rounded-full bg-muted px-1.5 text-[11px] font-semibold text-muted-foreground tabular-nums"
									title={`${state.credits.remaining} of ${state.credits.monthly} credits left this month`}
								>
									{state.credits.remaining}
								</span>
							) : null}
						</SectionLink>
					</li>
				);
			})}
		</ul>
	);
}

const navItemClass =
	"flex h-11 items-center gap-3 rounded-lg px-3 text-[15px] font-semibold text-sidebar-foreground/75 no-underline transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";
const navItemActiveClass =
	"bg-sidebar-accent !text-sidebar-accent-foreground font-bold [&>svg:first-child]:text-brand";

/** Phones: the four places used most, always one tap away. */
function MobileTabs() {
	const { current } = useCurrentWorkspace();
	const section = useSection();
	if (!current || current.status === "suspended") return null;

	const tabs: { key: Section; label: string; icon: typeof Users }[] = [
		{ key: "home", label: "Home", icon: House },
		{ key: "posts", label: "Posts", icon: FileText },
		{ key: "comments", label: "Comments", icon: MessageCircle },
		{ key: "studio", label: "Studio", icon: Sparkles },
		{ key: "settings", label: "Settings", icon: Settings },
	];

	return (
		<nav
			aria-label="Sections"
			className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t bg-card/95 px-2 pt-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden"
		>
			{tabs.map((tab) => {
				const module = SECTION_NAV.find((n) => n.key === tab.key)?.module;
				const locked = Boolean(
					module && !current.modules.find((m) => m.module === module)?.open,
				);
				const active = section === tab.key;
				return (
					<SectionLink
						key={tab.key}
						orgId={current.id}
						section={tab.key}
						locked={locked}
						className={cn(
							"relative flex min-h-12 flex-col items-center justify-center gap-1 rounded-lg text-xs font-bold no-underline",
							active ? "text-brand" : "text-muted-foreground",
						)}
					>
						<tab.icon className="size-5" aria-hidden />
						{tab.label}
						{tab.key === "posts" && current.waiting > 0 ? (
							<span className="absolute top-0.5 left-1/2 ml-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-bold text-on-brand">
								{current.waiting}
							</span>
						) : tab.key === "comments" && current.commentsWaiting > 0 ? (
							<span className="absolute top-0.5 left-1/2 ml-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-needs px-1 text-[10px] font-bold text-white">
								{current.commentsWaiting}
							</span>
						) : null}
					</SectionLink>
				);
			})}
		</nav>
	);
}

function WorkspaceAvatar({
	name,
	className,
}: {
	name: string;
	className?: string;
}) {
	return (
		<span
			className={cn(
				"flex size-8 shrink-0 items-center justify-center rounded-md bg-brand text-xs font-bold text-on-brand",
				className,
			)}
			aria-hidden
		>
			{initials(name)}
		</span>
	);
}

function WorkspaceSwitcher() {
	const { current, workspaces, isAdmin } = useCurrentWorkspace();

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					className="flex w-full items-center gap-2.5 rounded-md border bg-card p-2 text-left transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
				>
					{current ? (
						<WorkspaceAvatar name={workspaceName(current)} />
					) : (
						<span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
							<Building2 className="size-4" aria-hidden />
						</span>
					)}
					<span className="min-w-0 flex-1">
						<span className="block truncate text-sm font-semibold">
							{current ? workspaceName(current) : "Choose a workspace"}
						</span>
						<span className="block truncate text-xs text-muted-foreground capitalize">
							{current
								? current.role
								: `${workspaces.length} workspace${workspaces.length === 1 ? "" : "s"}`}
						</span>
					</span>
					<ChevronsUpDown
						className="size-4 shrink-0 text-muted-foreground"
						aria-hidden
					/>
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align="start"
				className="w-(--radix-dropdown-menu-trigger-width) min-w-60"
			>
				<DropdownMenuLabel>Workspaces</DropdownMenuLabel>
				{workspaces.length === 0 ? (
					<p className="px-2 py-1.5 type-caption text-muted-foreground">
						You are not in a workspace yet.
					</p>
				) : null}
				{workspaces.map((org) => (
					<DropdownMenuItem key={org.id} asChild>
						<Link to="/workspace/$orgId" params={{ orgId: org.id }}>
							<WorkspaceAvatar
								name={workspaceName(org)}
								className="size-6 text-[10px]"
							/>
							<span className="min-w-0 flex-1 truncate">
								{workspaceName(org)}
							</span>
							{org.status === "suspended" ? (
								<Lock className="size-3.5" aria-hidden />
							) : null}
							{org.id === current?.id ? (
								<Check className="size-4 text-brand" aria-hidden />
							) : null}
						</Link>
					</DropdownMenuItem>
				))}
				<DropdownMenuSeparator />
				<DropdownMenuItem asChild>
					<Link to="/dashboard">
						<Building2 /> All workspaces
					</Link>
				</DropdownMenuItem>
				{isAdmin ? (
					<DropdownMenuItem asChild>
						<Link to="/admin">
							<Plus /> New workspace
						</Link>
					</DropdownMenuItem>
				) : null}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

const THEME_OPTIONS: {
	value: ThemePreference;
	label: string;
	icon: typeof Sun;
}[] = [
	{ value: "system", label: "Match system", icon: Monitor },
	{ value: "light", label: "Light", icon: Sun },
	{ value: "dark", label: "Dark", icon: Moon },
];

function AccountMenu({ user }: { user: ShellUser }) {
	const router = useRouter();
	const { preference, setPreference } = useTheme();
	const display = user.name || user.email;

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					className="flex w-full items-center gap-2.5 rounded-md p-1.5 text-left transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
				>
					<span
						className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-wash text-xs font-bold text-brand"
						aria-hidden
					>
						{initials(display)}
					</span>
					<span className="min-w-0 flex-1">
						<span className="block truncate text-sm font-medium">
							{display}
						</span>
						{user.name ? (
							<span className="block truncate text-xs text-muted-foreground">
								{user.email}
							</span>
						) : null}
					</span>
					<ChevronsUpDown
						className="size-4 shrink-0 text-muted-foreground"
						aria-hidden
					/>
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent side="top" align="start" className="min-w-60">
				<DropdownMenuLabel>Theme</DropdownMenuLabel>
				<DropdownMenuRadioGroup
					value={preference}
					onValueChange={(value) => setPreference(value as ThemePreference)}
				>
					{THEME_OPTIONS.map((option) => (
						<DropdownMenuRadioItem key={option.value} value={option.value}>
							<option.icon className="text-muted-foreground" aria-hidden />
							{option.label}
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
				<DropdownMenuSeparator />
				<DropdownMenuItem asChild>
					<Link to="/dashboard">
						<Building2 /> All workspaces
					</Link>
				</DropdownMenuItem>
				<DropdownMenuItem
					variant="destructive"
					onSelect={async () => {
						await signOut();
						// Full reload so server loaders re-run without the session cookie.
						router.navigate({ href: "/", reloadDocument: true });
					}}
				>
					<LogOut className="text-destructive" /> Sign out
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Section names for the top bar, by route id. */
const SECTIONS: Record<string, string> = {
	"/_authed/dashboard": "Workspaces",
	"/_authed/admin": "Admin console",
	"/_authed/workspace/$orgId/": "Home",
	"/_authed/workspace/$orgId/brand": "Brand",
	"/_authed/workspace/$orgId/team": "Settings",
	"/_authed/workspace/$orgId/channels": "Settings",
	"/_authed/workspace/$orgId/modules": "Settings",
	"/_authed/content/$orgId": "Posts",
	"/_authed/content/$orgId_/comments": "Comments",
	"/_authed/content/$orgId_/new": "Posts",
	"/_authed/marketing/$orgId/": "Studio",
	"/_authed/ads/$orgId": "Ads",
	"/_authed/marketing/$orgId/$productId": "Studio",
};

function Topbar({ onOpenMenu }: { onOpenMenu: () => void }) {
	const { current } = useCurrentWorkspace();
	const routeId = useMatches({
		select: (matches) => matches[matches.length - 1]?.routeId ?? "",
	});
	const section = SECTIONS[routeId];
	const onProduct = routeId === "/_authed/marketing/$orgId/$productId";

	return (
		<header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-background/85 px-brand-4 backdrop-blur-md sm:px-brand-6">
			<Button
				variant="ghost"
				size="icon-sm"
				className="-ml-1.5 lg:hidden"
				onClick={onOpenMenu}
				aria-label="Open navigation"
			>
				<Menu className="size-5" aria-hidden />
			</Button>

			<nav
				aria-label="Breadcrumb"
				className="flex min-w-0 flex-1 items-center gap-1.5 text-sm"
			>
				{current ? (
					<>
						<Link
							to="/workspace/$orgId"
							params={{ orgId: current.id }}
							className="hidden max-w-48 truncate text-muted-foreground no-underline hover:text-foreground sm:inline"
						>
							{workspaceName(current)}
						</Link>
						{section ? (
							<ChevronRight
								className="hidden size-3.5 shrink-0 text-muted-foreground sm:block"
								aria-hidden
							/>
						) : null}
					</>
				) : null}
				{section && onProduct && current ? (
					<>
						<Link
							to="/marketing/$orgId"
							params={{ orgId: current.id }}
							className="truncate text-muted-foreground no-underline hover:text-foreground"
						>
							{section}
						</Link>
						<ChevronRight
							className="size-3.5 shrink-0 text-muted-foreground"
							aria-hidden
						/>
						<span className="truncate font-medium">Product</span>
					</>
				) : section ? (
					<span className="truncate font-medium">{section}</span>
				) : null}
			</nav>

			<ThemeToggle />
		</header>
	);
}
