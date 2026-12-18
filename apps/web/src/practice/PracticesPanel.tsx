import { displayName } from '@slayin/core';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errText } from '../admin/AdminApp.tsx';
import { useNotify } from '../lib/toast.tsx';
import { ArchivedAndTrash, useLifecycleActions } from '../components/Lifecycle.tsx';
import { splitByLifecycle } from '../lib/lifecycle.ts';
import { getPracticeApi } from '../lib/env.ts';
import { useClub } from './clubScope.tsx';
import type { PracticeSummary, RosterMember } from './practiceApi.ts';

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const fmtDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

/** Pick who is here from the active roster. */
export function AttendancePicker({ members, chosen, onChange }: { members: RosterMember[]; chosen: Set<string>; onChange: (s: Set<string>) => void }) {
  if (members.length === 0) return <p className="muted" style={{ margin: 0 }}>Nobody to add. Add shooters on the Roster tab.</p>;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row-form">
        <button type="button" className="btn btn-line btn-sm" onClick={() => onChange(new Set(members.map((m) => m.id)))}>Everyone</button>
        <button type="button" className="btn btn-line btn-sm" onClick={() => onChange(new Set())}>Nobody</button>
        <span className="muted small">{chosen.size} here</span>
      </div>
      <div className="attend">
        {members.map((m) => (
          <label key={m.id}>
            <input
              type="checkbox"
              checked={chosen.has(m.id)}
              onChange={(e) => {
                const next = new Set(chosen);
                if (e.target.checked) next.add(m.id);
                else next.delete(m.id);
                onChange(next);
              }}
            />
            <span>{displayName({ ...m, isMinor: false })}</span>
            {m.division && <small>{m.division}</small>}
          </label>
        ))}
      </div>
    </div>
  );
}

export function PracticesPanel() {
  const api = getPracticeApi();
  const { club, base } = useClub();
  const navigate = useNavigate();
  const [practices, setPractices] = useState<PracticeSummary[] | null>(null);
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [error, setError] = useState<string | null>(null);
  const notify = useNotify();
  const [form, setForm] = useState({ date: todayIso(), name: 'Practice', venue: '', groupSize: 5 });
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const loadPractices = useCallback(() => api.listPractices(club.id).then(setPractices, (e) => setError(errText(e))), [api, club.id]);
  const actions = useLifecycleActions('practice', api.lifecycle, loadPractices);
  const groups = splitByLifecycle(practices ?? []);
  useEffect(() => {
    void loadPractices();
    api.listRoster(club.id).then((r) => setRoster(r.filter((m) => m.active)), (e) => setError(errText(e)));
  }, [api, club.id, loadPractices]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    notify(null);
    setBusy(true);
    try {
      const id = await api.createPractice({ clubId: club.id, ...form, memberIds: [...chosen] });
      notify({ ok: true, text: 'Practice started.' });
      navigate(`${base}/p/${id}`);
    } catch (err) {
      notify({ ok: false, text: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      {error && <div className="error" role="alert">{error}</div>}
      <form className="card stack" onSubmit={create} aria-labelledby="newPractice">
        <span className="eyebrow" id="newPractice">Start a practice</span>
        <div className="two">
          <label className="field"><span>Date</span><input className="text" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required /></label>
          <label className="field"><span>Name</span><input className="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        </div>
        <div className="two">
          <label className="field"><span>Range (optional)</span><input className="text" value={form.venue} onChange={(e) => setForm({ ...form, venue: e.target.value })} /></label>
          <label className="field">
            <span>Shooters per group</span>
            <input className="text" type="number" min={1} max={12} value={form.groupSize} onChange={(e) => setForm({ ...form, groupSize: Number(e.target.value) || 5 })} />
          </label>
        </div>
        <span className="lab muted">Who's here?</span>
        <AttendancePicker members={roster} chosen={chosen} onChange={setChosen} />
        <button className="btn btn-clay" disabled={busy}>Start practice{chosen.size ? ` with ${chosen.size}` : ''}</button>
      </form>

      <div className="card stack">
        <span className="eyebrow">Practices</span>
        {practices === null && <p className="muted">Loading…</p>}
        {practices !== null && groups.active.length === 0 && (
          <p className="muted" style={{ margin: 0 }}>{practices.length ? 'No current practices. Archived ones and Trash are below.' : 'No practices yet.'}</p>
        )}
        {groups.active.map((p) => (
          <div className="prow" key={p.id}>
            <div>
              <b>{fmtDate(p.date)}</b> · {p.name}
              <div className="progress">{p.shooters} shooters · {p.rounds} {p.rounds === 1 ? 'round' : 'rounds'}{p.venue ? ` · ${p.venue}` : ''}</div>
            </div>
            <Link className="btn btn-ink btn-sm" to={`${base}/p/${p.id}`}>Open</Link>
          </div>
        ))}
      </div>
      <ArchivedAndTrash
        archived={groups.archived}
        trash={groups.trash}
        actions={actions}
        describe={(p) => fmtDate(p.date)}
        open={(p) => <Link className="btn btn-ink btn-sm" to={`${base}/p/${p.id}`}>Open</Link>}
      />
    </div>
  );
}
