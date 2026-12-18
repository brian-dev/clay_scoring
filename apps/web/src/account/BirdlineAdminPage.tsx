import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { SignIn } from '../admin/AdminApp.tsx';
import { Band } from '../components/Brand.tsx';
import { getAccountApi } from '../lib/env.ts';
import { useNotify } from '../lib/toast.tsx';
import { inviteLink, type AdminAccount, type AdminOverview } from './accountApi.ts';
import { accountErr, CopyLink, useAccount, AdultPage } from './parts.tsx';

/** For the Birdline admin: invite new organizations and see them all. */
export function BirdlineAdminPage() {
  const api = getAccountApi();
  const notify = useNotify();
  const [tick, setTick] = useState(0);
  const { account } = useAccount(tick);
  const [data, setData] = useState<AdminOverview | null>(null);
  const [people, setPeople] = useState<AdminAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ orgName: '', email: '' });
  const [newLink, setNewLink] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [o, a] = await Promise.all([api.adminOverview(), api.adminAccounts()]);
      setData(o);
      setPeople(a);
      setError(null);
    } catch (e) {
      setError(accountErr(e));
    }
  }, [api]);
  useEffect(() => {
    if (account?.platform_admin) void load();
  }, [account, load]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const id = await api.createInvite(null, form.email, 'owner', form.orgName);
      setNewLink(inviteLink(id));
      notify({ ok: true, text: `Invite ready: ${form.orgName.trim()}. Send the link to ${form.email.trim().toLowerCase()}.` });
      setForm({ orgName: '', email: '' });
      await load();
    } catch (err) {
      notify({ ok: false, text: accountErr(err) });
    }
  };

  const act = async (fn: () => Promise<void>, ok: string) => {
    try {
      await fn();
      notify({ ok: true, text: ok });
      await load();
    } catch (e) {
      notify({ ok: false, text: accountErr(e) });
    }
  };

  if (account && !account.adult) return <AdultPage label="Birdline admin" onConfirmed={() => setTick((n) => n + 1)} />;
  return (
    <div className="admin">
      <Band label="Birdline admin" />
      <main className="page wide stack">
        {account === undefined && <p className="muted">Loading…</p>}
        {account === null && <SignIn onDone={() => setTick((n) => n + 1)} eyebrow="Birdline admin" />}
        {account && !account.platform_admin && <div className="error" role="alert">Only the Birdline admin can open this page.</div>}
        {error && <div className="error" role="alert">{error}</div>}
        {account?.platform_admin && (
          <>
            <form className="card stack" onSubmit={(e) => void submit(e)} aria-label="Invite a new organization">
              <span className="eyebrow">Invite a new organization</span>
              <p className="muted small" style={{ margin: 0 }}>The person you invite becomes the organization’s owner and can invite their own organizers and coaches.</p>
              <div className="grid2">
                <label className="field"><span>Organization name</span><input className="text" value={form.orgName} maxLength={60} onChange={(e) => setForm({ ...form, orgName: e.target.value })} required /></label>
                <label className="field"><span>Owner’s email</span><input className="text" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required autoComplete="off" /></label>
              </div>
              <div><button className="btn btn-clay">Create invite</button></div>
              {newLink && <div className="ok stack" role="status" style={{ gap: 6 }}><span>Send this link. They sign in with that email address to accept.</span><CopyLink url={newLink} /></div>}
            </form>

            {data && data.invites.length > 0 && (
              <div className="card stack" role="region" aria-label="Waiting to accept">
                <span className="eyebrow">Waiting to accept</span>
                {data.invites.map((i) => (
                  <div key={i.id} className="invite-row">
                    <div><b>{i.org_name}</b> · {i.email}<div className="muted small">{i.expired ? 'Expired' : `Expires ${new Date(i.expires_at).toLocaleDateString()}`}</div></div>
                    <div className="lifecycle-btns">
                      {!i.expired && <CopyLink url={inviteLink(i.id)} label="Copy link" />}
                      <button type="button" className="btn btn-line btn-sm" onClick={async () => {
                        try {
                          await api.revokeInvite(i.id);
                          notify({ ok: true, text: `Invite for ${i.org_name} withdrawn.` });
                          await load();
                        } catch (e) {
                          notify({ ok: false, text: accountErr(e) });
                        }
                      }}>Withdraw</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {data && (
              <div className="card stack" role="region" aria-label="Organizations">
                <span className="eyebrow">Organizations · {data.orgs.length}</span>
                <div className="scroll">
                  <table className="tbl" aria-label="All organizations">
                    <thead><tr><th>Name</th><th>Owners</th><th>People</th><th>Events</th><th>Since</th><th><span className="sr-only">Actions</span></th></tr></thead>
                    <tbody>
                      {data.orgs.map((o) => (
                        <tr key={o.id}>
                          <td><Link to={`/org/${o.id}`}>{o.name}</Link>{o.suspended && <span className="pill" style={{ marginLeft: 6 }}>Suspended</span>}</td>
                          <td>{o.owners.join(', ') || <span className="muted">none</span>}</td>
                          <td>{o.members}</td>
                          <td>{o.events}</td>
                          <td className="mono">{new Date(o.created_at).toLocaleDateString()}</td>
                          <td>
                            <button type="button" className="btn btn-line btn-sm" onClick={() => {
                              if (!o.suspended && !confirm(`Suspend ${o.name}? Its people lose access to its events until you turn it back on. Public boards stay up.`)) return;
                              void act(() => api.setOrgSuspended(o.id, !o.suspended), o.suspended ? `${o.name} is back on.` : `${o.name} suspended.`);
                            }}>{o.suspended ? `Turn ${o.name} back on` : `Suspend ${o.name}`}</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {people && (
              <div className="card stack" role="region" aria-label="Accounts">
                <span className="eyebrow">Accounts · {people.length}</span>
                <p className="muted small" style={{ margin: 0 }}>Suspending an account signs it out everywhere and blocks it from every organization until you turn it back on.</p>
                <div className="scroll">
                  <table className="tbl" aria-label="All accounts">
                    <thead><tr><th>Person</th><th>Organizations</th><th>Last sign-in</th><th>Joined</th><th><span className="sr-only">Actions</span></th></tr></thead>
                    <tbody>
                      {people.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <b>{p.name || p.email}</b>{p.me && <span className="muted"> (you)</span>}
                            {p.platform_admin && <span className="pill" style={{ marginLeft: 6 }}>Birdline admin</span>}
                            {p.suspended && <span className="pill" style={{ marginLeft: 6 }}>Suspended</span>}
                            <div className="muted small">{p.email}{p.verified ? '' : ' · not confirmed'}</div>
                          </td>
                          <td>{p.orgs.length ? p.orgs.map((o) => `${o.name} (${o.role})`).join(', ') : <span className="muted">none</span>}</td>
                          <td className="mono">{p.last_sign_in_at ? new Date(p.last_sign_in_at).toLocaleDateString() : '—'}</td>
                          <td className="mono">{new Date(p.created_at).toLocaleDateString()}</td>
                          <td>
                            {!p.me && (
                              <button type="button" className="btn btn-line btn-sm" onClick={() => {
                                const who = p.name || p.email;
                                if (!p.suspended && !confirm(`Suspend ${who}? They're signed out everywhere and can't open anything until you turn them back on.`)) return;
                                void act(() => api.setAccountSuspended(p.id, !p.suspended), p.suspended ? `${who} can sign in again.` : `${who} suspended.`);
                              }}>{p.suspended ? `Unsuspend ${p.name || p.email}` : `Suspend ${p.name || p.email}`}</button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
