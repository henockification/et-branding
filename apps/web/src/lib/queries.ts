import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { listOrganizations } from "#/server/organizations";

/**
 * The caller's workspaces with their module states. The sidebar, the
 * workspace switcher and the overview all read this one cache entry, so
 * anything that changes a name, a module or a credit balance invalidates it.
 */
export const organizationsQuery = queryOptions({
	queryKey: ["organizations"],
	queryFn: () => listOrganizations(),
	staleTime: 30_000,
});

export type OrganizationsData = Awaited<ReturnType<typeof listOrganizations>>;
export type Workspace = OrganizationsData["organizations"][number];

/**
 * The workspace a page is about, for route loaders. The cached list can lag
 * behind a workspace created or joined moments ago, so a miss asks once more
 * before the page decides it does not exist.
 */
export async function loadWorkspace(
	queryClient: QueryClient,
	orgId: string,
): Promise<Workspace | undefined> {
	const cached = await queryClient.ensureQueryData(organizationsQuery);
	const hit = cached.organizations.find((org) => org.id === orgId);
	if (hit) return hit;

	const fresh = await queryClient.fetchQuery({
		...organizationsQuery,
		staleTime: 0,
	});
	return fresh.organizations.find((org) => org.id === orgId);
}
