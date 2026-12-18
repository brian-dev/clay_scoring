import { displayName, lineHits, setMarks, standMarks, type LineShooter, type LineStand } from '@slayin/core';
import { useCallback, useEffect, useState } from 'react';
import { payloadOf, type LineRoundsApi, type SavedLineRound } from '../lib/lineApi.ts';
import { useNotify } from '../lib/toast.tsx';
import { LineSheet, type LineName } from './LineSheet.tsx';

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Rounds shot so far in a one-scorer game. Referees and organizers can correct or remove one. */
export function LineRoundsList({
  api,
  gameId,
  stands,
  names,
  canFix,
  refresh = 0,
}: {
  api: LineRoundsApi;
  gameId: string;
  stands: readonly LineStand[];
  names: ReadonlyMap<string, LineName>;
  canFix: boolean;
  /** Change it to load the list again. */
  refresh?: number;
}) {
  const notify = useNotify();
  const [rounds, setRounds] = useState<SavedLineRound[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<LineShooter[] | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(() => {
    api.list(gameId).then(
      (r) => {
        setRounds(r);
        setFailed(false);
      },
      () => setFailed(true),
    );
  }, [api, gameId]);
  useEffect(load, [load, refresh]);

  const close = () => {
    setOpen(null);
    setDraft(null);
    setReason('');
  };
  const send = async (r: SavedLineRound, shooters: LineShooter[], status: 'running' | 'final' | 'void', why: string, done: string) => {
    try {
      await api.save(payloadOf({ ...r, rev: r.rev + 1, shooters }, status, { reason: why }));
      notify({ ok: true, text: done });
      close();
      load();
    } catch (e) {
      notify({ ok: false, text: e instanceof Error ? e.message : 'Something went wrong.' });
    }
  };
  const name = (id: string) => {
    const n = names.get(id);
    return n ? displayName({ ...n, isMinor: false }) : 'Removed shooter';
  };

  if (failed && !rounds) return <p className="muted small" style={{ margin: 0 }}>Rounds so far show here when there’s signal.</p>;
  if (!rounds) return <p className="muted small" style={{ margin: 0 }}>Loading rounds…</p>;
  if (!rounds.length) return <p className="muted small" style={{ margin: 0 }}>No rounds yet.</p>;
  return (
    <ul className="line-rounds">
      {rounds.map((r, i) => {
        const isOpen = open === r.id;
        const shown = isOpen && draft ? draft : r.shooters;
        const changed = isOpen && draft && JSON.stringify(draft) !== JSON.stringify(r.shooters);
        return (
          <li key={r.id}>
            <button type="button" className="line-round-head" aria-expanded={isOpen} onClick={() => (isOpen ? close() : (setOpen(r.id), setDraft(null), setReason('')))}>
              <b>Round {rounds.length - i}</b>
              <span className="muted small">{time(r.startedAt)}{r.scorer ? ` · ${r.scorer}` : ''}{r.status === 'running' ? ' · still going' : ''}</span>
              <span className="small line-round-sum">{r.shooters.map((s) => `${name(s.id)} ${lineHits(s)}`).join(' · ')}</span>
            </button>
            {isOpen && (
              <div className="stack">
                <LineSheet
                  stands={stands}
                  shooters={shown}
                  names={names}
                  {...(canFix
                    ? {
                        onFlip: (si: number, st: number, t: number) =>
                          setDraft(setMarks(shown, si, stands[st]!, t, standMarks(shown[si]!, stands[st]!)[t - 1] === 'H' ? 'M' : 'H')),
                      }
                    : {})}
                />
                {canFix && (
                  <>
                    <p className="muted small" style={{ margin: 0 }}>Tap a dot to switch it between hit and miss.</p>
                    {changed && (
                      <>
                        <label className="field">
                          <span>Why is it changing?</span>
                          <input className="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Visible piece on target 3" />
                        </label>
                        <button type="button" className="btn btn-clay btn-sm" disabled={!reason.trim()} onClick={() => void send(r, draft!, r.status, reason.trim(), 'Round corrected.')}>Save the correction</button>
                      </>
                    )}
                    <button
                      type="button"
                      className="btn btn-line btn-sm"
                      onClick={() => confirm('Remove this round? Its scores stop counting.') && void send(r, r.shooters, 'void', 'Removed', 'Round removed.')}
                    >
                      Remove this round
                    </button>
                  </>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
