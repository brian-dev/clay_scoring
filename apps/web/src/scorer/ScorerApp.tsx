import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Band } from '../components/Brand.tsx';
import { InstallBanner } from '../components/InstallBanner.tsx';
import { QrScan } from '../components/QrScan.tsx';
import { SyncBadge } from '../components/SyncBadge.tsx';
import { NoSignalError, UserFacingError, type SquadInfo, type StaffSession } from '../lib/api.ts';
import { APP_VERSION, getApi, isDemo } from '../lib/env.ts';
import { Outbox } from '../lib/outbox.ts';
import { liveOrSaved, loadPack, savePack, squadFrom, stationFrom, type EventPack } from '../lib/eventPack.ts';
import { adoptScoreRound, deviceId, loadDoneSquads, loadLineGame, loadSession, loadStation, saveLineGame, saveSession, saveStation } from '../lib/session.ts';
import { LineScorer } from '../line/LineScorer.tsx';
import { Syncer, type SyncStatus } from '../lib/sync.ts';
import type { StationInfo } from './stationScoring.ts';
import { JoinScreen } from './JoinScreen.tsx';
import { ScoringScreen } from './ScoringScreen.tsx';
import { RejectedList } from './RejectedList.tsx';
import { useNotify } from '../lib/toast.tsx';
import type { CodeKind } from '../lib/qr.ts';
import { useEventBranding } from '../lib/useEventBranding.ts';

// One outbox and syncer per page load.
const outbox = new Outbox(isDemo ? 'clay-scoring-demo' : 'clay-scoring');
const syncer = new Syncer(outbox, getApi().transport);

/** How often a phone with signal refreshes its copy of the event. */
const PACK_EVERY_MS = 2 * 60_000;

const message = (e: unknown) =>
  e instanceof UserFacingError ? e.message : 'Something went wrong. Check your signal and try again.';

export function ScorerApp() {
  const api = getApi();
  const [params, setParams] = useSearchParams();
  const [session, setSession] = useState<StaffSession | null>(loadSession);
  useEventBranding(session?.eventId ?? null);
  const [station, setStation] = useState<StationInfo | null>(loadStation);
  const [squad, setSquad] = useState<SquadInfo | null>(null);
  const [lineGame, setLineGame] = useState<string | null>(loadLineGame);
  // The event's stations, squads and shooters, kept on this phone for when there's no signal.
  const [pack, setPack] = useState<EventPack | null>(() => loadPack(loadSession()?.eventId));
  const [status, setStatus] = useState<SyncStatus>({ pending: 0, rejected: 0, syncing: false, lastSuccessAt: null, lastError: null });
  const notify = useNotify();
  const setError = useCallback((text: string | null) => notify(text ? { ok: false, text } : null), [notify]);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showProblems, setShowProblems] = useState(false);

  useEffect(() => {
    syncer.start();
    const off = syncer.onStatus(setStatus);
    void outbox.prune();
    return () => {
      off();
    };
  }, []);

  const eventId = session?.eventId ?? null;
  const refreshPack = useCallback(async () => {
    if (!eventId) return;
    try {
      const p = await api.eventPack(eventId);
      savePack(p);
      setPack(p);
    } catch {
      /* no signal: keep what's on the phone */
    }
  }, [api, eventId]);
  useEffect(() => {
    if (!eventId) return;
    setPack(loadPack(eventId));
    void refreshPack();
    const again = () => {
      if (document.visibilityState === 'visible') void refreshPack();
    };
    const timer = setInterval(again, PACK_EVERY_MS);
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [eventId, refreshPack]);

  const runLine = useCallback((id: string | null) => {
    saveLineGame(id);
    setLineGame(id);
    if (id) {
      saveStation(null);
      setStation(null);
      setSquad(null);
      setNotice(null);
      window.scrollTo(0, 0);
    }
  }, []);

  const stationName = (st: StationInfo) => `${st.gameName ? `${st.gameName}, ` : ''}station ${st.number}${st.name ? ` · ${st.name}` : ''}`;
  const openStation = useCallback(
    async (token: string) => {
      setBusy(true);
      setError(null);
      try {
        const { value: st } = await liveOrSaved(() => api.startStation(token, deviceId(), APP_VERSION), stationFrom(loadPack(eventId), token));
        setSquad(null);
        if (st.lineGameId) {
          runLine(st.lineGameId);
          return;
        }
        runLine(null);
        saveStation(st);
        setStation(st);
        setNotice(`Scoring ${stationName(st)}.`);
      } catch (e) {
        const still = loadStation();
        const why = e instanceof NoSignalError ? 'No signal, and this station isn’t saved on this phone yet. Get signal for a moment, then scan it again.' : message(e);
        setError(still ? `${why} You're still on ${stationName(still)}.` : why);
      } finally {
        setBusy(false);
      }
    },
    [api, eventId, runLine, setError],
  );

  // A station sign scanned with the phone camera opens /score?station=<token>.
  const stationParam = params.get('station');
  useEffect(() => {
    if (session && stationParam) {
      setParams({}, { replace: true });
      void openStation(stationParam);
    }
  }, [session, stationParam, openStation, setParams]);

  // The volunteer sign-in sheet, scanned with the phone camera or in the app: /score?join=<code>.
  const joinCode = params.get('join');
  const [joinEvent, setJoinEvent] = useState<{ id: string; name: string } | null>(null);
  const setJoinCode = useCallback(
    (code: string | null) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (code) next.set('join', code);
          else next.delete('join');
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  const signedInEvent = session?.eventId ?? null;
  useEffect(() => {
    setJoinEvent(null);
    if (!joinCode) return;
    let stale = false;
    api.eventForCode(joinCode).then(
      (ev) => {
        if (stale) return;
        if (!ev) {
          setError('This sign-in code no longer works. Ask the organizer for the current one.');
          setJoinCode(null);
        } else if (ev.id === signedInEvent) {
          notify({ ok: true, text: `You're signed in to ${ev.name}.` });
          setJoinCode(null);
        } else setJoinEvent(ev);
      },
      () => {
        // No signal: someone signing in can still type a name and try; someone signed in carries on.
        if (stale || !signedInEvent) return;
        setError('Could not check that sign-in code. Check your signal and scan it again.');
        setJoinCode(null);
      },
    );
    return () => {
      stale = true;
    };
  }, [api, joinCode, signedInEvent, setError, setJoinCode, notify]);
  const switching = !!(session && joinCode && joinEvent);

  const openSquad = useCallback(
    async (token: string) => {
      if (!station) return;
      // A station code typed here means "I've moved to that station".
      if (stationFrom(loadPack(eventId), token)) return openStation(token);
      setBusy(true);
      setError(null);
      try {
        const { value: sq } = await liveOrSaved(() => api.squadByToken(token), squadFrom(loadPack(eventId), token));
        if (session) adoptScoreRound(session.eventId, sq.scoreRound);
        if (!sq.isPractice && loadDoneSquads(station.id).includes(sq.id)) {
          setError(`Squad ${sq.number} is already done at ${stationName(station)}. At a different station? Scan that station's sign first. To change a score here, ask a referee.`);
          return;
        }
        setNotice(null);
        setSquad(sq);
      } catch (e) {
        setError(e instanceof NoSignalError ? 'No signal, and this squad isn’t saved on this phone yet. Get signal for a moment, then scan the card again.' : message(e));
      } finally {
        setBusy(false);
      }
    },
    [api, station, session, eventId, openStation, setError],
  );

  // Changes each time the phone's waiting scores have all gone out.
  const [sentAt, setSentAt] = useState(0);
  const allSent = status.pending === 0;
  useEffect(() => {
    if (allSent) setSentAt(Date.now());
  }, [allSent]);

  const badge = useMemo(
    () => (
      <button style={{ background: 'none', border: 'none', padding: 0 }} onClick={() => setShowProblems((v) => !v)}>
        <SyncBadge status={status} />
      </button>
    ),
    [status],
  );

  // Whatever gets scanned, go where it leads: another station's sign switches stations, and the
  // volunteer sheet signs in to its event.
  const scanOther = useCallback(
    (kind: CodeKind, code: string) => {
      if (kind === 'join') setJoinCode(code);
      else if (kind === 'station') void openStation(code);
      else return false;
      return true;
    },
    [setJoinCode, openStation],
  );
  const line = pack?.lineGames.find((g) => g.id === lineGame) ?? null;
  // The organizer took the game away, or turned one-scorer off.
  useEffect(() => {
    if (lineGame && pack && !line) runLine(null);
  }, [lineGame, pack, line, runLine]);
  const signOut = () => {
    runLine(null);
    saveStation(null);
    saveSession(null);
    savePack(null);
    setPack(null);
    setStation(null);
    setSession(null);
  };
  const pickable = pack?.stations.filter((s) => !s.info.lineGameId) ?? [];
  const gameNames = [...new Set(pickable.map((s) => s.info.gameName ?? ''))];
  const done = station ? loadDoneSquads(station.id) : [];
  const ready = pack && (
    <p className="ready-line">Ready for no signal: {pack.squads.length} squads and {pack.stations.length} stations are saved on this phone.</p>
  );

  const label = line ? `${line.name}${session ? ` · ${session.displayName}` : ''}` : station ? `${station.gameName ? `${station.gameName} · ` : ''}Station ${station.number}${session ? ` · ${session.displayName}` : ''}` : session ? session.eventName : 'Volunteer scoring';

  return (
    <>
      <Band label={label} right={session ? badge : isDemo ? <span className="sync wait">Demo mode</span> : undefined} />
      <main className="page stack">
        {showProblems && <RejectedList outbox={outbox} onClose={() => setShowProblems(false)} />}
        {notice && !squad && <div className="ok">{notice}</div>}

        {(!session || switching) && (
          <>
            {!session && <InstallBanner />}
            <JoinScreen
              demo={isDemo}
              scanned={joinCode ? { eventName: joinEvent?.name ?? null } : null}
              signedInTo={session?.eventName ?? null}
              onScan={setJoinCode}
              onCancelScan={() => setJoinCode(null)}
              onJoinScanned={async (name) => {
                setError(null);
                try {
                  const s = await api.joinByCode(joinCode!, name);
                  runLine(null);
                  saveStation(null);
                  setStation(null);
                  setSquad(null);
                  setNotice(null);
                  saveSession(s);
                  setSession(s);
                  setJoinCode(null);
                } catch (e) {
                  setError(message(e));
                }
              }}
              onJoin={async (code, pin, name) => {
                setError(null);
                try {
                  const s = await api.join(code, pin, name);
                  saveSession(s);
                  setSession(s);
                } catch (e) {
                  setError(message(e));
                }
              }}
            />
          </>
        )}

        {session && !switching && session.role !== 'scorer' && (
          <Link className="btn btn-ink btn-block" to="/referee">Open the referee dispute queue</Link>
        )}

        {session && !switching && line && pack && (
          <LineScorer
            key={line.id}
            game={line}
            pack={pack}
            outbox={outbox}
            onQueued={() => syncer.kick()}
            rounds={api.lineRounds}
            canFix={session.role !== 'scorer'}
            sentAt={sentAt}
            onLeave={() => runLine(null)}
          />
        )}

        {session && !switching && !line && !station && (pack?.lineGames.length ?? 0) > 0 && (
          <div className="card stack">
            <span className="eyebrow">One scorer for the whole line</span>
            {pack!.lineGames.map((g) => (
              <button key={g.id} className="btn btn-ink btn-block" onClick={() => runLine(g.id)}>Run {g.name}</button>
            ))}
          </div>
        )}

        {session && !switching && !line && !station && (
          <div className="card stack">
            <span className="eyebrow">Step 1</span>
            <h2>Scan your station sign</h2>
            <QrScan kind="station" prompt="Point the camera at the QR code on the station sign." onCode={openStation} onOther={scanOther} busy={busy} />
            {pickable.length > 0 && (
              <details className="pick-list">
                <summary>Or pick your station from the list</summary>
                {gameNames.map((g) => (
                  <div key={g} className="stack" style={{ gap: 4 }}>
                    {g && <span className="lab muted small">{g}</span>}
                    <div className="chips">
                      {pickable.filter((s) => (s.info.gameName ?? '') === g).map((s) => (
                        <button key={s.token} type="button" className="chip squad-chip" disabled={busy} onClick={() => void openStation(s.token)}>
                          {s.info.number}{s.info.name ? ` · ${s.info.name}` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </details>
            )}
            {ready}
            <button className="btn btn-line btn-sm" onClick={signOut}>Sign out</button>
          </div>
        )}

        {session && !switching && !line && !station && (
          <Link className="btn btn-line btn-block" to="/score/side">Running a side game? Open side games</Link>
        )}

        {session && !switching && !line && station && !squad && (
          <div className="card stack">
            <span className="eyebrow">{station.gameName ? `${station.gameName} · ` : ''}Station {station.number} · {station.targetCount} targets</span>
            <h2>Scan the squad card</h2>
            <QrScan kind="squad" prompt="Scan the QR code on the squad's card when they arrive." onCode={openSquad} onOther={scanOther} busy={busy} />
            {(pack?.squads.length ?? 0) > 0 && (
              <details className="pick-list">
                <summary>Or pick the squad from the list</summary>
                <div className="chips">
                  {pack!.squads.map((q) => (
                    <button key={q.token} type="button" className="chip squad-chip" disabled={busy} onClick={() => void openSquad(q.token)}>
                      {q.info.isPractice ? 'Practice' : `Squad ${q.info.number}`}{done.includes(q.info.id) ? ' ✓' : ''}
                    </button>
                  ))}
                </div>
              </details>
            )}
            {ready}
            <button
              className="btn btn-line btn-sm"
              onClick={() => {
                saveStation(null);
                setStation(null);
                setNotice(null);
              }}
            >
              Change station
            </button>
            <button
              className="btn btn-line btn-sm"
              onClick={signOut}
            >
              Sign out
            </button>
          </div>
        )}

        {session && !switching && !line && station && squad && (
          <ScoringScreen
            station={station}
            squad={squad}
            outbox={outbox}
            onQueued={() => syncer.kick()}
            onExit={(msg) => {
              setSquad(null);
              notify({ ok: true, text: msg });
            }}
          />
        )}
      </main>
    </>
  );
}
