import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { SignIn } from '../admin/AdminApp.tsx';
import { Band } from '../components/Brand.tsx';
import { getAccountApi } from '../lib/env.ts';
import { useNotify } from '../lib/toast.tsx';
import { inviteLink, type AdminOverview } from './accountApi.ts';
import { accountErr, CopyLink, useAccount } from './parts.tsx';

/** For the Birdline admin: invite new organizations and see them all. */
export function BirdlineAdminPage() {
  const api = getAccountApi();
  const notify = useNotify();
  const [tick, setTick] = useState(0);
  const { account } = useAccount(tick);
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ orgName: '', email: '' });
  const [newLink, setNewLink] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.adminOverview());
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
                    <thead><tr><th>Name</th><th>Owners</th><th>People</th><th>Events</th><th>Since</th></tr></thead>
                    <tbody>
                      {data.orgs.map((o) => (
                        <tr key={o.id}>
                          <td><Link to={`/org/${o.id}`}>{o.name}</Link>{o.suspended && <span className="pill" style={{ marginLeft: 6 }}>Suspended</span>}</td>
                          <td>{o.owners.join(', ') || <span className="muted">none</span>}</td>
                          <td>{o.members}</td>
                          <td>{o.events}</td>
                          <td className="mono">{new Date(o.created_at).toLocaleDateString()}</td>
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
