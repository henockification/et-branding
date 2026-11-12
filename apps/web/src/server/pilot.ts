/**
 * The posting pilot: which workspaces get the new posting flow (daily check,
 * auto-generated post images, format-aware weekly plan) while it is tested.
 *
 * `POSTING_PILOT_ORGS` is a comma-separated list of organization ids, or `*`
 * for everyone. Unset means nobody: new behaviour reaches a client only when
 * it is deliberately switched on for them.
 */
function pilotList(): string[] | "all" {
	const raw = (process.env.POSTING_PILOT_ORGS ?? "").trim();
	if (raw === "*") return "all";
	return raw
		.split(",")
		.map((id) => id.trim().toLowerCase())
		.filter(Boolean);
}

export function isPostingPilot(orgId: string): boolean {
	const list = pilotList();
	return list === "all" || list.includes(orgId.toLowerCase());
}

/** For queries: null means every workspace is in the pilot. */
export function postingPilotOrgs(): string[] | null {
	const list = pilotList();
	return list === "all" ? null : list;
}
