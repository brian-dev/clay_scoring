import { Link } from 'react-router-dom';
import { Band } from '../components/Brand.tsx';
import { getScorerSideApi } from '../lib/env.ts';
import { loadSession } from '../lib/session.ts';
import { useEventBranding } from '../lib/useEventBranding.ts';
import { SideGamesPanel } from '../side/SideGamesPanel.tsx';

/** Volunteers running a side game (flurry, long bird, knockout...) after joining with the event code and PIN. */
export function ScorerSidePage() {
  const session = loadSession();
  useEventBranding(session?.eventId ?? null);
  return (
    <>
      <Band label={session ? `${session.eventName} · Side games` : 'Side games'} />
      <main className="page stack">
        {!session ? (
          <div className="card stack">
            <p style={{ margin: 0 }}>Join the event with its code and PIN first.</p>
            <Link className="btn btn-clay" to="/score">Join the event</Link>
          </div>
        ) : (
          <>
            <SideGamesPanel api={getScorerSideApi()} eventId={session.eventId} />
            <Link className="btn btn-line btn-sm" to="/score">Back to station scoring</Link>
          </>
        )}
      </main>
    </>
  );
}
