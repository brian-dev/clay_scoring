import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { roleLabel } from '../account/accountApi.ts';
import { AdultPage, PendingInvites, useAccount } from '../account/parts.tsx';
import { SignIn, errText } from '../admin/AdminApp.tsx';
import { LookForm } from '../admin/LookPanel.tsx';
import { Band } from '../components/Brand.tsx';
import { useBranding } from '../lib/branding.ts';
import { getAdminApi, getPracticeApi, isDemo } from '../lib/env.ts';
import { ClubContext, clubBase, samePageFor } from './clubScope.tsx';
import { PracticePage } from './PracticePage.tsx';
import { PracticesPanel } from './PracticesPanel.tsx';
import type { Club, ClubAccess, ClubLook } from './practiceApi.ts';
import { RosterPanel } from './RosterPanel.tsx';
import { RoundScoring } from './RoundScoring.tsx';

/**
 * Coaches' practice tracker: start a practice, add rounds of any game type, score them
 * from a phone, and keep the club's roster. Feeds the members area of the team site.
 *
 * Every page belongs to one club and lives under its address, in its own look:
 * /t/:team/coach                    practices
 * /t/:team/coach/roster             roster and parent emails
 * /t/:team/coach/look               the club's look (owners)
 * /t/:team/coach/p/:practiceId      one practice: groups, rounds, notes
 * /t/:team/coach/p/:practiceId/score/:roundId/:squadId   score a group's round
 *
 * /coach (and anything after it) has Birdline's look. After sign-in it moves on to your club,
 * or asks which one if you coach more than one.
 */
export function CoachApp() {
  const admin = getAdminApi();
  const api = getPracticeApi();
  const { team, practiceId, roundId, squadId, tab = 'practices' } = useParams();
  const { pathname } = useLocation();
  const [user, setUser] = useState<{ email: string } | null | undefined>(undefined);
  const [access, setAccess] = useState<ClubAccess | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    admin.currentUser().then(setUser, () => setUser(null));
  }, [admin]);
  useEffect(refresh, [refresh]);
  const loadAccess = useCallback(async () => {
    if (!user) return;
    try {
      setAccess(await api.access());
    } catch (e) {
      setError(errText(e));
    }
  }, [api, user]);
  useEffect(() => void loadAccess(), [loadAccess]);

  // The address names a club: its name and look show even before sign-in (null = no such club).
  const [look, setLook] = useState<ClubLook | null | undefined>(undefined);
  useEffect(() => {
    if (!team) return;
    let live = true;
    setLook(undefined);
    api.clubLook(team).then((l) => live && setLook(l), (e) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [api, team]);

  const clubs = access?.clubs ?? [];
  const club = team ? clubs.find((c) => c.slug === team.toLowerCase()) : undefined;
  const owner = club?.role === 'owner';
  const editingLook = !!club && owner && tab === 'look' && !practiceId;
  useBranding(
    editingLook ? undefined // the form previews its draft
      : club ? club.branding
      : team ? (look === undefined ? undefined : look?.branding ?? null)
      : user === undefined || (user && !access) || clubs.length === 1 ? undefined // about to move to the club
      : null,
  );
  const scope = useMemo(() => (club ? { club, base: clubBase(club.slug) } : null), [club]);

  if (user && access?.adult === false) return <AdultPage label="Team practices" onConfirmed={() => void loadAccess()} />;
  if (user && !team && clubs.length === 1) return <Navigate to={samePageFor(clubs[0]!.slug, pathname)} replace />;
  // Coach access used to be its own tab; people are now managed on the organization's page.
  if (club && tab === 'access') return <Navigate to={`/org/${club.id}`} replace />;

  const base = scope?.base ?? '';
  return (
    <div className="admin">
      <Band
        label="Team practices"
        right={user ? (
          <span className="band-links">
            {club && clubs.length > 1 && <Link className="sync wait" to="/coach">Switch club</Link>}
            <button className="sync wait" style={{ border: 'none' }} onClick={() => void admin.signOut().then(() => { setAccess(null); refresh(); })}>Sign out</button>
          </span>
        ) : undefined}
      />
      <main className="page wide stack">
        {isDemo && <div className="note">Demo mode: practices are saved in this browser only.</div>}
        {error && <div className="error" role="alert">{error}</div>}
        {(user === undefined || (user && !access && !error)) && <p className="muted">Loading…</p>}
        {team && look === null && !club && (
          <div className="card stack" role="region" aria-label="No such club">
            <h2 style={{ margin: 0 }}>There’s no club at this address</h2>
            <p style={{ margin: 0 }}>Check the link with whoever sent it, or <Link to="/coach">go to your own club’s practices</Link>.</p>
          </div>
        )}
        {user === null && (!team || look) && (
          <SignIn onDone={refresh} eyebrow={look ? `${look.name} coaches` : 'Coaches'} intro="Use the email address your club invited." />
        )}
        {user && access && clubs.length === 0 && <NotACoach access={access} />}
        {user && access && clubs.length > 0 && !club && (!team || look) && (
          <ClubPicker
            clubs={clubs}
            pathname={team ? '/coach' : pathname}
            title={team && look ? `You don’t coach ${look.name}` : 'Which club?'}
          />
        )}
        {user && club && scope && (
          <ClubContext.Provider value={scope}>
            {!practiceId && (
              <>
                <nav className="tabs admin-tabs">
                  <Link to={base} className={tab === 'practices' ? 'on' : ''}>Practices</Link>
                  <Link to={`${base}/roster`} className={tab === 'roster' ? 'on' : ''}>Roster &amp; parents</Link>
                  {owner && <Link to={`${base}/look`} className={tab === 'look' ? 'on' : ''}>Look</Link>}
                  {club.role !== 'coach' && <Link to={`/org/${club.id}`}>People</Link>}
                </nav>
                {tab === 'practices' && <PracticesPanel key={club.id} />}
                {tab === 'roster' && <RosterPanel key={club.id} />}
                {editingLook && (
                  <>
                    <p className="muted" style={{ margin: 0 }}>
                      How {club.name}’s practice pages and sign-in page look. Events keep their own look, set in the organizer console.
                    </p>
                    <LookForm
                      key={club.id}
                      logoFolder={club.id}
                      name={club.name}
                      initial={club.branding}
                      onSave={async (b) => {
                        await api.saveClubLook(club.id, b);
                        await loadAccess();
                      }}
                      savedText="Look saved. Your coaches see it the next time they open a page."
                    />
                  </>
                )}
              </>
            )}
            {practiceId && !roundId && <PracticePage practiceId={practiceId} />}
            {practiceId && roundId && squadId && <RoundScoring practiceId={practiceId} roundId={roundId} squadId={squadId} />}
          </ClubContext.Provider>
        )}
      </main>
    </div>
  );
}

function ClubPicker({ clubs, pathname, title }: { clubs: Club[]; pathname: string; title: string }) {
  return (
    <div className="card stack" role="region" aria-label="Your clubs">
      <span className="eyebrow">Your clubs</span>
      <h2 style={{ margin: 0 }}>{title}</h2>
      {clubs.map((c) => (
        <Link key={c.id} className="btn btn-ink btn-block" style={{ justifyContent: 'space-between' }} to={samePageFor(c.slug, pathname)}>
          <span>{c.name}</span>
          <span className="mono" style={{ fontSize: '0.85rem' }}>{roleLabel(c.role)}</span>
        </Link>
      ))}
    </div>
  );
}

function NotACoach({ access }: { access: ClubAccess }) {
  const { account, reload } = useAccount(access);
  return (
    <>
      <PendingInvites invites={account?.invites ?? []} onChange={() => void reload()} />
      <div className="card stack" role="region" aria-label="Not a coach yet">
        <span className="eyebrow">Not on a club’s coach list</span>
        <p style={{ margin: 0 }}>
          {access.email ? <>You're signed in as <b>{access.email}</b>, </> : <>Your email isn't verified yet, </>}
          which no club has as a coach. Ask your club’s owner to invite this address{account?.invites.length ? ', or accept the invite above' : ''}.
        </p>
        <p className="muted" style={{ margin: 0 }}>Parents: your shooter's practice history is in the Members area of your club’s website.</p>
      </div>
    </>
  );
}
