import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Send, UserMinus, UserPlus } from "lucide-react";
import { useState } from "react";
import { Panel } from "#/components/page";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "#/components/ui/select";
import {
	createWebInvite,
	fetchPeople,
	removeMember,
	revokeInvite,
	setMemberRole,
} from "#/server/web-invites";

type Role = "owner" | "approver" | "member";

const ROLE_HINTS: Record<Role, string> = {
	owner: "Edits the brand and past posts, decides on drafts.",
	approver: "Same as owner, for the people who sign off posts.",
	member: "Can look, cannot change anything.",
};

/**
 * Who is in a workspace, and — for its owners — the controls: invite a
 * teammate, change a role, remove someone, withdraw an invite. How many seats
 * there are, and whether invites are allowed at all, is set by the platform
 * admin.
 */
export function People({ orgId }: { orgId: string }) {
	const queryClient = useQueryClient();
	const queryKey = ["people", orgId];
	const people = useQuery({
		queryKey,
		queryFn: () => fetchPeople({ data: { orgId } }),
	});
	const refresh = () => queryClient.invalidateQueries({ queryKey });

	const [email, setEmail] = useState("");
	const [role, setRole] = useState<Role>("owner");

	const invite = useMutation({
		mutationFn: () =>
			createWebInvite({ data: { orgId, email: email.trim(), role } }),
		onSuccess: () => {
			setEmail("");
			refresh();
		},
	});

	const revoke = useMutation({
		mutationFn: (inviteId: string) =>
			revokeInvite({ data: { orgId, inviteId } }),
		onSuccess: refresh,
	});

	const changeRole = useMutation({
		mutationFn: (input: { memberId: string; role: Role }) =>
			setMemberRole({ data: { orgId, ...input } }),
		onSuccess: refresh,
	});

	const remove = useMutation({
		mutationFn: (memberId: string) =>
			removeMember({ data: { orgId, memberId } }),
		onSuccess: refresh,
	});

	if (!people.data?.found) return null;
	const { canManage, myMemberId, members, invites, seats } = people.data;
	const full = seats.limit !== null && seats.used >= seats.limit;
	const canInvite = canManage && seats.teamInvitesEnabled && !full;

	return (
		<div id="people" className="space-y-brand-6">
			<Panel
				title="Members"
				description="Removing someone here takes away both their web and Telegram access."
				actions={
					seats.limit !== null ? (
						<Badge variant={full ? "destructive" : "outline"}>
							{seats.used} / {seats.limit} seats
						</Badge>
					) : null
				}
				bodyClassName="p-0 sm:p-0"
			>
				<ul className="divide-y">
					{members.map((member) => (
						<li
							key={member.id}
							className="flex flex-wrap items-center justify-between gap-brand-4 px-brand-4 py-3 sm:px-brand-6"
						>
							<div className="flex min-w-0 items-center gap-3">
								<span
									className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-wash text-xs font-bold text-brand"
									aria-hidden
								>
									{member.displayName.slice(0, 2).toUpperCase()}
								</span>
								<div className="min-w-0">
									<p className="truncate text-sm font-medium">
										{member.displayName}
										{member.id === myMemberId ? (
											<span className="ml-1.5 font-normal text-muted-foreground">
												(you)
											</span>
										) : null}
									</p>
									<p className="flex flex-wrap items-center gap-1.5 type-caption text-muted-foreground">
										<span className="truncate">{member.email ?? "—"}</span>
										{member.onTelegram ? (
											<Badge variant="muted" className="normal-case">
												<Send aria-hidden /> Telegram
											</Badge>
										) : null}
									</p>
								</div>
							</div>

							{canManage ? (
								<div className="flex items-center gap-2">
									<Select
										value={member.role}
										onValueChange={(value) =>
											changeRole.mutate({
												memberId: member.id,
												role: value as Role,
											})
										}
									>
										<SelectTrigger size="sm" aria-label="Role" className="w-32">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<RoleItems />
										</SelectContent>
									</Select>
									{member.id === myMemberId ? (
										<span className="w-9" aria-hidden />
									) : (
										<Button
											variant="ghost"
											size="icon-sm"
											aria-label={`Remove ${member.displayName}`}
											title="Remove"
											disabled={remove.isPending}
											onClick={() => {
												if (
													window.confirm(
														`Remove ${member.displayName} from this workspace?`,
													)
												) {
													remove.mutate(member.id);
												}
											}}
										>
											<UserMinus aria-hidden />
										</Button>
									)}
								</div>
							) : (
								<Badge variant="outline">{member.role}</Badge>
							)}
						</li>
					))}
				</ul>

				{changeRole.error || remove.error ? (
					<p className="border-t px-brand-4 py-3 type-caption text-destructive sm:px-brand-6">
						{(changeRole.error ?? remove.error)?.message}
					</p>
				) : null}
			</Panel>

			{canManage && !canInvite ? (
				<p className="rounded-md border border-dashed p-brand-4 type-caption text-muted-foreground">
					{seats.teamInvitesEnabled
						? `All ${seats.limit} seats are in use. Remove someone or withdraw an invite to add another person, or ask your account manager for more seats.`
						: "Team invites are turned off for this workspace. Contact your account manager to add people."}
				</p>
			) : null}

			{canInvite ? (
				<Panel
					title="Invite a teammate"
					description="They get an email with a link to join."
				>
					<form
						className="grid gap-brand-4 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end"
						onSubmit={(event) => {
							event.preventDefault();
							if (email.trim()) invite.mutate();
						}}
					>
						<div className="space-y-1.5">
							<Label htmlFor="invite-email">Their email</Label>
							<Input
								id="invite-email"
								type="email"
								required
								value={email}
								placeholder="teammate@company.com"
								onChange={(event) => setEmail(event.target.value)}
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="invite-role">Role</Label>
							<Select
								value={role}
								onValueChange={(value) => setRole(value as Role)}
							>
								<SelectTrigger id="invite-role" className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<RoleItems />
								</SelectContent>
							</Select>
						</div>
						<Button type="submit" disabled={invite.isPending || !email.trim()}>
							<UserPlus aria-hidden />
							{invite.isPending ? "Creating…" : "Invite"}
						</Button>
					</form>
					<p className="mt-2 type-caption text-muted-foreground">
						<span className="font-medium capitalize text-foreground">
							{role}:
						</span>{" "}
						{ROLE_HINTS[role]}
					</p>

					{invite.isError ? (
						<p className="mt-2 type-caption text-destructive">
							{invite.error.message}
						</p>
					) : null}
				</Panel>
			) : null}

			{/* Outside the form: the last invite may fill the last seat and hide it. */}
			{invite.data ? (
				<InviteLink
					url={invite.data.url}
					emailed={invite.data.emailed}
					days={invite.data.expiresInDays}
				/>
			) : null}

			{canManage && invites.length > 0 ? (
				<Panel title="Waiting to be accepted" bodyClassName="p-0 sm:p-0">
					<ul className="divide-y">
						{invites.map((pending) => (
							<li
								key={pending.id}
								className="flex flex-wrap items-center justify-between gap-2 px-brand-4 py-3 sm:px-brand-6"
							>
								<span className="min-w-0">
									<span className="block truncate text-sm">
										{pending.email}
									</span>
									<span className="block type-caption text-muted-foreground">
										<span className="capitalize">{pending.role}</span> · expires{" "}
										{new Date(pending.expiresAt).toLocaleDateString()}
									</span>
								</span>
								<Button
									variant="ghost"
									size="sm"
									disabled={revoke.isPending}
									onClick={() => revoke.mutate(pending.id)}
								>
									Withdraw
								</Button>
							</li>
						))}
					</ul>
				</Panel>
			) : null}
		</div>
	);
}

function RoleItems() {
	return (
		<>
			<SelectItem value="owner">Owner</SelectItem>
			<SelectItem value="approver">Approver</SelectItem>
			<SelectItem value="member">Member</SelectItem>
		</>
	);
}

/**
 * The link is shown once — only its hash is stored — so it is made easy to
 * copy on the spot.
 */
export function InviteLink({
	url,
	emailed,
	days,
}: {
	url: string;
	emailed: boolean;
	days: number;
}) {
	const [copied, setCopied] = useState(false);

	return (
		<div className="space-y-2 rounded-lg border border-brand/30 bg-brand-wash/50 p-brand-4">
			<p className="type-caption">
				{emailed
					? "Emailed to them. You can also send this link yourself:"
					: "Send them this link — on Telegram, WhatsApp, anywhere:"}
			</p>
			<code className="block break-all text-xs">{url}</code>
			<div className="flex items-center gap-2">
				<Button
					size="sm"
					variant="secondary"
					onClick={async () => {
						await navigator.clipboard.writeText(url);
						setCopied(true);
					}}
				>
					{copied ? <Check aria-hidden /> : <Copy aria-hidden />}
					{copied ? "Copied" : "Copy link"}
				</Button>
				<span className="type-caption text-muted-foreground">
					Works once, for {days} days. It is not shown again.
				</span>
			</div>
		</div>
	);
}
