import { AccountError, type AccountApi, type AdminAccount, type AdminOverview, type MyAccount, type OrgDetails, type OrgRole } from './accountApi.ts';

/**
 * Demo accounts: you're the owner of Cedar Creek Gun Club and the Birdline admin. Invites you
 * send are kept in this browser, and you can open their links to try accepting one.
 */
const KEY = 'cs.demo.account';
const ME = 'demo-user';

interface DemoOrg { id: string; name: string; slug: string; suspended: boolean; created_at: string }
interface DemoMember { org: string; user: string; email: string; name: string; role: OrgRole; since: string }
interface DemoInvite { id: string; org: string | null; org_name: string | null; email: string; role: OrgRole; expires_at: string; accepted: boolean; revoked: boolean }
interface Store { seq: number; orgs: DemoOrg[]; members: DemoMember[]; invites: DemoInvite[]; name?: string; adult?: boolean; google?: boolean; password?: boolean; suspended?: string[] }

const fresh = (): Store => ({
  seq: 0,
  orgs: [{ id: 'demo-org', name: 'Cedar Creek Gun Club', slug: 'cedar-creek', suspended: false, created_at: '2026-12-01T00:00:00Z' }],
  members: [
    { org: 'demo-org', user: ME, email: 'organizer@demo', name: 'Demo Organizer', role: 'owner', since: '2026-12-01T00:00:00Z' },
    { org: 'demo-org', user: 'demo-coach', email: 'coach@demo', name: 'Casey Coach', role: 'coach', since: '2026-12-02T00:00:00Z' },
  ],
  invites: [],
});
const load = (): Store => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? 'null') as Store | null) ?? fresh();
  } catch {
    return fresh();
  }
};
const save = (s: Store) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* memory only */
  }
};
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const validEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

export function createDemoAccountApi(signedIn: () => Promise<boolean>): AccountApi {
  const tx = <T>(fn: (s: Store) => T): T => {
    const s = load();
    const out = fn(s);
    save(s);
    return out;
  };
  const role = (s: Store, org: string) => s.members.find((m) => m.org === org && m.user === ME)?.role ?? null;
  const owners = (s: Store, org: string) => s.members.filter((m) => m.org === org && m.role === 'owner').length;
  const live = (i: DemoInvite) => !i.accepted && !i.revoked && new Date(i.expires_at) > new Date();

  return {
    async confirmAdult() {
      tx((s) => void (s.adult = true));
    },
    async updateName(name) {
      const n = clean(name);
      if (n.length > 80) throw new AccountError('Names can be up to 80 characters.');
      tx((s) => {
        s.name = n;
        for (const m of s.members) if (m.user === ME) m.name = n;
      });
    },
    async changeEmail(email) {
      if (!validEmail(email.trim())) throw new AccountError('Enter a valid email address.');
    },
    async setPassword(password) {
      if (password.length < 8) throw new AccountError('Use at least 8 characters.');
      tx((s) => void (s.password = true));
    },
    async signInMethods() {
      const s = load();
      return { google: !!s.google, password: !!s.password };
    },
    async connectGoogle() {
      tx((s) => void (s.google = true));
    },
    async sendPasswordReset(email) {
      if (!validEmail(email.trim())) throw new AccountError('Enter a valid email address.');
    },
    async signOutEverywhere() {},
    async deleteBlockers() {
      const s = load();
      return s.members.filter((m) => m.user === ME && m.role === 'owner' && owners(s, m.org) === 1 && (s.members.filter((x) => x.org === m.org).length > 1 || m.org === 'demo-org'))
        .map((m) => ({ org_id: m.org, org_name: s.orgs.find((o) => o.id === m.org)!.name, people: s.members.filter((x) => x.org === m.org).length - 1, events: m.org === 'demo-org' ? 1 : 0 }));
    },
    async deleteAccount() {
      if (!(load().adult ?? !demoAdultCheck())) {
        try { localStorage.removeItem('cs.demo.adultCheck'); } catch { /* ignore */ }
        return;
      }
      throw new AccountError('The demo account can’t be deleted. On Birdline, this removes your sign-in and memberships; events and scores stay.');
    },
    async adminAccounts(): Promise<AdminAccount[]> {
      const s = load();
      const people = new Map<string, DemoMember[]>();
      for (const m of s.members) people.set(m.user, [...(people.get(m.user) ?? []), m]);
      return [...people.entries()].map(([user, ms]) => ({
        id: user, email: ms[0]!.email, name: ms[0]!.name, created_at: ms[0]!.since, last_sign_in_at: user === ME ? new Date().toISOString() : null,
        verified: true, suspended: (s.suspended ?? []).includes(user), me: user === ME, platform_admin: user === ME,
        orgs: ms.map((m) => ({ id: m.org, name: s.orgs.find((o) => o.id === m.org)!.name, role: m.role })),
      }));
    },
    async setAccountSuspended(userId, suspended) {
      if (userId === ME) throw new AccountError('You can’t suspend your own account.');
      tx((s) => {
        const list = new Set(s.suspended ?? []);
        if (suspended) list.add(userId); else list.delete(userId);
        s.suspended = [...list];
      });
    },
    async setOrgSuspended(orgId, suspended) {
      tx((s) => {
        const o = s.orgs.find((x) => x.id === orgId);
        if (!o) throw new AccountError('That organization no longer exists.');
        o.suspended = suspended;
      });
    },
    async myAccount() {
      if (!(await signedIn())) return null;
      const s = load();
      const acct: MyAccount = {
        email: 'organizer@demo', email_verified: true, name: s.name ?? 'Demo Organizer', adult: s.adult ?? !demoAdultCheck(), platform_admin: true,
        orgs: s.members.filter((m) => m.user === ME).map((m) => {
          const o = s.orgs.find((x) => x.id === m.org)!;
          return { id: o.id, name: o.name, slug: o.slug, role: m.role, suspended: o.suspended };
        }),
        invites: [], club_roles: [], staff_events: 1,
      };
      return acct;
    },
    async createInvite(orgId, email, r, orgName) {
      const e = email.trim().toLowerCase();
      if (!validEmail(e)) throw new AccountError('Enter a valid email address.');
      return tx((s) => {
        if (orgId === null) {
          const name = clean(orgName ?? '');
          if (name.length < 2 || name.length > 60) throw new AccountError('Give the organization a name (2 to 60 characters).');
          const i: DemoInvite = { id: `inv-${++s.seq}`, org: null, org_name: name, email: e, role: 'owner', expires_at: new Date(Date.now() + 14 * 864e5).toISOString(), accepted: false, revoked: false };
          s.invites.push(i);
          return i.id;
        }
        const mine = role(s, orgId);
        if (!(mine === 'owner' || (mine === 'organizer' && r !== 'owner'))) throw new AccountError('Only owners can invite owners, and only owners and organizers can invite people.');
        if (s.members.some((m) => m.org === orgId && m.email === e)) throw new AccountError(`${e} is already a member. Change their role instead.`);
        const have = s.invites.find((i) => i.org === orgId && i.email === e && !i.accepted && !i.revoked);
        if (have) {
          have.role = r;
          have.expires_at = new Date(Date.now() + 14 * 864e5).toISOString();
          return have.id;
        }
        const i: DemoInvite = { id: `inv-${++s.seq}`, org: orgId, org_name: null, email: e, role: r, expires_at: new Date(Date.now() + 14 * 864e5).toISOString(), accepted: false, revoked: false };
        s.invites.push(i);
        return i.id;
      });
    },
    async inviteInfo(id) {
      const s = load();
      const i = s.invites.find((x) => x.id === id);
      if (!i) return null;
      return {
        org_name: i.org ? s.orgs.find((o) => o.id === i.org)?.name ?? '' : i.org_name ?? '', role: i.role, new_org: !i.org,
        status: i.revoked ? 'revoked' : i.accepted ? 'accepted' : new Date(i.expires_at) <= new Date() ? 'expired' : 'open',
        // The demo plays the invitee too.
        for_me: true,
      };
    },
    async acceptInvite(id) {
      return tx((s) => {
        const i = s.invites.find((x) => x.id === id);
        if (!i || i.revoked) throw new AccountError('This invite was withdrawn. Ask for a new one.');
        if (i.accepted) throw new AccountError('This invite was already used.');
        if (!live(i)) throw new AccountError('This invite has expired. Ask for a new one.');
        i.accepted = true;
        // In the demo, accepting adds the invited address as a member (you stay who you are).
        let org = i.org;
        if (!org) {
          org = `org-${++s.seq}`;
          s.orgs.push({ id: org, name: i.org_name!, slug: i.org_name!.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), suspended: false, created_at: new Date().toISOString() });
        }
        s.members.push({ org, user: `u-${++s.seq}`, email: i.email, name: '', role: i.role, since: new Date().toISOString() });
        return org;
      });
    },
    async revokeInvite(id) {
      tx((s) => {
        const i = s.invites.find((x) => x.id === id);
        if (i && !i.accepted) i.revoked = true;
      });
    },
    async orgDetails(orgId): Promise<OrgDetails> {
      const s = load();
      const o = s.orgs.find((x) => x.id === orgId);
      if (!o) throw new AccountError('You’re not a member of that organization.');
      const mine = role(s, orgId);
      return {
        ...o, my_role: mine,
        members: s.members.filter((m) => m.org === orgId).map((m) => ({ user_id: m.user, email: m.email, name: m.name, role: m.role, me: m.user === ME, since: m.since })),
        invites: mine === 'owner' || mine === 'organizer'
          ? s.invites.filter((i) => i.org === orgId && !i.accepted && !i.revoked).map((i) => ({ id: i.id, email: i.email, role: i.role, expires_at: i.expires_at, expired: new Date(i.expires_at) <= new Date() }))
          : [],
        events: orgId === 'demo-org' ? 1 : 0,
      };
    },
    async renameOrg(orgId, name) {
      tx((s) => {
        if (role(s, orgId) !== 'owner') throw new AccountError('Only owners can rename the organization.');
        const n = clean(name);
        if (n.length < 2 || n.length > 60) throw new AccountError('Organization names are 2 to 60 characters.');
        s.orgs.find((o) => o.id === orgId)!.name = n;
      });
    },
    async setMemberRole(orgId, userId, r) {
      tx((s) => {
        if (role(s, orgId) !== 'owner') throw new AccountError('Only owners can change roles.');
        const m = s.members.find((x) => x.org === orgId && x.user === userId);
        if (!m) throw new AccountError('That person isn’t a member.');
        if (m.role === 'owner' && r !== 'owner' && owners(s, orgId) <= 1) throw new AccountError('Every organization needs an owner. Make someone else an owner first.');
        m.role = r;
      });
    },
    async removeMember(orgId, userId) {
      tx((s) => {
        if (userId !== ME && role(s, orgId) !== 'owner') throw new AccountError('Only owners can remove people.');
        const m = s.members.find((x) => x.org === orgId && x.user === userId);
        if (m?.role === 'owner' && owners(s, orgId) <= 1) throw new AccountError('Every organization needs an owner. Make someone else an owner first.');
        s.members = s.members.filter((x) => !(x.org === orgId && x.user === userId));
      });
    },
    async adminOverview(): Promise<AdminOverview> {
      const s = load();
      return {
        orgs: s.orgs.map((o) => ({
          ...o, members: s.members.filter((m) => m.org === o.id).length,
          owners: s.members.filter((m) => m.org === o.id && m.role === 'owner').map((m) => m.email), events: o.id === 'demo-org' ? 1 : 0,
        })),
        invites: s.invites.filter((i) => !i.org && !i.accepted && !i.revoked).map((i) => ({ id: i.id, email: i.email, org_name: i.org_name!, expires_at: i.expires_at, expired: new Date(i.expires_at) <= new Date() })),
      };
    },
  };
}

/** Demo only: ?adultCheck=1 (or localStorage cs.demo.adultCheck) shows the 18-or-older step as a new account would. */
function demoAdultCheck(): boolean {
  try {
    if (new URLSearchParams(location.search).get('adultCheck') === '1') localStorage.setItem('cs.demo.adultCheck', '1');
    return localStorage.getItem('cs.demo.adultCheck') === '1';
  } catch {
    return false;
  }
}
