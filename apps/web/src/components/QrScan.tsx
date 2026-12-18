import { useEffect, useRef, useState, type FormEvent } from 'react';
import { otherCode, parseCode, type CodeKind } from '../lib/qr.ts';

/** Said when the code is for something else. */
const WRONG: Record<CodeKind, string> = {
  join: 'That’s the volunteer sign-in sheet.',
  station: 'That’s a station sign.',
  squad: 'That’s a squad card.',
};

/**
 * Camera QR scanner with a typed-code fallback (no camera, permission denied, glare).
 * Uses qr-scanner, which works in iOS Safari standalone mode via a JS decoder.
 * Sign-in codes are too long to type, so that scan has no typed box: the event code and PIN are the fallback.
 */
export function QrScan({
  kind,
  prompt,
  onCode,
  onJoinCode,
  busy,
}: {
  kind: CodeKind;
  prompt: string;
  onCode: (token: string) => void;
  /** The volunteer sign-in sheet was scanned instead (this phone may still be signed in to another event). */
  onJoinCode?: (code: string) => void;
  busy?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState<string | null>(null);
  const handled = useRef(false);

  useEffect(() => {
    let scanner: { start(): Promise<void>; stop(): void; destroy(): void } | null = null;
    let cancelled = false;
    handled.current = false;
    (async () => {
      try {
        const { default: QrScanner } = await import('qr-scanner');
        if (cancelled || !videoRef.current) return;
        scanner = new QrScanner(
          videoRef.current,
          (res: { data: string }) => {
            if (handled.current) return;
            const token = parseCode(res.data, kind);
            if (token) {
              handled.current = true;
              onCode(token);
            } else {
              const other = otherCode(res.data, kind);
              if (other === 'join' && onJoinCode) {
                handled.current = true;
                onJoinCode(parseCode(res.data, 'join')!);
              } else if (other) setWrong(`${WRONG[other]}${kind === 'join' ? ' Sign in first, with the code at the volunteer table.' : ''}`);
            }
          },
          { preferredCamera: 'environment', highlightScanRegion: false, maxScansPerSecond: 8 },
        );
        await scanner.start();
      } catch {
        if (!cancelled) setCameraError(kind === 'join' ? 'Camera unavailable. Type the event code and PIN instead.' : 'Camera unavailable. Type the code printed under the QR code instead.');
      }
    })();
    return () => {
      cancelled = true;
      scanner?.stop();
      scanner?.destroy();
    };
  }, [kind, onCode, onJoinCode]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const token = parseCode(typed, kind);
    if (!token) {
      setTypedError('That code does not look right.');
      return;
    }
    setTypedError(null);
    onCode(token);
  };

  return (
    <div className="stack">
      <p className="muted" style={{ margin: 0 }}>{prompt}</p>
      {cameraError ? (
        <div className="note">{cameraError}</div>
      ) : (
        <div className="scanner">
          <video ref={videoRef} muted playsInline />
          <div className="frame" />
        </div>
      )}
      {wrong && <div className="note" role="status">{wrong}</div>}
      {kind !== 'join' && <form className="stack" onSubmit={submit}>
        <label className="field">
          <span>Or type the code</span>
          <input
            className="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={kind === 'station' ? 'station-1' : 'squad-1'}
            autoCapitalize="none"
            autoCorrect="off"
          />
        </label>
        {typedError && <div className="error">{typedError}</div>}
        <button className="btn btn-ink" disabled={busy || !typed.trim()}>Continue</button>
      </form>}
    </div>
  );
}
