import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Band } from '../components/Brand.tsx';
import { InstallBanner } from '../components/InstallBanner.tsx';
import { QrScan } from '../components/QrScan.tsx';
import { SyncBadge } from '../components/SyncBadge.tsx';
import { UserFacingError, type SquadInfo, type StaffSession } from '../lib/api.ts';
import { APP_VERSION, getApi, isDemo } from '../lib/env.ts';
import { Outbox } from '../lib/outbox.ts';
import { adoptScoreRound, deviceId, loadDoneSquads, loadSession, loadStation, saveSession, saveStation } from '../lib/session.ts';
import { Syncer, type SyncStatus } from '../lib/sync.ts';
import type { StationInfo } from './stationScoring.ts';
import { JoinScreen } from './JoinScreen.tsx';
import { ScoringScreen } from './ScoringScreen.tsx';
import { RejectedList } from './RejectedList.tsx';
import { useNotify } from '../lib/toast.tsx';
import { useEventBranding } from '../lib/useEventBranding.ts';

// One outbox and syncer per page load.
const outbox = new Outbox(isDemo ? 'clay-scoring-demo' : 'clay-scoring');
const syncer = new Syncer(outbox, getApi().transport);

const message = (e: unknown) =>
  e instanceof UserFacingError ? e.message : 'Something went wrong. Check your signal and try again.';

export function ScorerApp() {
  const api = getApi();
  const [params, setParams] = useSearchParams();
  const [session, setSession] = useState<StaffSession | null>(loadSession);
  useEventBranding(session?.eventId ?? null);
  const [station, setStation] = useState<StationInfo | null>(loadStation);
  const [squad, setSquad] = useState<SquadInfo | null>(null);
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

  const openStation = useCallback(
    async (token: string) => {
      setBusy(true);
      setError(null);
      try {
        const st = await api.startStation(token, deviceId(), APP_VERSION);
        saveStation(st);
        setStation(st);
        setNotice(`Scoring ${st.gameName ? `${st.gameName}, ` : ''}station ${st.number}${st.name ? ` · ${st.name}` : ''}.`);
      } catch (e) {
        setError(message(e));
      } finally {
        setBusy(false);
      }
    },
    [api, setError],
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
      setBusy(true);
      setError(null);
      try {
        const sq = await api.squadByToken(token);
        if (session) adoptScoreRound(session.eventId, sq.scoreRound);
        if (!sq.isPractice && loadDoneSquads(station.id).includes(sq.id)) {
          setError(`Squad ${sq.number} was already confirmed at this station on this phone. Any change now needs a referee.`);
        }
        setSquad(sq);
      } catch (e) {
        setError(message(e));
      } finally {
        setBusy(false);
      }
    },
    [api, station, session, setError],
  );

  const badge = useMemo(
    () => (
      <button style={{ background: 'none', border: 'none', padding: 0 }} onClick={() => setShowProblems((v) => !v)}>
        <SyncBadge status={status} />
      </button>
    ),
    [status],
  );

  const label = station ? `${station.gameName ? `${station.gameName} · ` : ''}Station ${station.number}${session ? ` · ${session.displayName}` : ''}` : session ? session.eventName : 'Volunteer scoring';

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

        {session && !switching && !station && (
          <div className="card stack">
            <span className="eyebrow">Step 1</span>
            <h2>Scan your station sign</h2>
            <QrScan kind="station" prompt="Point the camera at the QR code on the station sign." onCode={openStation} onJoinCode={setJoinCode} busy={busy} />
          </div>
        )}

        {session && !switching && !station && (
          <Link className="btn btn-line btn-block" to="/score/side">Running a side game? Open side games</Link>
        )}

        {session && !switching && station && !squad && (
          <div className="card stack">
            <span className="eyebrow">Station {station.number} · {station.targetCount} targets</span>
            <h2>Scan the squad card</h2>
            <QrScan kind="squad" prompt="Scan the QR code on the squad's card when they arrive." onCode={openSquad} onJoinCode={setJoinCode} busy={busy} />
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
              onClick={() => {
                saveStation(null);
                saveSession(null);
                setStation(null);
                setSession(null);
              }}
            >
              Sign out
            </button>
          </div>
        )}

        {session && !switching && station && squad && (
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
