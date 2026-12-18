import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getAccountApi } from '../lib/env.ts';
import { useNotify } from '../lib/toast.tsx';
import type { DeleteBlocker, MyAccount, SignInMethods } from './accountApi.ts';
import { accountErr } from './parts.tsx';

/** Name, email, password, Google, sign out everywhere. */
export function ProfileAndSignIn({ account, onChange }: { account: MyAccount; onChange: () => void }) {
  const api = getAccountApi();
  const notify = useNotify();
  const navigate = useNavigate();
  const [name, setName] = useState(account.name);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState({ a: '', b: '' });
  const [methods, setMethods] = useState<SignInMethods | null>(null);
  useEffect(() => {
    api.signInMethods().then(setMethods, () => setMethods(null));
  }, [api, account]);

  const run = async (e: FormEvent | null, fn: () => Promise<unknown>, ok: string, after?: () => void) => {
    e?.preventDefault();
    try {
      await fn();
      notify({ ok: true, text: ok });
      after?.();
      onChange();
    } catch (err) {
      notify({ ok: false, text: accountErr(err) });
    }
  };

  return (
    <>
      <form className="card stack" aria-label="Profile" onSubmit={(e) => void run(e, () => api.updateName(name), 'Name saved.')}>
        <span className="eyebrow">Profile</span>
        <label className="field"><span>Your name</span><input className="text" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
        <small className="muted">Shown to the people in your organizations.</small>
        <div><button className="btn btn-ink btn-sm">Save name</button></div>
      </form>

      <div className="card stack" role="region" aria-label="Sign-in settings">
        <span className="eyebrow">Signing in</span>
        <p style={{ margin: 0 }}>Email: <b>{account.email}</b>{account.email_verified ? '' : ' (not confirmed yet)'}</p>
        <form className="row-form" aria-label="Change email" onSubmit={(e) => void run(e, () => api.changeEmail(email), `Check ${email.trim()} for a link to confirm the change.`, () => setEmail(''))}>
          <label className="field" style={{ flex: 1 }}><span>New email address</span><input className="text" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></label>
          <button className="btn btn-line btn-sm">Change email</button>
        </form>
        <small className="muted">The change happens when you open the link we send. Your organizations and invites follow the new address.</small>

        <form className="stack" aria-label="Password" style={{ gap: 8 }} onSubmit={(e) => {
          if (pw.a !== pw.b) {
            e.preventDefault();
            notify({ ok: false, text: 'The two passwords don’t match.' });
            return;
          }
          void run(e, () => api.setPassword(pw.a), methods?.password ? 'Password changed.' : 'Password set. You can sign in with it now.', () => setPw({ a: '', b: '' }));
        }}>
          <div className="grid2">
            <label className="field"><span>{methods?.password ? 'New password' : 'Set a password'}</span><input className="text" type="password" value={pw.a} minLength={8} onChange={(e) => setPw({ ...pw, a: e.target.value })} required autoComplete="new-password" /></label>
            <label className="field"><span>Type it again</span><input className="text" type="password" value={pw.b} minLength={8} onChange={(e) => setPw({ ...pw, b: e.target.value })} required autoComplete="new-password" /></label>
          </div>
          <small className="muted">At least 8 characters. {methods?.password ? '' : 'Optional: you can keep using Google or email links.'}</small>
          <div><button className="btn btn-line btn-sm">{methods?.password ? 'Change password' : 'Set password'}</button></div>
        </form>

        <div className="invite-row">
          <div>Google {methods?.google ? <span className="pill">Connected</span> : <span className="muted small">not connected</span>}</div>
          {methods && !methods.google && (
            <button type="button" className="btn btn-line btn-sm" onClick={() => void run(null, () => api.connectGoogle(), 'Google connected.')}>Connect Google</button>
          )}
        </div>
        <div className="lifecycle-btns">
          <button type="button" className="btn btn-line btn-sm" onClick={() => confirm('Sign out on every phone and computer, including this one?') &&
            void run(null, () => api.signOutEverywhere(), 'Signed out everywhere.', () => navigate('/admin'))}>Sign out everywhere</button>
        </div>
      </div>
    </>
  );
}

/** Delete this account (memberships and roles go; events, scores and organizations stay). */
export function DeleteAccount({ account }: { account: MyAccount }) {
  const api = getAccountApi();
  const notify = useNotify();
  const navigate = useNavigate();
  const [blockers, setBlockers] = useState<DeleteBlocker[] | null>(null);
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) api.deleteBlockers().then(setBlockers, () => setBlockers([]));
  }, [api, open]);
  return (
    <div className="card stack danger-zone" role="region" aria-label="Delete account">
      <span className="eyebrow">Delete your account</span>
      {!open ? (
        <div><button type="button" className="btn btn-line btn-sm danger" onClick={() => setOpen(true)}>Delete account…</button></div>
      ) : (
        <>
          <p style={{ margin: 0 }}>
            This removes your sign-in and your place in every organization. Events, scores and organizations you were part of stay.
            An organization where you’re the only person and that has no events or practices is deleted with you, along with its roster. This can’t be undone.
          </p>
          {blockers === null && <p className="muted">Checking…</p>}
          {blockers && blockers.length > 0 && (
            <div className="error" role="alert">
              You’re the only owner of {blockers.map((b) => b.org_name).join(', ')}. Make someone else an owner first
              {blockers.map((b) => <Link key={b.org_id} to={`/org/${b.org_id}`} style={{ marginLeft: 8 }}>Open {b.org_name}</Link>)}
            </div>
          )}
          {account.platform_admin && <div className="note">You’re a Birdline admin. If you’re the only one, this account can’t be deleted.</div>}
          {blockers && blockers.length === 0 && (
            <form className="stack" style={{ gap: 8 }} onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.deleteAccount();
                notify({ ok: true, text: 'Your account was deleted.' });
                navigate('/');
              } catch (err) {
                notify({ ok: false, text: accountErr(err) });
              }
            }}>
              <label className="field"><span>Type DELETE to confirm</span><input className="text" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
              <div className="lifecycle-btns">
                <button className="btn btn-clay danger" disabled={typed !== 'DELETE'}>Delete my account</button>
                <button type="button" className="btn btn-line btn-sm" onClick={() => setOpen(false)}>Cancel</button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}

/** After a password-reset link: choose a new password. */
export function NewPasswordForm({ onDone }: { onDone: () => void }) {
  const notify = useNotify();
  const [pw, setPw] = useState({ a: '', b: '' });
  return (
    <form className="card stack" aria-label="New password" onSubmit={async (e) => {
      e.preventDefault();
      if (pw.a !== pw.b) {
        notify({ ok: false, text: 'The two passwords don’t match.' });
        return;
      }
      try {
        await getAccountApi().setPassword(pw.a);
        notify({ ok: true, text: 'Password changed. You’re signed in.' });
        onDone();
      } catch (err) {
        notify({ ok: false, text: accountErr(err) });
      }
    }}>
      <span className="eyebrow">Choose a new password</span>
      <label className="field"><span>New password</span><input className="text" type="password" minLength={8} value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value })} required autoComplete="new-password" /></label>
      <label className="field"><span>Type it again</span><input className="text" type="password" minLength={8} value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value })} required autoComplete="new-password" /></label>
      <div><button className="btn btn-clay">Save password</button></div>
    </form>
  );
}

/** Ask for a password-reset email. */
export function ResetPasswordRequest({ initialEmail = '', onBack }: { initialEmail?: string; onBack?: () => void }) {
  const [email, setEmail] = useState(initialEmail);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form className="card stack" aria-label="Reset password" onSubmit={async (e) => {
      e.preventDefault();
      setError(null);
      try {
        await getAccountApi().sendPasswordReset(email);
        setSent(true);
      } catch (err) {
        setError(accountErr(err));
      }
    }}>
      <span className="eyebrow">Forgot your password?</span>
      {error && <div className="error" role="alert">{error}</div>}
      {sent ? (
        <div className="ok" role="status">If there’s an account for {email.trim()}, a link to choose a new password is on its way. Open it on this phone or computer.</div>
      ) : (
        <>
          <label className="field"><span>Email</span><input className="text" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></label>
          <div><button className="btn btn-clay">Email me a reset link</button></div>
        </>
      )}
      {onBack && <button type="button" className="btn btn-line btn-sm" onClick={onBack}>Back to sign in</button>}
    </form>
  );
}
