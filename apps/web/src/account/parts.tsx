import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Band } from '../components/Brand.tsx';
import { getAccountApi } from '../lib/env.ts';
import { useNotify } from '../lib/toast.tsx';
import { AccountError, roleLabel, type MyAccount, type PendingInvite } from './accountApi.ts';

export const accountErr = (e: unknown) => (e instanceof AccountError || e instanceof Error ? e.message : 'Something went wrong.');

/** The signed-in account (undefined while loading, null when signed out). */
export function useAccount(signedInKey?: unknown) {
  const [account, setAccount] = useState<MyAccount | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setAccount(await getAccountApi().myAccount());
      setError(null);
    } catch (e) {
      setError(accountErr(e));
      setAccount(null);
    }
  }, []);
  useEffect(() => void reload(), [reload, signedInKey]);
  return { account, error, reload };
}

/** Copies an invite link, and shows it so it can be copied by hand too. */
export function CopyLink({ url, label = 'Copy invite link' }: { url: string; label?: string }) {
  const notify = useNotify();
  return (
    <span className="copy-link">
      <button type="button" className="btn btn-line btn-sm" onClick={() => {
        void navigator.clipboard?.writeText(url).then(() => notify({ ok: true, text: 'Invite link copied. Send it by text or email.' }), () => notify({ ok: false, text: 'Couldn’t copy. Select the link and copy it.' }));
      }}>{label}</button>
      <input className="text mono" readOnly value={url} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} />
    </span>
  );
}

/** Invites waiting for this account, with Accept and Decline. */
export function PendingInvites({ invites, onChange }: { invites: PendingInvite[]; onChange: () => void }) {
  const notify = useNotify();
  const navigate = useNavigate();
  if (!invites.length) return null;
  return (
    <div className="card stack invites-card" role="region" aria-label="Your invites">
      <span className="eyebrow">You’re invited</span>
      {invites.map((i) => (
        <div key={i.id} className="invite-row">
          <div>
            <b>{i.org_name}</b>
            <div className="muted small">{i.new_org ? 'Start this organization as its owner' : `Join as ${roleLabel(i.role).toLowerCase()}`} · expires {new Date(i.expires_at).toLocaleDateString()}</div>
          </div>
          <div className="lifecycle-btns">
            <button type="button" className="btn btn-clay btn-sm" onClick={async () => {
              try {
                const org = await getAccountApi().acceptInvite(i.id);
                notify({ ok: true, text: `Welcome to ${i.org_name}.` });
                onChange();
                navigate(`/org/${org}`);
              } catch (e) {
                notify({ ok: false, text: accountErr(e) });
              }
            }}>Accept</button>
            <button type="button" className="btn btn-line btn-sm" onClick={async () => {
              if (!confirm(`Decline the invite to ${i.org_name}?`)) return;
              try {
                await getAccountApi().revokeInvite(i.id);
                notify({ ok: true, text: 'Invite declined.' });
                onChange();
              } catch (e) {
                notify({ ok: false, text: accountErr(e) });
              }
            }}>Decline</button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Shown to a signed-in account with no way in yet. */
export function InviteOnly({ account, onChange, onSignOut }: { account: MyAccount; onChange: () => void; onSignOut: () => void }) {
  return (
    <div className="stack">
      <PendingInvites invites={account.invites} onChange={onChange} />
      {account.invites.length === 0 && (
        <div className="card stack" role="region" aria-label="Invite only">
          <span className="eyebrow">Invite only</span>
          <h2 style={{ margin: 0 }}>Birdline is invite only for now</h2>
          <p style={{ margin: 0 }}>
            You’re signed in as <b>{account.email}</b>, but this account isn’t part of an organization yet.
            Ask your club’s Birdline owner to invite this email address, or write to{' '}
            <a href="mailto:hello@birdlinescoring.com">hello@birdlinescoring.com</a> to ask about running your events on Birdline.
          </p>
          {!account.email_verified && (
            <div className="note">Your email address isn’t confirmed yet. Use the confirmation email, or sign in with Google or an email link, so invites can find you.</div>
          )}
          <p className="muted small" style={{ margin: 0 }}>Volunteers don’t need an account: they scan the event’s sign-in code or type its event code and PIN.</p>
          <div><button type="button" className="btn btn-line btn-sm" onClick={onSignOut}>Sign out</button></div>
        </div>
      )}
    </div>
  );
}

/**
 * Accounts are for adults. Shown once, before anything else, to an account that hasn't confirmed
 * it's 18 or older. "I'm under 18" deletes the account on the spot. No birth date is asked or kept.
 */
export function AdultGate({ onConfirmed }: { onConfirmed: () => void }) {
  const api = getAccountApi();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (gone) {
    return (
      <div className="card stack" role="region" aria-label="Account removed">
        <span className="eyebrow">Account removed</span>
        <p style={{ margin: 0 }}>
          Birdline accounts are for adults, so we’ve removed the account you just opened. You don’t need one to shoot or to see results:
          your scores and the results boards work without it. Ask your coach or a parent if you need help.
        </p>
      </div>
    );
  }
  return (
    <form className="card stack" aria-label="Confirm your age" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      setError(null);
      try {
        await api.confirmAdult();
        onConfirmed();
      } catch (err) {
        setError(accountErr(err));
      } finally {
        setBusy(false);
      }
    }}>
      <span className="eyebrow">Before you go on</span>
      <h2 style={{ margin: 0 }}>Birdline accounts are for adults</h2>
      <p style={{ margin: 0 }}>
        Organizer, coach and parent accounts are only for people 18 or older. Young shooters don’t need an account: their coach or
        organizer enters them, and volunteers score with the event code.
      </p>
      {error && <div className="error" role="alert">{error}</div>}
      <label className="check">
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        <span>I confirm I’m 18 or older, and I agree to the <Link to="/terms">Terms of Use</Link> and <Link to="/privacy">Privacy Policy</Link>.</span>
      </label>
      <div className="lifecycle-btns">
        <button className="btn btn-clay" disabled={!checked || busy}>Continue</button>
        <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            await api.deleteAccount();
            setGone(true);
          } catch (err) {
            setError(accountErr(err));
          } finally {
            setBusy(false);
          }
        }}>I’m under 18</button>
      </div>
    </form>
  );
}

/** A whole page that only asks for the 18-or-older confirmation. */
export function AdultPage({ label, onConfirmed }: { label: string; onConfirmed: () => void }) {
  return (
    <div className="admin">
      <Band label={label} />
      <main className="page stack">
        <AdultGate onConfirmed={onConfirmed} />
      </main>
    </div>
  );
}
