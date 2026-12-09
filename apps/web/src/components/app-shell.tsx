import { MODULES } from "@et/core";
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
	Check,
	ChevronRight,
	ChevronsUpDown,
	LayoutDashboard,
	LayoutGrid,
	Lock,
	LogOut,
	Menu,
	Monitor,
	Moon,
	Plus,
	Share2,
	Shield,
	Sun,
	Users,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { BrandLockup } from "#/components/brand-mark";
import { ModuleLink } from "#/components/module-link";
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
import { MODULE_CATALOG } from "#/lib/module-catalog";
import { organizationsQuery, type Workspace } from "#/lib/queries";
import { type ThemePreference, useTheme } from "#/lib/theme";

type ShellUser = { name?: string | null; email: string };

/**
 * The signed-in app's frame: a sidebar that follows the workspace in the URL,
 * and a top bar with where-you-are. On small screens the sidebar becomes a
 * drawer behind the menu button.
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
				<div className="flex-1">{children}</div>
			</div>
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

function SidebarContent({ user }: { user: ShellUser }) {
	const { current, isAdmin } = useCurrentWorkspace();

	return (
		<div className="flex h-full flex-col">
			<div className="flex h-14 shrink-0 items-center px-brand-4">
				<Link
					to="/dashboard"
					className="no-underline"
					aria-label="All workspaces"
				>
					<BrandLockup size={26} />
				</Link>
			</div>

			<div className="px-3 pb-2">
				<WorkspaceSwitcher />
			</div>

			<nav
				className="flex-1 space-y-brand-6 overflow-y-auto px-3 py-2"
				aria-label="Main"
			>
				{current ? (
					<WorkspaceNav org={current} />
				) : (
					<NavGroup>
						<NavItem to="/dashboard" icon={Building2} exact>
							Workspaces
						</NavItem>
					</NavGroup>
				)}

				{isAdmin ? (
					<NavGroup label="Platform">
						<NavItem to="/admin" icon={Shield}>
							Admin console
						</NavItem>
					</NavGroup>
				) : null}
			</nav>

			<div className="border-t p-3">
				<AccountMenu user={user} />
			</div>
		</div>
	);
}

function WorkspaceNav({ org }: { org: Workspace }) {
	if (org.status === "suspended") {
		return (
			<div className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3">
				<p className="flex items-center gap-1.5 type-caption font-semibold text-destructive">
					<Lock className="size-3.5" aria-hidden /> Workspace suspended
				</p>
				<p className="type-caption text-muted-foreground">
					Nothing here opens until it is reactivated. Your content is kept.
				</p>
			</div>
		);
	}

	const params = { orgId: org.id };

	return (
		<>
			<NavGroup>
				<NavLink
					to="/workspace/$orgId"
					params={params}
					icon={LayoutDashboard}
					exact
				>
					Overview
				</NavLink>
				<NavLink to="/workspace/$orgId/brand" params={params} icon={Brain}>
					Brand Brain
				</NavLink>
				<NavLink to="/workspace/$orgId/team" params={params} icon={Users}>
					Team
				</NavLink>
				<NavLink to="/workspace/$orgId/channels" params={params} icon={Share2}>
					Channels
				</NavLink>
			</NavGroup>

			<NavGroup label="Studios">
				{org.modules.map((state) => {
					const spec = MODULES[state.module];
					const Icon = MODULE_CATALOG[state.module].icon;

					if (!state.open) {
						return (
							<li key={state.module}>
								<Link
									to="/workspace/$orgId/modules"
									params={params}
									className={cn(navItemClass, "text-muted-foreground")}
									title={
										state.closedReason === "expired"
											? "Expired — ask us to renew it"
											: "Not on your plan"
									}
								>
									<Icon className="size-4 opacity-60" aria-hidden />
									<span className="flex-1 truncate">{spec.label}</span>
									<Lock className="size-3.5" aria-hidden />
								</Link>
							</li>
						);
					}

					return (
						<li key={state.module}>
							<ModuleLink
								module={state.module}
								orgId={org.id}
								className={navItemClass}
								activeClassName={navItemActiveClass}
							>
								<Icon className="size-4" aria-hidden />
								<span className="flex-1 truncate">{spec.label}</span>
								{state.credits ? (
									<span
										className="rounded-full bg-muted px-1.5 text-[11px] font-semibold text-muted-foreground tabular-nums"
										title={`${state.credits.remaining} of ${state.credits.monthly} credits left this month`}
									>
										{state.credits.remaining}
									</span>
								) : null}
							</ModuleLink>
						</li>
					);
				})}
				<NavLink
					to="/workspace/$orgId/modules"
					params={params}
					icon={LayoutGrid}
				>
					All modules
				</NavLink>
			</NavGroup>
		</>
	);
}

const navItemClass =
	"flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium text-sidebar-foreground/80 no-underline transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";
const navItemActiveClass =
	"bg-sidebar-accent !text-sidebar-accent-foreground [&>svg:first-child]:text-brand";

function NavGroup({
	label,
	children,
}: {
	label?: string;
	children: ReactNode;
}) {
	return (
		<div className="space-y-1">
			{label ? (
				<p className="px-2.5 pb-1 type-label text-muted-foreground">{label}</p>
			) : null}
			<ul className="space-y-0.5">{children}</ul>
		</div>
	);
}

/** A sidebar link to a page that takes no params. */
function NavItem({
	to,
	icon: Icon,
	exact,
	children,
}: {
	to: "/dashboard" | "/admin";
	icon: typeof Users;
	exact?: boolean;
	children: ReactNode;
}) {
	return (
		<li>
			<Link
				to={to}
				className={navItemClass}
				activeProps={{ className: navItemActiveClass }}
				activeOptions={{ exact }}
			>
				<Icon className="size-4" aria-hidden />
				<span className="truncate">{children}</span>
			</Link>
		</li>
	);
}

/** A sidebar link to one of the current workspace's own pages. */
function NavLink({
	to,
	params,
	icon: Icon,
	exact,
	children,
}: {
	to:
		| "/workspace/$orgId"
		| "/workspace/$orgId/brand"
		| "/workspace/$orgId/team"
		| "/workspace/$orgId/channels"
		| "/workspace/$orgId/modules";
	params: { orgId: string };
	icon: typeof Users;
	exact?: boolean;
	children: ReactNode;
}) {
	return (
		<li>
			<Link
				to={to}
				params={params}
				className={navItemClass}
				activeProps={{ className: navItemActiveClass }}
				activeOptions={{ exact, includeSearch: false }}
			>
				<Icon className="size-4" aria-hidden />
				<span className="truncate">{children}</span>
			</Link>
		</li>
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

/** Section names for the breadcrumb, by route id. */
const SECTIONS: Record<string, string> = {
	"/_authed/dashboard": "Workspaces",
	"/_authed/admin": "Admin console",
	"/_authed/workspace/$orgId/": "Overview",
	"/_authed/workspace/$orgId/brand": "Brand Brain",
	"/_authed/workspace/$orgId/team": "Team",
	"/_authed/workspace/$orgId/channels": "Channels",
	"/_authed/workspace/$orgId/modules": "Modules",
	"/_authed/content/$orgId": MODULES.content.label,
	"/_authed/marketing/$orgId/": MODULES.marketing.label,
	"/_authed/marketing/$orgId/$productId": MODULES.marketing.label,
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
