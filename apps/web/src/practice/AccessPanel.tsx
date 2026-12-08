import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { errText } from '../admin/AdminApp.tsx';
import { getPracticeApi } from '../lib/env.ts';
import type { ClubRole } from './practiceApi.ts';

/** Board only: who can score practices and manage the roster (coach), and who manages access (board). */
export function AccessPanel() {
  const api = getPracticeApi();
  const [invites, setInvites] = useState<{ email: string; role: ClubRole }[] | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ClubRole>('coach');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setInvites(await api.listInvites());
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    }
  }, [api]);
  useEffect(() => void load(), [load]);

  const run = async (fn: () => Promise<void>, ok: string) => {
    try {
      await fn();
      await load();
      setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.setInvite(email, role, true);
      setEmail('');
    }, `${email.trim().toLowerCase()} can sign in as ${role === 'board' ? 'a board member' : 'a coach'}.`);
  };

  return (
    <div className="stack">
      {msg && <div className={msg.ok ? 'ok' : 'error'} role="status">{msg.text}</div>}
      <form className="card stack" onSubmit={add}>
        <span className="eyebrow">Coach and board access</span>
        <p className="muted small" style={{ margin: 0 }}>
          Coaches score practices, keep the roster and see every shooter's history. Board members can also change this list.
          Use club addresses (coach@, president@) where you can, so access passes to the next volunteer.
        </p>
        <div className="row-form">
          <input className="text" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="coach@pothshootingsports.org" aria-label="Email" required />
          <select className="text" value={role} onChange={(e) => setRole(e.target.value as ClubRole)} aria-label="Role" style={{ flex: 'none', width: 'auto' }}>
            <option value="coach">Coach</option>
            <option value="board">Board</option>
          </select>
          <button className="btn btn-clay btn-sm">Add</button>
        </div>
      </form>
      <div className="card stack">
        {invites === null && <p className="muted">Loading…</p>}
        {invites?.map((i) => (
          <div className="prow" key={`${i.email}-${i.role}`}>
            <span>{i.email} <span className="pill">{i.role.toUpperCase()}</span></span>
            <button
              className="btn btn-line btn-sm"
              onClick={() => confirm(`Remove ${i.role} access for ${i.email}?`) && void run(() => api.setInvite(i.email, i.role, false), `Removed ${i.email}.`)}
            >
              Remove
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
