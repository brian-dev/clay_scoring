import { displayName } from '@slayin/core';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { needsReprint, overSize } from './roster.ts';
import { BrandTitle } from '../components/Brand.tsx';
import { useBranding } from '../lib/branding.ts';
import { getAdminApi } from '../lib/env.ts';
import { eventKey, squadQrUrl, stationQrUrl, volunteerQrUrl } from '../lib/qr.ts';
import type { AdminGame, AdminSquad, AdminStation, EventSetup } from './adminApi.ts';
import { errText } from './AdminApp.tsx';

function Qr({ url, label }: { url: string; label: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    void QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#16202a', light: '#ffffff' } }).then(setSvg);
  }, [url]);
  return <div className="qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} />;
}

const presentationName: Record<AdminStation['presentation'], string> = {
  report_pair: 'report pairs',
  true_pair: 'true pairs',
  following_pair: 'following pairs',
  single: 'singles',
};

function SquadCard({ squad, setup, origin }: { squad: AdminSquad; setup: EventSetup; origin: string }) {
  return (
    <section className="pcard">
      <header className="pband">
        <BrandTitle branding={setup.event.branding} />
        {squad.isPractice && <span className="practice">PRACTICE</span>}
      </header>
      <div className="pbody">
        <div className="phead">
          <div>
            <div className="lab clay">Squad</div>
            <div className="disp big">{squad.number}</div>
            {setup.event.teamMode === 'squads' && squad.teamName && !squad.isPractice && <div className="pteam">{squad.teamName}</div>}
          </div>
          {squad.startStationNumber !== null && (
            <div className="start">
              <div className="lab">Start at</div>
              <div className="disp">Station {squad.startStationNumber}</div>
            </div>
          )}
        </div>
        <ol className="pmembers">
          {squad.members.filter((m) => !m.withdrawn).map((m) => (
            <li key={m.shooterId}>
              <span>{displayName(m, setup.event.adultNameFormat)}</span>
              <small>{m.division ?? ''}</small>
            </li>
          ))}
        </ol>
        <div className="pqr">
          <Qr url={squadQrUrl(origin, squad.qrToken, eventKey(setup.event))} label={`QR code for squad ${squad.number}`} />
          <div>
            <b>Scan for your live scores</b>
            <p>Station scorers scan this card when your squad arrives.</p>
            <span className="mono code">{squad.qrToken}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

function StationSign({ station, setup, origin }: { station: AdminStation; setup: EventSetup; origin: string }) {
  const games = setup.games.filter((g) => setup.stations.some((s) => s.gameId === g.id));
  const game = games.length > 1 ? games.find((g) => g.id === station.gameId) : undefined;
  return (
    <section className="psign">
      <header className="pband">
        <BrandTitle branding={setup.event.branding} />
      </header>
      <div className="psign-body">
        <div className="lab clay">{game ? `${game.name} · Station` : 'Station'}</div>
        <div className="disp huge">{station.number}</div>
        <div className="sname">{station.name}</div>
        <div className="muted">{station.targetCount} targets · {station.presentationSummary || presentationName[station.presentation]}</div>
        <Qr url={stationQrUrl(origin, station.qrToken)} label={`QR code for station ${station.number}`} />
        <b className="cta">Volunteers: scan to score this station</b>
        <span className="mono code">Code: {station.qrToken} · Event {setup.event.joinCode}</span>
      </div>
    </section>
  );
}

/** One sign for a whole 5-Stand game: one scorer runs the line. */
function LineSign({ game, stations, setup, origin }: { game: AdminGame; stations: AdminStation[]; setup: EventSetup; origin: string }) {
  return (
    <section className="psign pvol">
      <header className="pband">
        <BrandTitle branding={setup.event.branding} />
      </header>
      <div className="psign-body">
        <div className="lab clay">One scorer runs the line</div>
        <div className="disp vtitle">{game.name}</div>
        <div className="sname">{stations.length} stands · {stations.reduce((n, s) => n + s.targetCount, 0)} targets</div>
        <Qr url={stationQrUrl(origin, stations[0]!.qrToken)} label={`QR code for ${game.name}`} />
        <b className="cta">Volunteers: scan to score</b>
        <ol className="vsteps">
          <li>Put up to {stations.length} shooters on the line, one per stand.</li>
          <li>Score each turn. The phone says who’s next and when everyone moves over a stand.</li>
          <li>Show the totals, then confirm the round.</li>
        </ol>
        <span className="mono code">Code: {stations[0]!.qrToken} · Event {setup.event.joinCode}</span>
      </div>
    </section>
  );
}

function VolunteerSheet({ code, setup, origin }: { code: string; setup: EventSetup; origin: string }) {
  return (
    <section className="psign pvol">
      <header className="pband">
        <BrandTitle branding={setup.event.branding} />
      </header>
      <div className="psign-body">
        <div className="lab clay">Volunteers</div>
        <div className="disp vtitle">Scan to sign in</div>
        <div className="sname">{setup.event.name}</div>
        <Qr url={volunteerQrUrl(origin, code)} label="QR code for volunteer sign-in" />
        <ol className="vsteps">
          <li><b>Scan</b> this code with your phone’s camera and open the link.</li>
          <li><b>iPhone:</b> tap Share, then Add to Home Screen. Open Birdline from there, tap <b>Scan the sign-in code</b> and scan this again.</li>
          <li><b>Type your name</b> and tap Join. Then scan the sign at your station.</li>
        </ol>
        <p className="muted vfoot">
          Can’t scan? Go to <b>{origin.replace(/^https?:\/\//, '')}/score</b> and type event code <b className="mono">{setup.event.joinCode}</b> and the scorer PIN.
        </p>
        <p className="muted vfoot">Organizers: keep this at the volunteer table. Anyone who scans it can enter scores.</p>
      </div>
    </section>
  );
}

/** Printable squad cards (4 per page), station signs or the volunteer sign-in sheet (1 per page). Use the browser's Print → Save as PDF. */
export function PrintPage() {
  const { eventId = '', kind = 'squads' } = useParams();
  const [params] = useSearchParams();
  const changedOnly = params.get('changed') === '1';
  const [setup, setSetup] = useState<EventSetup | null>(null);
  useBranding(setup?.event.branding);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const origin = window.location.origin;

  useEffect(() => {
    getAdminApi().loadSetup(eventId).then(setSetup, (e) => setError(errText(e)));
  }, [eventId]);

  useEffect(() => {
    if (kind === 'volunteers') getAdminApi().volunteerCode(eventId).then(setCode, (e) => setError(errText(e)));
  }, [eventId, kind]);

  const lineGames = (setup?.games ?? []).filter((g) => g.oneScorer && setup!.stations.some((s) => s.gameId === g.id));
  const signs = (setup?.stations ?? []).filter((s) => !lineGames.some((g) => g.id === s.gameId));
  const changed = setup && changedOnly ? new Set(needsReprint(setup).map((q) => q.id)) : null;
  const squads = setup
    ? [...setup.squads].filter((q) => !changed || changed.has(q.id)).sort((a, b) => Number(a.isPractice) - Number(b.isPractice) || a.number - b.number)
    : [];

  // Printing squad cards (all, or the changed ones) brings every card up to date.
  useEffect(() => {
    if (kind !== 'squads' || !setup) return;
    const done = () => void getAdminApi().markCardsPrinted(setup.event.id).catch(() => {});
    window.addEventListener('afterprint', done);
    return () => window.removeEventListener('afterprint', done);
  }, [kind, setup]);

  return (
    <div className={`print print-${kind}`}>
      <div className="print-controls">
        <Link className="btn btn-line btn-sm" to={`/admin/${eventId}/squads`}>← Back</Link>
        <button className="btn btn-clay btn-sm" onClick={() => window.print()}>Print / Save as PDF</button>
        <span className="muted small">
          {kind === 'squads' ? `${squads.length} ${changedOnly ? 'changed ' : ''}squad cards, 4 per page` : kind === 'volunteers' ? 'Volunteer sign-in sheet, 1 page. You can also show it on this screen.' : `${signs.length + lineGames.length} station signs, 1 per page`}
        </span>
      </div>
      {error && <div className="error">{error}</div>}
      {setup && kind === 'squads' && overSize(setup).length > 0 && (
        <div className="note print-warn">
          {overSize(setup).map((q) => `Squad ${q.number}`).join(', ')} {overSize(setup).length === 1 ? 'is' : 'are'} over the squad size of {setup.event.squadSize}. You can print anyway, or fix it on the Squads tab first.
        </div>
      )}
      {setup && kind === 'squads' && <div className="pgrid">{squads.map((q) => <SquadCard key={q.id} squad={q} setup={setup} origin={origin} />)}</div>}
      {setup && kind === 'volunteers' && code && <VolunteerSheet code={code} setup={setup} origin={origin} />}
      {setup && kind === 'stations' && signs.map((s) => <StationSign key={s.id} station={s} setup={setup} origin={origin} />)}
      {setup && kind === 'stations' && lineGames.map((g) => (
        <LineSign key={g.id} game={g} setup={setup} origin={origin} stations={setup.stations.filter((s) => s.gameId === g.id).sort((a, b) => a.number - b.number)} />
      ))}
    </div>
  );
}
