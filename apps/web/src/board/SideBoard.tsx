import { formatSideScore, ordinal, SIDE_KIND_LABELS, type SideGameBoard } from '@slayin/core';
import { useState } from 'react';
import { RankChip } from './BoardPage.tsx';

/** Public side-game results: best try, farthest break, or rounds won. No money, no tries. */
export function SideBoard({ games }: { games: SideGameBoard[] }) {
  const [i, setI] = useState(0);
  const g = games[Math.min(i, games.length - 1)];
  if (!g) return null;
  return (
    <>
      {games.length > 1 && (
        <div className="tabs sub">
          {games.map((x, n) => (
            <button key={x.id} className={x.id === g.id ? 'on' : ''} onClick={() => setI(n)}>{x.name}</button>
          ))}
        </div>
      )}
      <div className="divhead">
        <span className="lab">{g.name}</span>
        <span className="muted small">{SIDE_KIND_LABELS[g.kind]}{g.status === 'closed' ? ' · final' : ''}</span>
      </div>
      {g.kind !== 'elimination' ? (
        g.rows.length === 0 ? <p className="muted" style={{ padding: 12, margin: 0 }}>No results yet.</p> : (
          <div className="list" aria-label={`${g.name} results`}>
            {g.rows.map((r, n) => (
              <div className={`lrow${r.rank === 1 && n === 0 ? ' first' : ''}`} key={r.playerId}>
                <RankChip rank={r.rank} />
                <div className="nm">
                  {r.name}
                  {r.tied && <span className="flag">TIE</span>}
                  {r.members?.length ? <small>{r.members.join(', ')}</small> : null}
                </div>
                <span className="scr">{formatSideScore(g, r.best)}</span>
              </div>
            ))}
          </div>
        )
      ) : (
        <>
          {g.rounds.some((r) => r.status === 'running') && (
            <p className="muted small" style={{ margin: 0 }}>
              Round {g.rounds.find((r) => r.status === 'running')!.no} in progress · still in: {g.rounds.find((r) => r.status === 'running')!.results.filter((x) => !x.out).map((x) => x.name).join(', ')}
            </p>
          )}
          {g.wins.length === 0 ? <p className="muted" style={{ padding: 12, margin: 0 }}>No rounds finished yet.</p> : (
            <div className="list" aria-label={`${g.name} rounds won`}>
              {g.wins.map((w, n) => (
                <div className={`lrow${n === 0 && w.won > 0 ? ' first' : ''}`} key={w.playerId}>
                  <RankChip rank={g.wins.findIndex((x) => x.won === w.won) + 1} />
                  <div className="nm">{w.name}<small>{w.played} {w.played === 1 ? 'round' : 'rounds'} played</small></div>
                  <span className="scr">{w.won}</span>
                </div>
              ))}
            </div>
          )}
          {g.rounds.filter((r) => r.status === 'done').slice(0, 5).map((r) => (
            <p key={r.no} className="small" style={{ margin: '4px 0' }}>
              <b>Round {r.no}:</b> {r.results.slice(0, 3).map((x) => `${ordinal(x.place!)} ${x.name}`).join(' · ')}
            </p>
          ))}
        </>
      )}
    </>
  );
}
