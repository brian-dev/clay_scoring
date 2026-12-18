import type { SupabaseClient } from '@supabase/supabase-js';
import { AccountError, type AccountApi, type AdminOverview, type InviteInfo, type MyAccount, type OrgDetails } from './accountApi.ts';

export function createSupabaseAccountApi(db: SupabaseClient): AccountApi {
  const call = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new AccountError(error.message);
    return data as T;
  };
  return {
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
