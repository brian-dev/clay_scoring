import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Band } from '../components/Brand.tsx';
import { ArchivedAndTrash, LifecycleBanner, useLifecycleActions } from '../components/Lifecycle.tsx';
import { splitByLifecycle, lifecycleState } from '../lib/lifecycle.ts';
import { getAdminApi, getStaffSideApi, isDemo } from '../lib/env.ts';
import { AdminError, type EventSetup, type EventSummary } from './adminApi.ts';
import { DivisionsPanel } from './DivisionsPanel.tsx';
import { EventPanel } from './EventPanel.tsx';
import { LookPanel } from './LookPanel.tsx';
import { useBranding } from '../lib/branding.ts';
import { RegistrationPanel } from './RegistrationPanel.tsx';
import { ShootersPanel } from './ShootersPanel.tsx';
import { SquadsPanel } from './SquadsPanel.tsx';
import { StationsPanel } from './StationsPanel.tsx';
import { ReportPanel } from '../report/ReportPanel.tsx';
import { SideGamesPanel } from '../side/SideGamesPanel.tsx';
import { hasAccess, managedOrgs, type MyAccount } from '../account/accountApi.ts';
import { InviteOnly, PendingInvites, useAccount, AdultPage } from '../account/parts.tsx';
import { ResetPasswordRequest } from '../account/AccountSettings.tsx';

export const errText = (e: unknown) => (e instanceof AdminError || e instanceof Error ? e.message : 'Something went wrong.');

type Tab = 'event' | 'look' | 'stations' | 'divisions' | 'registration' | 'shooters' | 'squads' | 'side' | 'report';
const TABS: [Tab, string][] = [
  ['event', 'Event'],
  ['look', 'Look & branding'],
  ['stations', 'Games & stations'],
  ['divisions', 'Divisions'],
  ['registration', 'Registration'],
  ['shooters', 'Shooters'],
  ['squads', 'Squads & printing'],
  ['side', 'Side games'],
  ['report', 'Report'],
];

export function SignIn({ onDone, eyebrow = 'Organizers', intro }: { onDone: () => void; eyebrow?: string; intro?: string }) {
  const api = getAdminApi();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'in' | 'up' | 'link' | 'reset'>('link');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  if (mode === 'link') {
    return (
      <form
        className="card stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          try {
            await api.sendSignInLink(email);
            if (isDemo) onDone();
            else setSent(true);
          } catch (err) {
            setError(errText(err));
          }
        }}
      >
        <span className="eyebrow">{eyebrow}</span>
        <h2>Sign in</h2>
        {intro && <p className="muted" style={{ margin: 0 }}>{intro}</p>}
        {error && <div className="error" role="alert">{error}</div>}
        {sent ? (
          <div className="ok" role="status">Check your email for a sign-in link. Open it on this phone or computer.</div>
        ) : (
          <>
            <button type="button" className="btn btn-ink btn-block" onClick={() => void api.signInWithGoogle().then(() => isDemo && onDone(), (err) => setError(errText(err)))}>
              Continue with Google
            </button>
            <label className="field"><span>Or email me a sign-in link</span><input className="text" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></label>
            <button className="btn btn-clay">Email me a link</button>
          </>
        )}
        <button type="button" className="btn btn-line btn-sm" onClick={() => setMode('in')}>Use a password instead</button>
        <SignInLegal />
      </form>
    );
  }
  if (mode === 'reset') return <ResetPasswordRequest initialEmail={email} onBack={() => setMode('in')} />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (mode === 'in') await api.signIn(email, password);
      else await api.signUp(email, password);
      onDone();
    } catch (err) {
      setError(errText(err));
    }
  };
  return (
    <form className="card stack" onSubmit={submit}>
      <span className="eyebrow">{eyebrow}</span>
      <h2>{mode === 'in' ? 'Sign in' : 'Create an account'}</h2>
      {error && <div className="error" role="alert">{error}</div>}
      <label className="field"><span>Email</span><input className="text" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
      <label className="field"><span>Password</span><input className="text" type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required /></label>
      <button className="btn btn-clay">{mode === 'in' ? 'Sign in' : 'Create account'}</button>
      {mode === 'in' && <button type="button" className="link-btn" style={{ alignSelf: 'flex-start' }} onClick={() => setMode('reset')}>Forgot your password?</button>}
      <button type="button" className="btn btn-line btn-sm" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>
        {mode === 'in' ? 'Invited? Create an account with a password' : 'Have an account? Sign in'}
      </button>
      <button type="button" className="btn btn-line btn-sm" onClick={() => setMode('link')}>Sign in with Google or an email link</button>
      <SignInLegal />
    </form>
  );
}

function SignInLegal() {
  return (
    <p className="muted small" style={{ margin: 0 }}>
      Birdline is invite only, and accounts are for adults 18 or older. By signing in you agree to the <Link to="/terms">Terms of Use</Link> and <Link to="/privacy">Privacy Policy</Link>.
    </p>
  );
}

function EventList({ onOpen, account, onAccountChange }: { onOpen: (id: string) => void; account: MyAccount; onAccountChange: () => void }) {
  const api = getAdminApi();
  const [events, setEvents] = useState<EventSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const orgs = managedOrgs(account);
  const [form, setForm] = useState({ name: '', joinCode: '', scorerPin: '', refereePin: '', displayName: account.name, orgId: orgs[0]?.id ?? '' });

  const load = useCallback(() => api.listEvents().then(setEvents, (e) => setError(errText(e))), [api]);
  useEffect(() => void load(), [load]);
  const actions = useLifecycleActions('event', api.lifecycle, load);
  const groups = splitByLifecycle(events ?? []);
  const showOrg = new Set((events ?? []).map((e) => e.orgId)).size > 1;

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const id = await api.createEvent({ ...form, orgId: form.orgId || null });
      onOpen(id);
    } catch (err) {
      setError(errText(err));
    }
  };

  return (
    <div className="stack">
      {error && <div className="error" role="alert">{error}</div>}
      <PendingInvites invites={account.invites} onChange={onAccountChange} />
      <div className="card stack">
        <span className="eyebrow">Your events</span>
        {events === null && <p className="muted">Loading…</p>}
        {events !== null && groups.active.length === 0 && (
          <p className="muted" style={{ margin: 0 }}>{events.length ? 'No current events. Archived ones and Trash are below.' : 'No events yet. Create one below.'}</p>
        )}
        {groups.active.map((ev) => (
          <button key={ev.id} className="btn btn-ink btn-block" style={{ justifyContent: 'space-between' }} onClick={() => onOpen(ev.id)}>
            <span>{ev.name}{showOrg && ev.orgName ? <small className="org-tag"> · {ev.orgName}</small> : null}</span>
            <span className="mono" style={{ fontSize: '0.85rem' }}>{ev.eventDate ?? 'date TBA'} · {ev.joinCode}</span>
          </button>
        ))}
      </div>
      <ArchivedAndTrash
        archived={groups.archived}
        trash={groups.trash}
        actions={actions}
        describe={(ev) => ev.eventDate ?? 'date TBA'}
        open={(ev) => <Link className="btn btn-ink btn-sm" to={`/admin/${ev.id}/event`}>Open</Link>}
      />
      {!isDemo && orgs.length === 0 && (
        <p className="muted small">To create events you need to be an owner or organizer of an organization. <Link to="/account">Your account</Link></p>
      )}
      {!isDemo && orgs.length > 0 && (
        <form className="card stack" onSubmit={create}>
          <span className="eyebrow">New event</span>
          {orgs.length > 1 && (
            <label className="field">
              <span>Organization</span>
              <select className="text" value={form.orgId} onChange={(e) => setForm({ ...form, orgId: e.target.value })}>
                {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </label>
          )}
          <label className="field"><span>Event name</span><input className="text" value={form.name} placeholder="Spring Sporting Clays 2027" onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label className="field"><span>Event code (volunteers type this)</span><input className="text" value={form.joinCode} onChange={(e) => setForm({ ...form, joinCode: e.target.value.toUpperCase() })} pattern="[A-Za-z0-9]{4,12}" required /></label>
          <div className="two">
            <label className="field"><span>Scorer PIN</span><input className="text" value={form.scorerPin} onChange={(e) => setForm({ ...form, scorerPin: e.target.value })} inputMode="numeric" pattern="[0-9]{4,8}" required /></label>
            <label className="field"><span>Referee PIN</span><input className="text" value={form.refereePin} onChange={(e) => setForm({ ...form, refereePin: e.target.value })} inputMode="numeric" pattern="[0-9]{4,8}" required /></label>
          </div>
          <label className="field"><span>Your name</span><input className="text" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label>
          <button className="btn btn-clay">Create event</button>
        </form>
      )}
    </div>
  );
}

export function AdminApp() {
  const api = getAdminApi();
  const navigate = useNavigate();
  const { eventId, tab = 'event' } = useParams();
  const [user, setUser] = useState<{ email: string } | null | undefined>(undefined);
  const [setup, setSetup] = useState<EventSetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The event's own look; the Look tab previews its draft instead. No event open: Birdline's look.
  useBranding(!eventId ? null : tab === 'look' || !setup ? undefined : setup.event.branding);

  const refreshUser = useCallback(() => {
    api.currentUser().then(setUser, () => setUser(null));
  }, [api]);
  useEffect(refreshUser, [refreshUser]);
  // Invite only: what this account may do.
  const { account, reload: reloadAccount } = useAccount(user);

  const reload = useCallback(async () => {
    if (!eventId) return;
    try {
      setSetup(await api.loadSetup(eventId));
      setError(null);
    } catch (e) {
      setError(errText(e));
    }
  }, [api, eventId]);
  useEffect(() => {
    setSetup(null);
    setError(null);
    if (user) void reload();
  }, [user, reload]);
  const actions = useLifecycleActions('event', api.lifecycle, reload, () => navigate('/admin'));
  const closed = !!setup && lifecycleState(setup.event) !== 'active';

  if (account && !account.adult) return <AdultPage label="Organizer console" onConfirmed={() => { void reloadAccount(); void reload(); }} />;
  return (
    <div className="admin">
      <Band
        label={setup ? setup.event.name : 'Organizer console'}
        right={user ? (
          <span className="band-links">
            <Link className="sync wait" to="/account">Account</Link>
            <button className="sync wait" style={{ border: 'none' }} onClick={() => void api.signOut().then(refreshUser)}>Sign out</button>
          </span>
        ) : undefined}
      />
      <main className="page wide stack">
        {isDemo && <div className="note">Demo mode: changes are saved in this browser only.</div>}
        {error && <div className="error" role="alert">{error}</div>}
        {user === undefined && <p className="muted">Loading…</p>}
        {user === null && <SignIn onDone={refreshUser} />}
        {user && account === undefined && <p className="muted">Loading…</p>}
        {user && account && !hasAccess(account) && <InviteOnly account={account} onChange={() => void reloadAccount()} onSignOut={() => void api.signOut().then(refreshUser)} />}
        {user && account && hasAccess(account) && !eventId && <EventList account={account} onAccountChange={() => void reloadAccount()} onOpen={(id) => navigate(`/admin/${id}/event`)} />}
        {user && account && hasAccess(account) && eventId && (
          <>
            <nav className="tabs admin-tabs">
              {TABS.map(([t, label]) => (
                <Link key={t} to={`/admin/${eventId}/${t}`} className={tab === t ? 'on' : ''}>{label}</Link>
              ))}
            </nav>
            {!setup && !error && <p className="muted">Loading event…</p>}
            {setup && <LifecycleBanner kind="event" item={setup.event} actions={actions} />}
            <fieldset className="readonly-wrap" disabled={closed}>
            {setup && tab === 'event' && <EventPanel key={`${setup.event.status}-${setup.event.archivedAt}-${setup.event.deletedAt}`} setup={setup} onChange={reload} actions={actions} />}
            {setup && tab === 'look' && <LookPanel key={setup.event.id} setup={setup} onChange={reload} />}
            {setup && tab === 'stations' && <StationsPanel setup={setup} onChange={reload} />}
            {setup && tab === 'divisions' && <DivisionsPanel setup={setup} onChange={reload} />}
            {setup && tab === 'registration' && <RegistrationPanel setup={setup} onChange={reload} />}
            {setup && tab === 'shooters' && <ShootersPanel setup={setup} onChange={reload} />}
            {setup && tab === 'squads' && <SquadsPanel setup={setup} onChange={reload} />}
            {setup && tab === 'side' && <SideGamesPanel api={getStaffSideApi()} eventId={setup.event.id} readOnly={closed} />}
            </fieldset>
            {/* Outside the fieldset: an archived event's report can still be printed and downloaded. */}
            {setup && tab === 'report' && <ReportPanel key={setup.event.id} setup={setup} />}
          </>
        )}
      </main>
    </div>
  );
}
