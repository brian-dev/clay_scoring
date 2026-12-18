import type { SupabaseClient } from '@supabase/supabase-js';
import { rememberSignInReturn } from '../lib/signInReturn.ts';
import { AccountError, type AccountApi, type AdminAccount, type AdminOverview, type DeleteBlocker, type InviteInfo, type MyAccount, type OrgDetails } from './accountApi.ts';

export function createSupabaseAccountApi(db: SupabaseClient): AccountApi {
  const call = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new AccountError(error.message);
    return data as T;
  };
  const authErr = (e: { message: string } | null) => {
    if (e) throw new AccountError(e.message);
  };
  return {
    confirmAdult: () => call('confirm_adult'),
    async updateName(name) {
      const n = name.replace(/\s+/g, ' ').trim();
      if (n.length > 80) throw new AccountError('Names can be up to 80 characters.');
      authErr((await db.auth.updateUser({ data: { full_name: n } })).error);
    },
    async changeEmail(email) {
      authErr((await db.auth.updateUser({ email: email.trim() }, { emailRedirectTo: `${location.origin}/account` })).error);
    },
    async setPassword(password) {
      if (password.length < 8) throw new AccountError('Use at least 8 characters.');
      authErr((await db.auth.updateUser({ password })).error);
    },
    async signInMethods() {
      const { data } = await db.auth.getUser();
      const ids = data.user?.identities ?? [];
      return { google: ids.some((i) => i.provider === 'google'), password: ids.some((i) => i.provider === 'email') };
    },
    async connectGoogle() {
      rememberSignInReturn();
      authErr((await db.auth.linkIdentity({ provider: 'google', options: { redirectTo: `${location.origin}/account` } })).error);
    },
    async sendPasswordReset(email) {
      authErr((await db.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}/account/password` })).error);
    },
    async signOutEverywhere() {
      authErr((await db.auth.signOut({ scope: 'global' })).error);
    },
    deleteBlockers: () => call<DeleteBlocker[]>('account_delete_blockers'),
    async deleteAccount() {
      await call('delete_my_account');
      await db.auth.signOut({ scope: 'local' });
    },
    adminAccounts: () => call<AdminAccount[]>('admin_accounts'),
    setAccountSuspended: (userId, suspended) => call('admin_set_account_suspended', { p_user: userId, p_suspended: suspended }),
    setOrgSuspended: (orgId, suspended) => call('admin_set_org_suspended', { p_org: orgId, p_suspended: suspended }),
    async myAccount() {
      const { data } = await db.auth.getUser();
      if (!data.user || data.user.is_anonymous) return null;
      return call<MyAccount | null>('my_account');
    },
    createInvite: (orgId, email, role, orgName) => call<string>('create_invite', { p_org: orgId, p_email: email, p_role: role, p_org_name: orgName ?? null }),
    inviteInfo: (inviteId) => call<InviteInfo | null>('invite_info', { p_invite: inviteId }),
    acceptInvite: (inviteId) => call<string>('accept_invite', { p_invite: inviteId }),
    revokeInvite: (inviteId) => call('revoke_invite', { p_invite: inviteId }),
    orgDetails: (orgId) => call<OrgDetails>('org_details', { p_org: orgId }),
    renameOrg: (orgId, name) => call('rename_organization', { p_org: orgId, p_name: name }),
    setMemberRole: (orgId, userId, role) => call('set_org_member_role', { p_org: orgId, p_user: userId, p_role: role }),
    removeMember: (orgId, userId) => call('remove_org_member', { p_org: orgId, p_user: userId }),
    adminOverview: () => call<AdminOverview>('admin_overview'),
  };
}
