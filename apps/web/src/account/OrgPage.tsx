import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { SignIn } from '../admin/AdminApp.tsx';
import { Band } from '../components/Brand.tsx';
import { getAccountApi } from '../lib/env.ts';
import { useNotify } from '../lib/toast.tsx';
import { inviteLink, ORG_ROLES, roleLabel, type OrgDetails, type OrgRole } from './accountApi.ts';
import { accountErr, CopyLink, useAccount, AdultPage } from './parts.tsx';

/** An organization: its people, roles and invites. */
export function OrgPage() {
  const { orgId = '' } = useParams();
  const api = getAccountApi();
  const notify = useNotify();
  const navigate = useNavigate();
  const [tick, setTick] = useState(0);
  const { account, reload: reloadAccount } = useAccount(tick);
  const [org, setOrg] = useState<OrgDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<{ email: string; role: OrgRole }>({ email: '', role: 'coach' });
  const [newLink, setNewLink] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setOrg(await api.orgDetails(orgId));
      setError(null);
    } catch (e) {
      setError(accountErr(e));
    }
  }, [api, orgId]);
  useEffect(() => {
    if (account) void load();
  }, [account, load]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      notify({ ok: true, text: ok });
      await load();
      await reloadAccount();
    } catch (e) {
      notify({ ok: false, text: accountErr(e) });
    }
  };

  const owner = org?.my_role === 'owner';
  const manager = owner || org?.my_role === 'organizer';

  const sendInvite = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const id = await api.createInvite(orgId, invite.email, invite.role);
      setNewLink(inviteLink(id));
      notify({ ok: true, text: `Invite ready for ${invite.email.trim().toLowerCase()}. Send them the link.` });
      setInvite({ email: '', role: invite.role });
      await load();
    } catch (err) {
      notify({ ok: false, text: accountErr(err) });
    }
  };

  if (account && !account.adult) return <AdultPage label="Organization" onConfirmed={() => { void reloadAccount(); setTick((n) => n + 1); }} />;
  return (
    <div className="admin">
      <Band label={org ? org.name : 'Organization'} />
      <main className="page stack">
        {account === undefined && <p className="muted">Loading…</p>}
        {account === null && <SignIn onDone={() => setTick((n) => n + 1)} />}
        {error && <div className="error" role="alert">{error}</div>}
        {account && org && (
          <>
            <div className="card stack">
              <span className="eyebrow">Organization · you’re {org.my_role ? (org.my_role === 'owner' || org.my_role === 'organizer' ? 'an ' : 'a ') + roleLabel(org.my_role).toLowerCase() : 'viewing as Birdline admin'}</span>
              {owner ? (
                <form className="row-form" onSubmit={(e) => {
                  e.preventDefault();
                  const name = new FormData(e.currentTarget).get('name') as string;
                  void run(() => api.renameOrg(org.id, name), 'Name saved.');
                }}>
                  <label className="field" style={{ flex: 1 }}><span>Name</span><input className="text" name="name" defaultValue={org.name} maxLength={60} required /></label>
                  <button className="btn btn-ink btn-sm">Save name</button>
                </form>
              ) : <h2 style={{ margin: 0 }}>{org.name}</h2>}
              <p className="muted small" style={{ margin: 0 }}>{org.events} {org.events === 1 ? 'event' : 'events'} · {org.members.length} {org.members.length === 1 ? 'person' : 'people'}</p>
              {org.my_role && !org.suspended && (
                <div className="lifecycle-btns">
                  {manager && <Link className="btn btn-line btn-sm" to="/admin">Go to events</Link>}
                  <Link className="btn btn-line btn-sm" to={`/t/${org.slug}/coach`}>Go to practices</Link>
                  {owner && <Link className="btn btn-line btn-sm" to={`/t/${org.slug}/coach/look`}>Club look</Link>}
                </div>
              )}
              {org.my_role && !org.suspended && (
                <p className="muted small" style={{ margin: 0 }}>Your coaches’ address: <span className="mono">{location.host}/t/{org.slug}</span></p>
              )}
            </div>

            <div className="card stack" role="region" aria-label="People">
              <span className="eyebrow">People</span>
              <div className="scroll">
                <table className="tbl" aria-label="Members">
                  <thead><tr><th>Name</th><th>Email</th><th>Role</th><th /></tr></thead>
                  <tbody>
                    {org.members.map((m) => (
                      <tr key={m.user_id}>
                        <td>{m.name || <span className="muted">—</span>}{m.me && <span className="pill" style={{ marginLeft: 6 }}>You</span>}</td>
                        <td>{m.email}</td>
                        <td>
                          {owner ? (
                            <select className="text" aria-label={`Role for ${m.email}`} value={m.role} onChange={(e) => void run(() => api.setMemberRole(org.id, m.user_id, e.target.value as OrgRole), `${m.email} is now ${roleLabel(e.target.value as OrgRole).toLowerCase()}.`)}>
                              {ORG_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                            </select>
                          ) : roleLabel(m.role)}
                        </td>
                        <td className="actions">
                          {m.me ? (
                            <button type="button" className="link-btn" onClick={() => confirm(`Leave ${org.name}?`) && void run(() => api.removeMember(org.id, m.user_id), `You left ${org.name}.`).then(() => navigate('/account'))}>Leave</button>
                          ) : owner ? (
                            <button type="button" className="link-btn" onClick={() => confirm(`Remove ${m.email} from ${org.name}?`) && void run(() => api.removeMember(org.id, m.user_id), `${m.email} removed.`)}>Remove</button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <details className="small">
                <summary>What each role can do</summary>
                <ul>{ORG_ROLES.map((r) => <li key={r.id}><b>{r.label}:</b> {r.help}</li>)}</ul>
              </details>
            </div>

            {manager && (
              <form className="card stack" onSubmit={(e) => void sendInvite(e)} aria-label="Invite someone">
                <span className="eyebrow">Invite someone</span>
                <p className="muted small" style={{ margin: 0 }}>
                  Birdline is invite only. The invite works only for the email address you enter, and expires in 14 days.
                  Volunteers who score don’t need an invite: they scan the event’s sign-in code, or use the event code and PIN.
                </p>
                <div className="grid2">
                  <label className="field"><span>Email</span><input className="text" type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} required autoComplete="off" /></label>
                  <label className="field">
                    <span>Role</span>
                    <select className="text" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value as OrgRole })}>
                      {ORG_ROLES.filter((r) => owner || r.id !== 'owner').map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                    </select>
                  </label>
                </div>
                <div><button className="btn btn-clay">Create invite</button></div>
                {newLink && (
                  <div className="ok stack" role="status" style={{ gap: 6 }}>
                    <span>Send this link to them. They sign in with that email address to accept.</span>
                    <CopyLink url={newLink} />
                  </div>
                )}
              </form>
            )}

            {manager && org.invites.length > 0 && (
              <div className="card stack" role="region" aria-label="Pending invites">
                <span className="eyebrow">Waiting to accept</span>
                {org.invites.map((i) => (
                  <div key={i.id} className="invite-row">
                    <div>
                      <b>{i.email}</b> · {roleLabel(i.role)}
                      <div className="muted small">{i.expired ? 'Expired' : `Expires ${new Date(i.expires_at).toLocaleDateString()}`}</div>
                    </div>
                    <div className="lifecycle-btns">
                      {!i.expired && <CopyLink url={inviteLink(i.id)} label="Copy link" />}
                      <button type="button" className="btn btn-line btn-sm" onClick={() => void run(() => api.revokeInvite(i.id), `Invite for ${i.email} withdrawn.`)}>Withdraw</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <Link className="btn btn-line btn-sm" to="/account">Your account</Link>
          </>
        )}
        {account && !org && !error && <p className="muted">Loading…</p>}
      </main>
    </div>
  );
}
