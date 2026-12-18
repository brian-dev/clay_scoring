import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { SignIn, errText } from '../admin/AdminApp.tsx';
import { Band } from '../components/Brand.tsx';
import { getAdminApi, getPracticeApi, isDemo } from '../lib/env.ts';
import { AccessPanel } from './AccessPanel.tsx';
import { PracticePage } from './PracticePage.tsx';
import { PracticesPanel } from './PracticesPanel.tsx';
import type { ClubAccess } from './practiceApi.ts';
import { AdultPage } from '../account/parts.tsx';
import { RosterPanel } from './RosterPanel.tsx';
import { RoundScoring } from './RoundScoring.tsx';
import { useBranding } from '../lib/branding.ts';
import { BIRDLINE_BRANDING, type Branding } from '@slayin/core';

/**
 * Coaches' practice tracker: start a practice, add rounds of any game type, score them
 * from a phone, and keep the team roster. Feeds the members area of the team site.
 *
 * /coach                          practices
 * /coach/roster                   team roster and parent emails
 * /coach/access                   who has coach and board access (board only)
 * /coach/p/:practiceId            one practice: groups, rounds, notes
 * /coach/p/:practiceId/score/:roundId/:squadId   score a group's round
 */
export function CoachApp() {
  const admin = getAdminApi();
  const api = getPracticeApi();
  // The club's own look (e.g. Poth Shooting Sports), even on the sign-in screen.
  const [clubLook, setClubLook] = useState<Branding | undefined>(undefined);
  useEffect(() => {
    api.clubBranding().then(setClubLook, () => setClubLook(BIRDLINE_BRANDING));
  }, [api]);
  useBranding(clubLook);
  const { practiceId, roundId, squadId, tab = 'practices' } = useParams();
  const [user, setUser] = useState<{ email: string } | null | undefined>(undefined);
  const [access, setAccess] = useState<ClubAccess | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    admin.currentUser().then(setUser, () => setUser(null));
  }, [admin]);
  useEffect(refresh, [refresh]);
  const loadAccess = useCallback(() => {
    if (!user) return;
    api.access().then(setAccess, (e) => setError(errText(e)));
  }, [api, user]);
  useEffect(loadAccess, [loadAccess]);

  if (user && access?.adult === false) return <AdultPage label="Team practices" onConfirmed={loadAccess} />;
  const allowed = !!access && access.roles.length > 0;
  const board = !!access?.roles.includes('board');

  return (
    <div className="admin">
      <Band
        label="Team practices"
        right={user ? <button className="sync wait" style={{ border: 'none' }} onClick={() => void admin.signOut().then(() => { setAccess(null); refresh(); })}>Sign out</button> : undefined}
      />
      <main className="page wide stack">
        {isDemo && <div className="note">Demo mode: practices are saved in this browser only.</div>}
        {error && <div className="error" role="alert">{error}</div>}
        {user === undefined && <p className="muted">Loading…</p>}
        {user === null && (
          <SignIn onDone={refresh} eyebrow="Coaches" intro="Use the email the board added to the coach list." />
        )}
        {user && access && !allowed && (
          <div className="card stack">
            <span className="eyebrow">Not on the coach list</span>
            <p style={{ margin: 0 }}>
              {access.email ? <>You're signed in as <b>{access.email}</b>, </> : <>Your email isn't verified yet, </>}
              which isn't on the coach or board list. Ask a board member to add you, then sign in again.
            </p>
            <p className="muted" style={{ margin: 0 }}>Parents: your shooter's practice history is in the Members area of the team website.</p>
          </div>
        )}
        {user && allowed && !practiceId && (
          <>
            <nav className="tabs admin-tabs">
              <Link to="/coach" className={tab === 'practices' ? 'on' : ''}>Practices</Link>
              <Link to="/coach/roster" className={tab === 'roster' ? 'on' : ''}>Roster &amp; parents</Link>
              {board && <Link to="/coach/access" className={tab === 'access' ? 'on' : ''}>Coach access</Link>}
            </nav>
            {tab === 'practices' && <PracticesPanel />}
            {tab === 'roster' && <RosterPanel />}
            {tab === 'access' && board && <AccessPanel />}
          </>
        )}
        {user && allowed && practiceId && !roundId && <PracticePage practiceId={practiceId} />}
        {user && allowed && practiceId && roundId && squadId && <RoundScoring practiceId={practiceId} roundId={roundId} squadId={squadId} />}
      </main>
    </div>
  );
}
