import { useState, type FormEvent } from 'react';
import { useNotify } from '../lib/toast.tsx';
import { Link } from 'react-router-dom';
import { getAdminApi } from '../lib/env.ts';
import type { EventSetup, EventSettings } from './adminApi.ts';
import { errText } from './AdminApp.tsx';
import { boardUrl, eventKey, tvUrl } from '../lib/qr.ts';
import { TEAM_MODES, type TeamMode } from './teamNames.ts';
import { LifecycleCard, type LifecycleActions } from '../components/Lifecycle.tsx';

/** A suggested public address from the event name and year, e.g. "Slayin' Clays" + 2027 → slayin-clays-2027. */
export function suggestSlug(name: string, date: string | null): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
  const year = date?.slice(0, 4) ?? '';
  return [base, base.endsWith(year) ? '' : year].filter(Boolean).join('-') || 'my-shoot';
}

export function EventPanel({ setup, onChange, actions }: { setup: EventSetup; onChange: () => Promise<void>; actions: LifecycleActions }) {
  const api = getAdminApi();
  const [ev, setEv] = useState<EventSettings>(setup.event);
  const [pins, setPins] = useState({ scorer: '', referee: '' });
  const setMsg = useNotify();
  const [clearCode, setClearCode] = useState('');
  const [clearing, setClearing] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.updateEvent(ev.id, {
        name: ev.name, eventDate: ev.eventDate, venue: ev.venue, status: ev.status, tieBreak: ev.tieBreak, publicSlug: ev.publicSlug,
        lewisGroups: ev.lewisGroups, teamBestN: ev.teamBestN, adultNameFormat: ev.adultNameFormat, turnOrder: ev.turnOrder,
      });
      await onChange();
      setMsg({ ok: true, text: 'Event saved.' });
    } catch (err) {
      setMsg({ ok: false, text: errText(err) });
    }
  };

  const savePins = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.setPins(ev.id, pins.scorer, pins.referee);
      setPins({ scorer: '', referee: '' });
      setMsg({ ok: true, text: 'PINs changed. Tell your volunteers the new PINs.' });
    } catch (err) {
      setMsg({ ok: false, text: errText(err) });
    }
  };

  const clearScores = async (e: FormEvent) => {
    e.preventDefault();
    if (!confirm(`Clear every score, station confirmation and dispute for ${setup.event.name}? This can't be undone.`)) return;
    setClearing(true);
    try {
      const r = await api.clearScores(ev.id, clearCode);
      setClearCode('');
      await onChange();
      const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
      setMsg({
        ok: true,
        text: `Scores cleared: ${n(r.scores, 'score record', 'score records')}, ${n(r.confirmations, 'station confirmation', 'station confirmations')} and ${n(r.disputes, 'dispute', 'disputes')} removed. Leaderboards empty out within a minute. Stations, squads and registrations are unchanged.`,
      });
    } catch (err) {
      setMsg({ ok: false, text: errText(err) });
    } finally {
      setClearing(false);
    }
  };

  const ready = [
    [setup.stations.length > 0, `${setup.stations.length} stations`, 'stations'],
    [setup.divisions.length > 0, `${setup.divisions.length} divisions`, 'divisions'],
    [setup.shooterCount > 0, `${setup.shooterCount} shooters registered`, 'registration'],
    [setup.squads.some((q) => !q.isPractice), `${setup.squads.filter((q) => !q.isPractice).length} squads`, 'squads'],
    [setup.squads.some((q) => q.isPractice), 'Practice squad for phone checks', 'squads'],
  ] as const;

  return (
    <div className="stack">
      <div className="card stack">
        <span className="eyebrow">Ready for the shoot?</span>
        <ul className="checklist">
          {ready.map(([ok, text, tab]) => (
            <li key={text} className={ok ? 'done' : ''}>
              <span>{ok ? '✓' : '○'}</span> <Link to={`../${tab}`} relative="path">{text}</Link>
            </li>
          ))}
        </ul>
        <p className="muted small" style={{ margin: 0 }}>
          Leaderboard: <a href={boardUrl(location.origin, eventKey(setup.event))} target="_blank" rel="noopener" className="mono">{boardUrl(location.origin, eventKey(setup.event))}</a>
          <br />
          Clubhouse TV: <a href={tvUrl(location.origin, eventKey(setup.event))} target="_blank" rel="noopener" className="mono">{tvUrl(location.origin, eventKey(setup.event))}</a>
        </p>
        <p className="muted small">
          Volunteers scan the <Link to={`/admin/${ev.id}/print/volunteers`}>sign-in sheet</Link>, or go to <b>/score</b> and type event code <b className="mono">{setup.event.joinCode}</b> and the scorer PIN. Referees type the referee PIN, then open <b>/referee</b>.
        </p>
      </div>

      <form className="card stack" onSubmit={save}>
        <span className="eyebrow">Event details</span>
        <label className="field"><span>Name</span><input className="text" value={ev.name} onChange={(e) => setEv({ ...ev, name: e.target.value })} required /></label>
        <div className="two">
          <label className="field"><span>Date</span><input className="text" type="date" value={ev.eventDate ?? ''} onChange={(e) => setEv({ ...ev, eventDate: e.target.value || null })} /></label>
          <label className="field">
            <span>Status</span>
            <select className="text" value={ev.status} onChange={(e) => setEv({ ...ev, status: e.target.value as EventSettings['status'] })}>
              <option value="setup">Setting up</option>
              <option value="live">Live (scoring open)</option>
              <option value="locked">Locked (results final)</option>
            </select>
          </label>
        </div>
        <label className="field"><span>Venue</span><input className="text" value={ev.venue ?? ''} onChange={(e) => setEv({ ...ev, venue: e.target.value })} /></label>
        <label className="field">
          <span>Public address for the leaderboards</span>
          <input className="text mono" value={ev.publicSlug ?? ''} placeholder={suggestSlug(ev.name, ev.eventDate)} maxLength={40}
            onChange={(e) => setEv({ ...ev, publicSlug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-') || null })}
            aria-describedby="slug-help" />
        </label>
        <p className="muted small" id="slug-help" style={{ margin: 0 }}>
          Short name in the leaderboard links, like <b className="mono">slayin-2027</b>. Set it before printing squad cards: their QR codes use it.
        </p>

        <span className="eyebrow" style={{ marginTop: 8 }}>Scoring rules</span>
        <fieldset className="choice" aria-label="Turn order at each station">
          <legend>Turn order at each station</legend>
          <label>
            <input type="radio" name="turnOrder" checked={ev.turnOrder === 'one-at-a-time'} onChange={() => setEv({ ...ev, turnOrder: 'one-at-a-time' })} />
            <span><b>One shooter at a time</b><small>Each shooter shoots the whole station, then the next shooter steps up.</small></span>
          </label>
          <label>
            <input type="radio" name="turnOrder" checked={ev.turnOrder === 'alternating-pairs'} onChange={() => setEv({ ...ev, turnOrder: 'alternating-pairs' })} />
            <span>
              <b>Two shooters alternate</b>
              <small>Shooters 1 &amp; 2, 3 &amp; 4… in each squad's shooting order take turns on each pair or single. With an odd number, the last shooter shoots alone.</small>
            </span>
          </label>
          <p className="muted small">Scorer phones pick this up with the next squad card they scan, without rescanning the station. A squad already being scored finishes in the order it started.</p>
        </fieldset>
        <div className="two">
          <label className="field">
            <span>Tie-break</span>
            <select className="text" value={ev.tieBreak} onChange={(e) => setEv({ ...ev, tieBreak: e.target.value as EventSettings['tieBreak'] })}>
              <option value="countback">Countback (last station backward)</option>
              <option value="shoot-off">Shoot-off (ties stay tied)</option>
            </select>
          </label>
          <label className="field">
            <span>Lewis Class groups</span>
            <input className="text" type="number" min={0} max={20} value={ev.lewisGroups ?? 0}
              onChange={(e) => setEv({ ...ev, lewisGroups: Number(e.target.value) > 0 ? Number(e.target.value) : null })} />
          </label>
        </div>
        <div className="two">
          <label className="field">
            <span>Team score counts</span>
            <select className="text" value={ev.teamBestN ?? 0} onChange={(e) => setEv({ ...ev, teamBestN: Number(e.target.value) || null })}>
              <option value={0}>All team members</option>
              {[3, 4, 5].map((n) => <option key={n} value={n}>Best {n} scores</option>)}
            </select>
          </label>
          <label className="field">
            <span>Names on boards</span>
            <select className="text" value={ev.adultNameFormat} onChange={(e) => setEv({ ...ev, adultNameFormat: e.target.value as EventSettings['adultNameFormat'] })}>
              <option value="full">Ray Delgado</option>
              <option value="initial-last">R. Delgado</option>
            </select>
          </label>
        </div>
        <p className="muted small">Applies to every shooter, adults and under-18s alike. Contact details never appear.</p>
        <button className="btn btn-clay">Save event</button>
      </form>

      <form className="card stack" onSubmit={savePins}>
        <span className="eyebrow">Volunteer PINs</span>
        <p className="muted small">PINs are stored scrambled and can't be shown again. Set new ones here if needed. This doesn't change the sign-in sheet's QR code: replace that on the Squads &amp; printing tab.</p>
        <div className="two">
          <label className="field"><span>New scorer PIN</span><input className="text" value={pins.scorer} onChange={(e) => setPins({ ...pins, scorer: e.target.value })} inputMode="numeric" pattern="[0-9]{4,8}" required /></label>
          <label className="field"><span>New referee PIN</span><input className="text" value={pins.referee} onChange={(e) => setPins({ ...pins, referee: e.target.value })} inputMode="numeric" pattern="[0-9]{4,8}" required /></label>
        </div>
        <button className="btn btn-ink">Change PINs</button>
      </form>

      <form className="card stack danger-zone" onSubmit={clearScores} aria-label="Clear scores">
        <span className="eyebrow">Clear scores</span>
        <p className="small" style={{ margin: 0 }}>
          Use after a practice run or a test. Removes <b>every score, station confirmation and dispute</b> for this event and empties the
          leaderboards. Stations, divisions, shooters, teams and squads stay as they are.
        </p>
        <p className="muted small" style={{ margin: 0 }}>
          Volunteers don't need to rejoin. Their phones start fresh with the next squad card they scan, and any old taps still waiting on a
          phone are turned away.
        </p>
        {setup.event.status === 'locked' ? (
          <p className="muted small" style={{ margin: 0 }}>Results are locked. Set the status to <b>Setting up</b> or <b>Live</b> first.</p>
        ) : (
          <>
            <label className="field">
              <span>Type the event code <b className="mono">{setup.event.joinCode}</b> to confirm</span>
              <input className="text mono" value={clearCode} onChange={(e) => setClearCode(e.target.value)} autoComplete="off" autoCapitalize="characters" />
            </label>
            <button className="btn btn-danger" disabled={clearing || clearCode.trim().toUpperCase() !== setup.event.joinCode}>
              {clearing ? 'Clearing…' : 'Clear all scores'}
            </button>
          </>
        )}
      </form>
      <TeamModeCard setup={setup} onChange={onChange} />
      <WebsiteResultsCard setup={setup} onChange={onChange} />
      <LifecycleCard kind="event" item={setup.event} actions={actions} />
    </div>
  );
}

/** Whether this event's winners go in the club's results feed, which its own website shows. */
function WebsiteResultsCard({ setup, onChange }: { setup: EventSetup; onChange: () => Promise<void> }) {
  const notify = useNotify();
  const [busy, setBusy] = useState(false);
  const { id, publishResults: on, status, archivedAt, eventDate } = setup.event;
  const locked = status === 'locked';
  const change = async (next: boolean) => {
    setBusy(true);
    try {
      await getAdminApi().updateEvent(id, { publishResults: next });
      await onChange();
      notify({
        ok: true,
        text: !next ? 'Winners are off your website. It can take a minute to catch up.'
          : locked ? 'Winners will show on your website within a minute or two.'
          : 'Winners will show on your website once the status is Locked (results final).',
      });
    } catch (e) {
      notify({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack" role="region" aria-label="Results on your website">
      <span className="eyebrow">Results on your website</span>
      <label className="check">
        <input type="checkbox" checked={on} disabled={busy} onChange={(e) => void change(e.target.checked)} />
        <span><b>Show winners on our website</b></span>
      </label>
      <p className="muted small" style={{ margin: 0 }}>
        Shows High Overall, each division’s winner and the top team by name, under-18s included, with a link to the full leaderboard.
        Leave it off for tests and practice runs.
      </p>
      {on && (
        <p className="small" style={{ margin: 0 }}>
          {locked ? <>This event’s results are final, so its winners are in your club’s results feed.</>
            : <>Nothing shows yet. Winners appear when you set the status to <b>Locked (results final)</b>.</>}
          {!eventDate && <> Add the event’s date so it lands in the right order.</>}
        </p>
      )}
      {archivedAt && <p className="muted small" style={{ margin: 0 }}>Restore this event from the archive to change this.</p>}
    </div>
  );
}

/** How teams work for this event: each squad is a team, separate, or none. Fixed once scoring starts. */
function TeamModeCard({ setup, onChange }: { setup: EventSetup; onChange: () => Promise<void> }) {
  const notify = useNotify();
  const scored = setup.squads.some((q) => q.hasScores);
  const current = TEAM_MODES.find((m) => m.id === setup.event.teamMode) ?? TEAM_MODES[0]!;
  const change = async (mode: TeamMode) => {
    const next = TEAM_MODES.find((m) => m.id === mode)!;
    if (mode === 'squads' && setup.shooterCount > 0 &&
        !confirm('Each squad becomes a team. Squads are named after the team most of their shooters are on, or get a generated name. Continue?')) return;
    notify(null);
    try {
      await getAdminApi().setTeamMode(setup.event.id, mode);
      await onChange();
      notify({ ok: true, text: `Teams: ${next.label.toLowerCase()}.` });
    } catch (e) {
      notify({ ok: false, text: errText(e) });
    }
  };
  return (
    <div className="card stack">
      <span className="eyebrow">Teams</span>
      <label className="field">
        <span>How teams work</span>
        <select className="text" value={setup.event.teamMode} disabled={scored} onChange={(e) => void change(e.target.value as TeamMode)}>
          {TEAM_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </label>
      <p className="muted small" style={{ margin: 0 }}>
        {current.help}
        {scored && ' Scoring has started, so this can\u2019t change any more.'}
      </p>
    </div>
  );
}
