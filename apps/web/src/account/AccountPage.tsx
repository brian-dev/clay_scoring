import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SignIn } from '../admin/AdminApp.tsx';
import { Band } from '../components/Brand.tsx';
import { getAdminApi } from '../lib/env.ts';
import { hasAccess, roleLabel } from './accountApi.ts';
import { InviteOnly, PendingInvites, useAccount, AdultPage } from './parts.tsx';
import { DeleteAccount, NewPasswordForm, ProfileAndSignIn, ResetPasswordRequest } from './AccountSettings.tsx';
import { useNavigate } from 'react-router-dom';

/** Your account: who you're signed in as, your organizations and invites. */
export function AccountPage() {
  const [tick, setTick] = useState(0);
  const { account, error, reload } = useAccount(tick);
  const signOut = () => void getAdminApi().signOut().then(() => setTick((n) => n + 1));
  if (account && !account.adult) return <AdultPage label="Your account" onConfirmed={() => void reload()} />;
  return (
    <div className="admin">
      <Band label="Your account" right={account ? <button className="sync wait" style={{ border: 'none' }} onClick={signOut}>Sign out</button> : undefined} />
      <main className="page stack">
        {error && <div className="error" role="alert">{error}</div>}
        {account === undefined && <p className="muted">Loading…</p>}
        {account === null && <SignIn onDone={() => setTick((n) => n + 1)} eyebrow="Birdline account" />}
        {account && !hasAccess(account) && (
          <>
            <InviteOnly account={account} onChange={() => void reload()} onSignOut={signOut} />
            <ProfileAndSignIn account={account} onChange={() => void reload()} />
            <DeleteAccount account={account} />
          </>
        )}
        {account && hasAccess(account) && (
          <>
            <PendingInvites invites={account.invites} onChange={() => void reload()} />
            <div className="card stack" role="region" aria-label="Signed in">
              <span className="eyebrow">Signed in</span>
              <p style={{ margin: 0 }}>{account.name ? <><b>{account.name}</b> · </> : null}{account.email}</p>
              {!account.email_verified && <div className="note">Your email address isn’t confirmed yet.</div>}
            </div>
            <div className="card stack" role="region" aria-label="Your organizations">
              <span className="eyebrow">Your organizations</span>
              {account.orgs.length === 0 && <p className="muted" style={{ margin: 0 }}>None yet.</p>}
              {account.orgs.map((o) => (
                <Link key={o.id} className="btn btn-ink btn-block" style={{ justifyContent: 'space-between' }} to={`/org/${o.id}`}>
                  <span>{o.name}</span>
                  <span className="mono" style={{ fontSize: '0.85rem' }}>{roleLabel(o.role)}{o.suspended ? ' · suspended' : ''}</span>
                </Link>
              ))}
            </div>
            <div className="card stack">
              <span className="eyebrow">Go to</span>
              <div className="lifecycle-btns">
                <Link className="btn btn-line btn-sm" to="/admin">Events</Link>
                {(account.club_roles.length > 0 || account.orgs.some((o) => o.role === 'coach')) && <Link className="btn btn-line btn-sm" to="/coach">Coaches’ practices</Link>}
                {account.platform_admin && <Link className="btn btn-line btn-sm" to="/birdline-admin">Birdline admin</Link>}
              </div>
            </div>
            <ProfileAndSignIn account={account} onChange={() => void reload()} />
            <DeleteAccount account={account} />
          </>
        )}
        <LegalLinks />
      </main>
    </div>
  );
}

export function LegalLinks() {
  return (
    <p className="muted small legal-links">
      <Link to="/terms">Terms of Use</Link> · <Link to="/privacy">Privacy Policy</Link> · <a href="mailto:hello@birdlinescoring.com">hello@birdlinescoring.com</a>
    </p>
  );
}

/** Where a password-reset link lands: choose a new password (or ask for a new link). */
export function PasswordPage() {
  const navigate = useNavigate();
  const [tick, setTick] = useState(0);
  const { account } = useAccount(tick);
  return (
    <div className="admin">
      <Band label="Password" />
      <main className="page stack">
        {account === undefined && <p className="muted">Loading…</p>}
        {account === null && <ResetPasswordRequest onBack={() => navigate('/account')} />}
        {account && <NewPasswordForm onDone={() => { setTick((n) => n + 1); navigate('/account'); }} />}
      </main>
    </div>
  );
}
