import type { Branding } from '@slayin/core';
import { useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AdminApp } from './admin/AdminApp.tsx';
import { PrintPage } from './admin/PrintPage.tsx';
import { BoardPage } from './board/BoardPage.tsx';
import { SquadPage } from './board/SquadPage.tsx';
import { TvPage } from './board/TvPage.tsx';
import { EventScopeRoute } from './board/eventScope.tsx';
import { applyBranding, BrandingContext, lastBranding } from './lib/branding.ts';
import { hasSignInResult, signInReturnPath } from './lib/signInReturn.ts';
import { RefereeApp } from './referee/RefereeApp.tsx';
import { ScorerApp } from './scorer/ScorerApp.tsx';
import { ScorerSidePage } from './scorer/ScorerSidePage.tsx';
import { CoachApp } from './practice/CoachApp.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { ToastProvider } from './lib/toast.tsx';
import { AccountPage, PasswordPage } from './account/AccountPage.tsx';
import { LegalPage } from './pages/LegalPage.tsx';
import { BirdlineAdminPage } from './account/BirdlineAdminPage.tsx';
import { InvitePage } from './account/InvitePage.tsx';
import { OrgPage } from './account/OrgPage.tsx';

function Home() {
  // Landed here from a sign-in link or Google (Supabase fell back to the front page):
  // pass the sign-in on to the page it started from, which finishes it.
  if (hasSignInResult(location.search, location.hash)) {
    return <Navigate to={`${signInReturnPath()}${location.search}${location.hash}`} replace />;
  }
  return <HomePage />;
}

export function App() {
  const [branding, setBranding] = useState<Branding>(lastBranding);
  useEffect(() => applyBranding(branding), [branding]);
  const ctx = useMemo(() => ({ branding, set: setBranding }), [branding]);
  return (
    <BrandingContext.Provider value={ctx}>
    <ToastProvider>
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/score" element={<ScorerApp />} />
      <Route path="/score/side" element={<ScorerSidePage />} />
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
      <Route path="/account" element={<AccountPage />} />
      <Route path="/account/password" element={<PasswordPage />} />
      <Route path="/terms" element={<LegalPage doc="terms" />} />
      <Route path="/privacy" element={<LegalPage doc="privacy" />} />
      <Route path="/org/:orgId" element={<OrgPage />} />
      <Route path="/invite/:inviteId" element={<InvitePage />} />
      <Route path="/birdline-admin" element={<BirdlineAdminPage />} />
      {/* A club's own pages (/t/poth/coach); plain /coach finds your club. */}
      <Route path="/t/:team" element={<Navigate to="coach" replace />} />
      {['/coach', '/t/:team/coach'].map((base) => (
        <Route key={base} path={base}>
          <Route index element={<CoachApp />} />
          <Route path="p/:practiceId" element={<CoachApp />} />
          <Route path="p/:practiceId/score/:roundId/:squadId" element={<CoachApp />} />
          <Route path=":tab" element={<CoachApp />} />
        </Route>
      ))}
      <Route path="/admin/:eventId/print/:kind" element={<PrintPage />} />
      <Route path="/admin/:eventId/:tab?" element={<AdminApp />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </ToastProvider>
    </BrandingContext.Provider>
  );
}
