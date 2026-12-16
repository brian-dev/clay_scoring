import type { Branding } from '@slayin/core';
import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { AdminApp } from './admin/AdminApp.tsx';
import { PrintPage } from './admin/PrintPage.tsx';
import { BoardPage } from './board/BoardPage.tsx';
import { SquadPage } from './board/SquadPage.tsx';
import { TvPage } from './board/TvPage.tsx';
import { EventScopeRoute } from './board/eventScope.tsx';
import { Band } from './components/Brand.tsx';
import { applyBranding, BrandingContext, lastBranding, useBranding } from './lib/branding.ts';
import { isDemo } from './lib/env.ts';
import { hasSignInResult, signInReturnPath } from './lib/signInReturn.ts';
import { RefereeApp } from './referee/RefereeApp.tsx';
import { ScorerApp } from './scorer/ScorerApp.tsx';
import { CoachApp } from './practice/CoachApp.tsx';

function Home() {
  useBranding(null);
  // Landed here from a sign-in link or Google (Supabase fell back to the front page):
  // pass the sign-in on to the page it started from, which finishes it.
  if (hasSignInResult(location.search, location.hash)) {
    return <Navigate to={`${signInReturnPath()}${location.search}${location.hash}`} replace />;
  }
  return (
    <>
      <Band label="Scoring & live standings" />
      <main className="page stack">
        {isDemo && <div className="note">Demo mode: no backend connected. Everything runs in this browser with made-up data.</div>}
        <Link className="btn btn-clay btn-block" to={isDemo ? '/e/cedar-creek-classic/board' : '/board'}>Live leaderboard</Link>
        <Link className="btn btn-ink btn-block" to="/score">Volunteer scoring</Link>
        <Link className="btn btn-line btn-block" to={isDemo ? '/e/cedar-creek-classic/tv' : '/tv'}>Clubhouse TV view</Link>
        <Link className="btn btn-line btn-block" to="/referee">Referee</Link>
        <Link className="btn btn-line btn-block" to="/admin">Organizers</Link>
        <Link className="btn btn-line btn-block" to="/coach">Coaches · team practices</Link>
      </main>
    </>
  );
}

export function App() {
  const [branding, setBranding] = useState<Branding>(lastBranding);
  useEffect(() => applyBranding(branding), [branding]);
  const ctx = useMemo(() => ({ branding, set: setBranding }), [branding]);
  return (
    <BrandingContext.Provider value={ctx}>
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/score" element={<ScorerApp />} />
      <Route path="/board" element={<BoardPage />} />
      <Route path="/me/:token" element={<SquadPage />} />
      <Route path="/tv" element={<TvPage />} />
      <Route path="/e/:eventKey" element={<EventScopeRoute />}>
        <Route index element={<Navigate to="board" replace />} />
        <Route path="board" element={<BoardPage />} />
        <Route path="tv" element={<TvPage />} />
        <Route path="me/:token" element={<SquadPage />} />
      </Route>
      <Route path="/referee" element={<RefereeApp />} />
      <Route path="/admin" element={<AdminApp />} />
      <Route path="/coach" element={<CoachApp />} />
      <Route path="/coach/p/:practiceId" element={<CoachApp />} />
      <Route path="/coach/p/:practiceId/score/:roundId/:squadId" element={<CoachApp />} />
      <Route path="/coach/:tab" element={<CoachApp />} />
      <Route path="/admin/:eventId/print/:kind" element={<PrintPage />} />
      <Route path="/admin/:eventId/:tab?" element={<AdminApp />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </BrandingContext.Provider>
  );
}
