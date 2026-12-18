import { useEffect, useRef, useState, type FormEvent } from 'react';
import { QrScan } from '../components/QrScan.tsx';

/**
 * Volunteer sign-in. Scanning the QR code on the sign-in sheet (here, or with the phone's camera)
 * leaves only the name to type; the event code and PIN work too, and are how referees sign in.
 */
export function JoinScreen({
  demo,
  scanned,
  signedInTo,
  onScan,
  onCancelScan,
  onJoin,
  onJoinScanned,
}: {
  demo: boolean;
  /** A sign-in sheet was scanned; its event's name once known. */
  scanned: { eventName: string | null } | null;
  /** The other event this phone is already signed in to, if any. */
  signedInTo: string | null;
  onScan: (code: string) => void;
  onCancelScan: () => void;
  onJoin: (code: string, pin: string, name: string) => Promise<void>;
  onJoinScanned: (name: string) => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const isScanned = scanned !== null;

  // After a scan the camera is gone: say where we are now.
  useEffect(() => {
    if (!isScanned) return;
    setScanning(false);
    heading.current?.focus();
  }, [isScanned]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await (isScanned ? onJoinScanned(name) : onJoin(code, pin, name));
    } finally {
      setBusy(false);
    }
  };

  const nameField = (
    <label className="field">
      <span>Your name</span>
      <input className="text" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
    </label>
  );
  const joinButton = (
    <button className="btn btn-clay btn-block" disabled={busy}>
      {busy ? 'Joining…' : 'Join'}
    </button>
  );

  if (isScanned) {
    return (
      <form className="card stack" onSubmit={submit}>
        <span className="eyebrow">Volunteer sign-in</span>
        <h2 ref={heading} tabIndex={-1} style={{ outline: 'none' }}>{scanned.eventName ?? 'Join the shoot'}</h2>
        {signedInTo ? (
          <div className="note">This phone is signed in to <b>{signedInTo}</b>. Joining switches it to {scanned.eventName ?? 'the new event'}.</div>
        ) : (
          <p className="muted" style={{ margin: 0 }}>Code scanned. Add your name so the organizers know who scored.</p>
        )}
        {nameField}
        {joinButton}
        <button type="button" className="btn btn-line btn-sm" onClick={onCancelScan}>
          {signedInTo ? `Stay in ${signedInTo}` : 'Use the event code and PIN instead'}
        </button>
      </form>
    );
  }

  return (
    <div className="card stack">
      <span className="eyebrow">Volunteer sign-in</span>
      <h2>Join the shoot</h2>
      {scanning ? (
        <>
          <QrScan kind="join" prompt="Point the camera at the QR code on the volunteer sign-in sheet." onCode={onScan} />
          <button type="button" className="btn btn-line btn-sm" onClick={() => setScanning(false)}>Close the camera</button>
        </>
      ) : (
        <button type="button" className="btn btn-clay btn-block" onClick={() => setScanning(true)}>Scan the sign-in code</button>
      )}
      <form className="stack" onSubmit={submit}>
        <div className="or-line"><span>or type the event code and PIN</span></div>
        {demo && (
          <div className="note">
            Demo mode: event code <b>DEMO</b>, scorer PIN <b>1234</b>. Station codes <b>station-1</b> to <b>station-5</b>,
            squad cards <b>squad-1</b>, <b>squad-2</b>, <b>squad-3</b>, <b>squad-practice</b>.
          </div>
        )}
        <label className="field">
          <span>Event code</span>
          <input className="text" value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoCorrect="off" required />
        </label>
        <label className="field">
          <span>PIN</span>
          <input className="text" value={pin} onChange={(e) => setPin(e.target.value)} inputMode="numeric" pattern="[0-9]*" required />
        </label>
        {nameField}
        <button className="btn btn-ink btn-block" disabled={busy}>{busy ? 'Joining…' : 'Join'}</button>
      </form>
    </div>
  );
}
