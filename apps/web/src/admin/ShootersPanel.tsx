import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { getAdminApi } from '../lib/env.ts';
import { useNotify } from '../lib/toast.tsx';
import type { EventSetup, ShooterInput } from './adminApi.ts';
import { errText } from './AdminApp.tsx';
import { activeMembers, filterRows, fullName, realSquads, rosterRows, type Filter, type RosterRow } from './roster.ts';

const EMPTY: ShooterInput = { firstName: '', lastName: '', isMinor: false, divisionId: null, team: '', registrationRef: '', email: '', phone: '' };

/** Everyone in the event: add, edit, check in, withdraw or delete, and put people in squads. */
export function ShootersPanel({ setup, onChange }: { setup: EventSetup; onChange: () => Promise<void> }) {
  const api = getAdminApi();
  const notify = useNotify();
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  /** null = closed; 'new' = adding; otherwise the shooter being edited. */
  const [editing, setEditing] = useState<'new' | RosterRow | null>(null);

  const rows = useMemo(() => rosterRows(setup), [setup]);
  const shown = filterRows(rows, filter, search);
  const counts = {
    all: rows.length,
    unsquadded: rows.filter((r) => !r.squadId && !r.withdrawn).length,
    notIn: rows.filter((r) => !r.checkedIn && !r.withdrawn).length,
    withdrawn: rows.filter((r) => r.withdrawn).length,
  };

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    notify(null);
    try {
      await fn();
      await onChange();
      notify({ ok: true, text: ok });
      return true;
    } catch (e) {
      notify({ ok: false, text: errText(e) });
      return false;
    }
  };

  const filters: [Filter, string, number][] = [
    ['all', 'Everyone', counts.all],
    ['unsquadded', 'Not in a squad', counts.unsquadded],
    ['not-checked-in', 'Not checked in', counts.notIn],
    ['withdrawn', 'Withdrawn', counts.withdrawn],
  ];

  return (
    <div className="stack">
      <div className="card stack">
        <div className="divhead">
          <span className="eyebrow">Shooters</span>
          <span className="muted small">
            {counts.all} registered · {rows.filter((r) => r.squadId).length} in squads · {rows.filter((r) => r.checkedIn).length} checked in
          </span>
        </div>
        <div className="row-form">
          <input className="text" type="search" placeholder="Search by name, team, division or squad" aria-label="Search shooters" value={search} onChange={(e) => setSearch(e.target.value)} />
          {editing !== 'new' && <button className="btn btn-clay" onClick={() => setEditing('new')}>+ Add shooter</button>}
        </div>
        <div className="filter-btns" role="group" aria-label="Show">
          {filters.map(([f, label, n]) => (
            <button key={f} type="button" className={`btn btn-sm ${filter === f ? 'btn-ink' : 'btn-line'}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {label} ({n})
            </button>
          ))}
        </div>
      </div>

      {editing && (
        <ShooterForm
          key={editing === 'new' ? 'new' : editing.shooterId}
          setup={setup}
          row={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          run={run}
        />
      )}

      <div className="card">
        {shown.length === 0 && <p className="muted" style={{ margin: 0 }}>{rows.length ? 'Nobody matches.' : 'No shooters yet. Import a registration file or add them here.'}</p>}
        <ul className="roster" aria-label="Shooters">
          {shown.map((r) => (
            <li key={r.shooterId} className={r.withdrawn ? 'withdrawn' : ''}>
              <label className="checkin" title={r.withdrawn ? 'Withdrawn' : 'Checked in'}>
                <input
                  type="checkbox"
                  checked={r.checkedIn}
                  disabled={r.withdrawn}
                  aria-label={`${fullName(r)} checked in`}
                  onChange={(e) => void run(() => api.setCheckedIn(r.shooterId, e.target.checked), `${fullName(r)} ${e.target.checked ? 'checked in' : 'no longer checked in'}.`)}
                />
              </label>
              <div className="who">
                <b>{fullName(r)}</b>
                {r.isMinor && <span className="pill">U18</span>}
                {r.withdrawn && <span className="pill wd">WD</span>}
                <small>
                  {[r.division, r.team].filter(Boolean).join(' · ')}
                  {(r.division || r.team) && ' · '}
                  {r.squadNumber ? `Squad ${r.squadNumber}, #${r.shootOrder}` : r.withdrawn ? 'Withdrawn' : <em>Not in a squad</em>}
                </small>
              </div>
              <button className="btn btn-line btn-sm" onClick={() => setEditing(r)} aria-label={`Edit ${fullName(r)}`}>Edit</button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ShooterForm({
  setup,
  row,
  onClose,
  run,
}: {
  setup: EventSetup;
  row: RosterRow | null;
  onClose: () => void;
  run: (fn: () => Promise<unknown>, ok: string) => Promise<boolean>;
}) {
  const api = getAdminApi();
  const [form, setForm] = useState<ShooterInput>(
    row
      ? { firstName: row.firstName, lastName: row.lastName, isMinor: row.isMinor, divisionId: row.divisionId, team: row.team ?? '', registrationRef: row.registrationRef ?? '', email: '', phone: '' }
      : EMPTY,
  );
  const [squadId, setSquadId] = useState<string>(row?.squadId ?? '');
  const [busy, setBusy] = useState(false);
  const squads = realSquads(setup);
  const lockedSquad = !!row && row.hasScores && !!row.squadId;
  const name = row ? fullName(row) : '';

  // Contact details are private: fetched only when editing someone.
  const editId = row?.shooterId;
  useEffect(() => {
    if (!editId) return;
    api.shooterContact(editId).then((c) => setForm((f) => ({ ...f, email: c.email ?? '', phone: c.phone ?? '' })), () => {});
  }, [api, editId]);

  const set = <K extends keyof ShooterInput>(k: K, v: ShooterInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const label = `${form.firstName.trim()} ${form.lastName.trim()}`.trim();
    const ok = await run(async () => {
      const id = await api.saveShooter(setup.event.id, row?.shooterId ?? null, form);
      if ((squadId || null) !== (row?.squadId ?? null)) await api.placeShooter(id, squadId || null, null);
    }, row ? `${label} saved.` : `${label} added${squadId ? ` to squad ${squads.find((q) => q.id === squadId)?.number}` : ''}.`);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <form className="card stack" onSubmit={(e) => void submit(e)} aria-label={row ? `Edit ${name}` : 'Add a shooter'}>
      <span className="eyebrow">{row ? `Edit ${name}` : 'Add a shooter'}</span>
      <div className="grid2">
        <label className="field"><span>First name</span><input className="text" value={form.firstName} onChange={(e) => set('firstName', e.target.value)} required autoFocus /></label>
        <label className="field"><span>Last name</span><input className="text" value={form.lastName} onChange={(e) => set('lastName', e.target.value)} /></label>
        <label className="field">
          <span>Division</span>
          <select className="text" value={form.divisionId ?? ''} onChange={(e) => set('divisionId', e.target.value || null)}>
            <option value="">No division</option>
            {setup.divisions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        {setup.event.teamMode === 'separate' && (
          <label className="field">
            <span>Team</span>
            <input className="text" list="team-names" value={form.team} onChange={(e) => set('team', e.target.value)} placeholder="None" />
            <datalist id="team-names">{setup.teams.map((t) => <option key={t.id} value={t.name} />)}</datalist>
          </label>
        )}
        <label className="field">
          <span>Squad</span>
          <select className="text" value={squadId} disabled={lockedSquad} onChange={(e) => setSquadId(e.target.value)}>
            <option value="">Not in a squad</option>
            {squads.map((q) => (
              <option key={q.id} value={q.id}>
                Squad {q.number}{setup.event.teamMode === 'squads' && q.teamName ? ` · ${q.teamName}` : ''} ({activeMembers(q).length}/{setup.event.squadSize}){q.hasScores && q.id !== row?.squadId ? ' · already shooting' : ''}
              </option>
            ))}
          </select>
          {lockedSquad && <small className="muted">Has scores, so they stay in squad {row!.squadNumber}.</small>}
          {setup.event.teamMode === 'squads' && <small className="muted">Each squad is a team: the squad decides the team.</small>}
        </label>
        <label className="field"><span>Registration ID</span><input className="text" value={form.registrationRef} onChange={(e) => set('registrationRef', e.target.value)} /></label>
        <label className="field"><span>Email (organizers only)</span><input className="text" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} /></label>
        <label className="field"><span>Phone (organizers only)</span><input className="text" type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} /></label>
      </div>
      <label className="check-row"><input type="checkbox" checked={form.isMinor} onChange={(e) => set('isMinor', e.target.checked)} /> Under 18</label>
      <div className="lifecycle-btns">
        <button className="btn btn-clay" disabled={busy}>{row ? 'Save' : 'Add shooter'}</button>
        <button type="button" className="btn btn-line" onClick={onClose}>Cancel</button>
        {row && (
          <span className="form-danger">
            {row.withdrawn ? (
              <button type="button" className="btn btn-line btn-sm" onClick={() => void run(() => api.setWithdrawn(row.shooterId, false), `${name} reinstated.`).then((ok) => ok && onClose())}>
                Reinstate
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-line btn-sm"
                onClick={() =>
                  confirm(`Withdraw ${name}? They stay on the leaderboard as WD with their scores, but get no rank or award and can't be scored any more. You can reinstate them.`) &&
                  void run(() => api.setWithdrawn(row.shooterId, true), `${name} withdrawn.`).then((ok) => ok && onClose())
                }
              >
                Withdraw
              </button>
            )}
            {row.hasScores ? (
              <small className="muted">Has scores, so they can be withdrawn but not deleted.</small>
            ) : (
              <button
                type="button"
                className="btn btn-line btn-sm danger"
                onClick={() => confirm(`Delete ${name}? This can't be undone.`) && void run(() => api.deleteShooter(row.shooterId), `${name} deleted.`).then((ok) => ok && onClose())}
              >
                Delete
              </button>
            )}
          </span>
        )}
      </div>
    </form>
  );
}
