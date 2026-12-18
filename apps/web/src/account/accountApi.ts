/** Accounts, organizations and invites (Birdline is invite only). */

export type OrgRole = 'owner' | 'organizer' | 'coach';

export const ORG_ROLES: { id: OrgRole; label: string; help: string }[] = [
  { id: 'owner', label: 'Owner', help: 'Runs the organization: people, invites and settings, plus everything an organizer can do.' },
  { id: 'organizer', label: 'Organizer', help: 'Creates and manages all of the organization’s events and practices.' },
  { id: 'coach', label: 'Coach', help: 'Runs the organization’s practices.' },
];
export const roleLabel = (r: OrgRole) => ORG_ROLES.find((x) => x.id === r)?.label ?? r;

export interface MyOrg {
  id: string;
  name: string;
  slug: string;
  role: OrgRole;
  suspended: boolean;
}

export interface PendingInvite {
  id: string;
  org_id: string | null;
  org_name: string;
  role: OrgRole;
  new_org: boolean;
  expires_at: string;
}

export interface MyAccount {
  email: string;
  email_verified: boolean;
  name: string;
  platform_admin: boolean;
  orgs: MyOrg[];
  invites: PendingInvite[];
  club_roles: string[];
  staff_events: number;
}

/** Orgs where this account can create and manage events. */
export const managedOrgs = (a: MyAccount | null) => (a?.orgs ?? []).filter((o) => !o.suspended && (o.role === 'owner' || o.role === 'organizer'));

/** Whether this account has any way into the organizer side (invite only). */
export const hasAccess = (a: MyAccount | null) =>
  !!a && (a.platform_admin || a.orgs.length > 0 || a.staff_events > 0 || a.club_roles.length > 0);

export interface OrgMember {
  user_id: string;
  email: string;
  name: string;
  role: OrgRole;
  me: boolean;
  since: string;
}

export interface OrgInvite {
  id: string;
  email: string;
  role: OrgRole;
  expires_at: string;
  expired: boolean;
}

export interface OrgDetails {
  id: string;
  name: string;
  slug: string;
  suspended: boolean;
  my_role: OrgRole | null;
  members: OrgMember[];
  invites: OrgInvite[];
  events: number;
}

export interface InviteInfo {
  org_name: string;
  role: OrgRole;
  new_org: boolean;
  status: 'open' | 'accepted' | 'expired' | 'revoked';
  for_me: boolean;
}

export interface AdminOverview {
  orgs: { id: string; name: string; slug: string; suspended: boolean; created_at: string; members: number; owners: string[]; events: number }[];
  invites: { id: string; email: string; org_name: string; expires_at: string; expired: boolean }[];
}

export interface AccountApi {
  myAccount(): Promise<MyAccount | null>;
  createInvite(orgId: string | null, email: string, role: OrgRole, orgName?: string): Promise<string>;
  inviteInfo(inviteId: string): Promise<InviteInfo | null>;
  acceptInvite(inviteId: string): Promise<string>;
  revokeInvite(inviteId: string): Promise<void>;
  orgDetails(orgId: string): Promise<OrgDetails>;
  renameOrg(orgId: string, name: string): Promise<void>;
  setMemberRole(orgId: string, userId: string, role: OrgRole): Promise<void>;
  removeMember(orgId: string, userId: string): Promise<void>;
  adminOverview(): Promise<AdminOverview>;
}

export class AccountError extends Error {
  override name = 'AccountError';
}

/** The link to send someone (works on this site). */
export const inviteLink = (id: string) => `${location.origin}/invite/${id}`;
