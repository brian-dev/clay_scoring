import { useState } from 'react';
import { Link } from 'react-router-dom';
import { getAdminApi } from '../lib/env.ts';
import { fmtDay } from '../lib/lifecycle.ts';
import { useNotify } from '../lib/toast.tsx';
import type { AdminSquad, EventSetup } from './adminApi.ts';
import { errText } from './AdminApp.tsx';
import { activeMembers, describePlan, fullName, moved, needsReprint, overSize, planAutoSquad, realSquads } from './roster.ts';

const list = (nums: number[]) => (nums.length === 1 ? `Squad ${nums[0]}` : `Squads ${nums.slice(0, -1).join(', ')} and ${nums.at(-1)}`);

/** Stations squads walk to: not the stands of a game one person scores for the whole line. */
const walkedStations = (setup: EventSetup) => setup.stations.filter((s) => !setup.games.some((g) => g.id === s.gameId && g.oneScorer));

export function SquadsPanel({ setup, onChange }: { setup: EventSetup; onChange: () => Promise<void> }) {
  const api = getAdminApi();
  const notify = useNotify();
  const real = realSquads(setup);
  const practice = setup.squads.find((q) => q.isPractice);
  const unstarted = real.filter((q) => q.startStationNumber === null).length;
  const waiting = setup.unsquadded.filter((s) => !s.withdrawn);
  const reprint = needsReprint(setup);
  const tooBig = overSize(setup);
  const squadTeams = setup.event.teamMode === 'squads';
  const lineGames = setup.games.filter((g) => g.oneScorer && setup.stations.some((s) => s.gameId === g.id));
  const signCount = walkedStations(setup).length + lineGames.length;
  const [size, setSize] = useState(String(setup.event.squadSize));

  const run = async (fn: () => Promise<unknown>, ok: string | ((r: unknown) => string)) => {
    notify(null);
    try {
      const r = await fn();
      await onChange();
      notify({ ok: true, text: typeof ok === 'string' ? ok : ok(r) });
      return true;
    } catch (e) {
      notify({ ok: false, text: errText(e) });
      return false;
    }
  };

  /** Spread squads across stations (shotgun start): squad 1 → station 1, squad 2 → station 2, … wrapping. */
  const autoStart = () =>
    run(async () => {
      const stations = [...walkedStations(setup)].sort((a, b) => a.number - b.number);
      if (stations.length === 0) throw new Error('Add stations first.');
      await Promise.all(real.map((q, i) => api.setSquadStart(q.id, stations[i % stations.length]!.id)));
    }, 'Start stations assigned.');

  const saveSize = () => {
    const n = Number(size);
    if (!Number.isInteger(n) || n < 1 || n > 12) {
      notify({ ok: false, text: 'Squad size must be a whole number from 1 to 12.' });
      setSize(String(setup.event.squadSize));
      return;
    }
    if (n !== setup.event.squadSize) void run(() => api.updateEvent(setup.event.id, { squadSize: n }), `Squads hold up to ${n} shooters.`);
  };

  const autoSquad = () => {
    const plan = planAutoSquad(setup);
    if (!plan.placements.length) return;
    if (!confirm(`${describePlan(plan, setup.event.squadSize)}\n\nYou can still move anyone afterwards.`)) return;
    void run(() => api.applySquadPlan(setup.event.id, plan.placements), (r) => {
      const res = r as { placed: number; squadsCreated: number };
      return `${res.placed} shooter${res.placed === 1 ? '' : 's'} put in squads${res.squadsCreated ? `; ${res.squadsCreated} new squad${res.squadsCreated === 1 ? '' : 's'}` : ''}.`;
    });
  };

  const replaceCode = () => {
    if (!confirm('Make a new volunteer sign-in code?\n\nSheets you already printed stop working, so print the new one. Volunteers who are signed in stay signed in.')) return;
    void run(() => api.replaceVolunteerCode(setup.event.id), 'New sign-in code made. Print the new sheet.');
  };

  return (
    <div className="stack">
      <div className="card stack">
        <span className="eyebrow">Print</span>
        <p className="muted small">Print on plain paper (laminate if you can). Each squad card's QR code opens that squad's live scorecard; scorers scan it to load the squad. Station signs are scanned by volunteers to pick their station.</p>
        {reprint.length > 0 && (
          <div className="note reprint" role="status">
            <span>
              <b>{list(reprint.map((q) => q.number))}</b> changed since squad cards were printed on {fmtDay(new Date(setup.event.cardsPrintedAt!))}.
            </span>
            <Link className="btn btn-clay btn-sm" to={`/admin/${setup.event.id}/print/squads?changed=1`}>Print changed cards ({reprint.length})</Link>
          </div>
        )}
        <div className="row-form">
          <Link className="btn btn-clay" to={`/admin/${setup.event.id}/print/squads`}>Print squad cards ({real.length})</Link>
          <Link className="btn btn-ink" to={`/admin/${setup.event.id}/print/stations`}>Print station signs ({signCount})</Link>
          <Link className="btn btn-ink" to={`/admin/${setup.event.id}/print/volunteers`}>Print volunteer sign-in sheet</Link>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          Volunteers scan the sign-in sheet and type only their name. Anyone who scans it can enter scores, so keep it at the volunteer table. If it gets out, make a new code: the old sheet stops working.
        </p>
        <div className="row-form">
          <button type="button" className="btn btn-line btn-sm" onClick={replaceCode}>Make a new sign-in code</button>
        </div>
      </div>

      <div className="card stack">
        <div className="divhead">
          <span className="eyebrow">Squads</span>
          <span className="muted small">{real.length} squads · {waiting.length} shooters not in a squad</span>
        </div>
        {tooBig.length > 0 && (
          <div className="note fix" role="status" aria-label="Squads to correct">
            <b>Needs correcting:</b>
            <ul>
              {tooBig.map((q) => (
                <li key={q.id}>
                  {squadTeams && q.teamName ? `${q.teamName} (squad ${q.number})` : `Squad ${q.number}`} has {activeMembers(q).length} shooters; squads hold {setup.event.squadSize}.
                </li>
              ))}
            </ul>
            <span className="small">Move shooters to another squad{squadTeams ? ' (they join that squad\u2019s team)' : ''}, or raise the squad size.</span>
          </div>
        )}
        <div className="row-form squad-tools">
          <label className="field inline">
            <span>Squad size</span>
            <input className="text tiny" type="number" min={1} max={12} value={size} onChange={(e) => setSize(e.target.value)} onBlur={saveSize}
              onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} />
          </label>
          <button className="btn btn-line btn-sm" onClick={() => void run(() => api.addSquad(setup.event.id, null), (n) => `Squad ${n} added.`)}>+ Add a squad</button>
          {waiting.length > 0 && <button className="btn btn-ink btn-sm" onClick={autoSquad}>Auto-squad {waiting.length} shooter{waiting.length === 1 ? '' : 's'}</button>}
          {real.length > 0 && (
            <button className="btn btn-line btn-sm" onClick={() => void autoStart()}>
              {unstarted ? `Assign start stations (${unstarted} squads have none)` : 'Re-spread start stations'}
            </button>
          )}
        </div>
        <div className="squads">
          {real.map((q) => (
            <SquadCard key={q.id} squad={q} setup={setup} needsReprint={reprint.includes(q)} run={run} />
          ))}
        </div>
        {waiting.length > 0 && (
          <p className="muted small">Not in a squad yet: {waiting.map(fullName).join(', ')}. Use <b>Auto-squad</b>, add them to a squad below, or pick a squad on the Shooters tab.</p>
        )}
      </div>

      <div className="card stack">
        <span className="eyebrow">Practice squad</span>
        {practice ? (
          <>
            <p className="muted small" style={{ margin: 0 }}>Squad {practice.number} is the practice squad for volunteer phone checks. Its scores never count. It prints with the squad cards, marked PRACTICE.</p>
            <button
              className="btn btn-line"
              onClick={() =>
                confirm(`Remove practice squad ${practice.number}? Its two practice shooters and any practice taps go with it. Real squads and scores are not touched.`) &&
                void run(() => api.removePracticeSquad(setup.event.id), 'Practice squad removed.')
              }
            >
              Remove the practice squad
            </button>
          </>
        ) : (
          <button className="btn btn-ink" onClick={() => void run(() => api.ensurePracticeSquad(setup.event.id), 'Practice squad added.')}>Add a practice squad</button>
        )}
      </div>
    </div>
  );
}

function SquadCard({
  squad: q,
  setup,
  needsReprint,
  run,
}: {
  squad: AdminSquad;
  setup: EventSetup;
  needsReprint: boolean;
  run: (fn: () => Promise<unknown>, ok: string | ((r: unknown) => string)) => Promise<boolean>;
}) {
  const api = getAdminApi();
  const others = realSquads(setup).filter((x) => x.id !== q.id);
  const shooting = activeMembers(q).length;
  const over = shooting > setup.event.squadSize;
  const ids = q.members.map((m) => m.shooterId);
  const waiting = setup.unsquadded.filter((s) => !s.withdrawn);

  const renameTeam = () => {
    const v = prompt(`Team name for squad ${q.number}:`, q.teamName ?? '');
    if (v === null || v.trim() === (q.teamName ?? '')) return;
    void run(() => api.renameSquadTeam(q.id, v), `Squad ${q.number} is now ${v.trim().replace(/\s+/g, ' ')}.`);
  };

  const renumber = () => {
    const v = prompt(`New number for squad ${q.number}:`, String(q.number));
    if (v === null || v.trim() === String(q.number)) return;
    const n = Number(v.trim());
    void run(() => api.renumberSquad(q.id, n), `Squad ${q.number} is now squad ${n}.`);
  };

  return (
    <div className={`sq${over ? ' over' : ''}`} aria-label={`Squad ${q.number}`} role="group">
      <div className="divhead">
        <span className="lab">Squad {q.number}</span>
        <span className={`count${over ? ' over' : ''}`} title={over ? `More than ${setup.event.squadSize}` : undefined}>
          {shooting}/{setup.event.squadSize}
          {over && ' · over size'}
        </span>
      </div>
      {setup.event.teamMode === 'squads' && (
        <div className="sq-team">
          <b>{q.teamName ?? 'No team'}</b>
          <button className="link-btn" aria-label={`Rename squad ${q.number}'s team`} onClick={renameTeam}>Rename team</button>
        </div>
      )}
      {needsReprint && <span className="pill reprint-pill">Reprint card</span>}
      <select className="text tiny" value={setup.stations.find((s) => s.number === q.startStationNumber)?.id ?? ''} aria-label={`Squad ${q.number} start station`}
        onChange={(e) => void run(() => api.setSquadStart(q.id, e.target.value || null), `Squad ${q.number} start updated.`)}>
        <option value="">Start: —</option>
        {setup.stations.filter((s) => s.number === q.startStationNumber || walkedStations(setup).includes(s)).map((s) => <option key={s.id} value={s.id}>Start: {s.number}</option>)}
      </select>
      <ol className="sq-members">
        {q.members.map((m, i) => {
          const name = fullName(m);
          return (
            <li key={m.shooterId} className={m.withdrawn ? 'withdrawn' : ''}>
              <span className="who">
                {name}
                {m.isMinor && <span className="pill">U18</span>}
                {m.withdrawn && <span className="pill wd">WD</span>}
                {m.checkedIn && <span className="in" title="Checked in" aria-label="checked in">✓</span>}
                <small>{[m.division, m.team].filter(Boolean).join(' · ')}</small>
              </span>
              <span className="sq-btns">
                <button className="icon-btn" disabled={i === 0} aria-label={`Move ${name} up`}
                  onClick={() => void run(() => api.setSquadOrder(q.id, moved(ids, i, -1)), `${name} moved up.`)}>↑</button>
                <button className="icon-btn" disabled={i === q.members.length - 1} aria-label={`Move ${name} down`}
                  onClick={() => void run(() => api.setSquadOrder(q.id, moved(ids, i, 1)), `${name} moved down.`)}>↓</button>
                <select className="text tiny" value="" disabled={m.hasScores} aria-label={`Move ${name} to another squad`}
                  title={m.hasScores ? 'Has scores, so they stay in this squad' : undefined}
                  onChange={(e) => {
                    const to = e.target.value;
                    const target = others.find((x) => x.id === to);
                    void run(() => api.placeShooter(m.shooterId, to === 'none' ? null : to, null),
                      to === 'none' ? `${name} taken out of squad ${q.number}.` : `${name} moved to squad ${target?.number}.`);
                  }}>
                  <option value="">{m.hasScores ? 'Scored' : 'Move…'}</option>
                  {others.map((x) => (
                    <option key={x.id} value={x.id}>
                      To squad {x.number}{setup.event.teamMode === 'squads' && x.teamName ? ` · ${x.teamName}` : ''} ({activeMembers(x).length}/{setup.event.squadSize})
                    </option>
                  ))}
                  <option value="none">Out of any squad</option>
                </select>
              </span>
            </li>
          );
        })}
      </ol>
      {waiting.length > 0 && (
        <select className="text tiny" value="" aria-label={`Add a shooter to squad ${q.number}`}
          onChange={(e) => {
            const who = waiting.find((s) => s.shooterId === e.target.value);
            if (who) void run(() => api.placeShooter(who.shooterId, q.id, null), `${fullName(who)} added to squad ${q.number}.`);
          }}>
          <option value="">+ Add a shooter…</option>
          {waiting.map((s) => <option key={s.shooterId} value={s.shooterId}>{fullName(s)}{s.team ? ` (${s.team})` : ''}</option>)}
        </select>
      )}
      <div className="sq-foot">
        <button className="link-btn" onClick={renumber}>Renumber</button>
        {q.hasScores ? (
          <small className="muted">Scored: can't be deleted</small>
        ) : (
          <button className="link-btn danger" onClick={() =>
            confirm(q.members.length ? `Delete squad ${q.number}? Its ${q.members.length} shooter${q.members.length === 1 ? '' : 's'} won't be in a squad until you place them again.` : `Delete squad ${q.number}?`) &&
            void run(() => api.deleteSquad(q.id), `Squad ${q.number} deleted.`)}>
            Delete squad
          </button>
        )}
      </div>
    </div>
  );
}
