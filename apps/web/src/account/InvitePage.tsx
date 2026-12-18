import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { SignIn } from '../admin/AdminApp.tsx';
import { Band } from '../components/Brand.tsx';
import { getAccountApi, getAdminApi } from '../lib/env.ts';
import { useNotify } from '../lib/toast.tsx';
import { roleLabel, type InviteInfo } from './accountApi.ts';
import { accountErr, useAccount, AdultPage } from './parts.tsx';

/** Where an invite link lands: sign in with the invited address, then accept. */
export function InvitePage() {
  const { inviteId = '' } = useParams();
  const notify = useNotify();
  const navigate = useNavigate();
  const [tick, setTick] = useState(0);
  const { account } = useAccount(tick);
  const [info, setInfo] = useState<InviteInfo | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getAccountApi().inviteInfo(inviteId).then(setInfo, () => setInfo(null));
  }, [inviteId, account]);

  const what = info ? (info.new_org ? `start ${info.org_name} on Birdline as its owner` : `join ${info.org_name} as ${roleLabel(info.role).toLowerCase()}`) : '';

  if (account && !account.adult) return <AdultPage label="Birdline invite" onConfirmed={() => setTick((n) => n + 1)} />;
  return (
    <div className="admin">
      <Band label="Birdline invite" />
      <main className="page stack">
        {info === undefined && <p className="muted">Loading…</p>}
        {info === null && <div className="error" role="alert">This invite link doesn’t work. Check that you copied all of it, or ask for a new one.</div>}
        {info && info.status !== 'open' && (
          <div className="card stack">
            <h2 style={{ margin: 0 }}>{info.status === 'accepted' ? 'This invite was already used' : info.status === 'expired' ? 'This invite has expired' : 'This invite was withdrawn'}</h2>
            <p style={{ margin: 0 }}>{info.status === 'accepted' ? 'If it was yours, you’re already in.' : 'Ask whoever sent it for a new one.'}</p>
            <Link className="btn btn-ink" to="/account">Your account</Link>
          </div>
        )}
        {info && info.status === 'open' && (
          <>
            <div className="card stack">
              <span className="eyebrow">You’re invited</span>
              <h2 style={{ margin: 0 }}>{info.org_name}</h2>
              <p style={{ margin: 0 }}>You’ve been invited to {what}.</p>
            </div>
            {account === null && (
              <SignIn onDone={() => setTick((n) => n + 1)} eyebrow="Accept your invite" intro="Sign in or create an account with the email address this invite was sent to." />
            )}
            {account && info.for_me && (
              <div className="card stack">
                <p style={{ margin: 0 }}>Signed in as <b>{account.email}</b>.</p>
                <button type="button" className="btn btn-clay" disabled={busy} onClick={async () => {
                  setBusy(true);
                  try {
                    const org = await getAccountApi().acceptInvite(inviteId);
                    notify({ ok: true, text: `Welcome to ${info.org_name}.` });
                    navigate(`/org/${org}`);
                  } catch (e) {
                    notify({ ok: false, text: accountErr(e) });
                  } finally {
                    setBusy(false);
                  }
                }}>Accept invite</button>
              </div>
            )}
            {account && !info.for_me && (
              <div className="card stack">
                <p style={{ margin: 0 }}>
                  You’re signed in as <b>{account.email}</b>{account.email_verified ? '' : ' (not confirmed yet)'}, but this invite is for a different email address.
                  Sign out and sign in with the address it was sent to.
                </p>
                <div><button type="button" className="btn btn-line btn-sm" onClick={() => void getAdminApi().signOut().then(() => setTick((n) => n + 1))}>Sign out</button></div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
