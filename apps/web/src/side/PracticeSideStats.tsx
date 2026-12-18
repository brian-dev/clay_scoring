import { useEffect, useState } from 'react';
import { summarizeMemberStats, type MemberSideStat, type SideGamesApi } from './sideApi.ts';

/** Knockout and chips rounds won per shooter: this practice and the season so far. */
export function PracticeSideStats({ api, club, practiceId, refreshKey }: { api: SideGamesApi; club: string; practiceId: string; refreshKey?: unknown }) {
  const [stats, setStats] = useState<MemberSideStat[] | null>(null);
  const [scope, setScope] = useState<'practice' | 'season'>('practice');
  useEffect(() => {
    api.memberStats(club).then(setStats, () => setStats([]));
  }, [api, club, refreshKey]);
  if (!stats || stats.length === 0) return null;
  const rows = summarizeMemberStats(stats, scope === 'practice' ? practiceId : undefined);
  return (
    <div className="card stack" role="region" aria-label="Side game wins">
      <span className="eyebrow">Side game wins · knockout and chips rounds</span>
      <nav className="tabs sub" aria-label="Which practices">
        <button type="button" className={scope === 'practice' ? 'on' : ''} aria-pressed={scope === 'practice'} onClick={() => setScope('practice')}>This practice</button>
        <button type="button" className={scope === 'season' ? 'on' : ''} aria-pressed={scope === 'season'} onClick={() => setScope('season')}>Season</button>
      </nav>
      {rows.length === 0 ? <p className="muted" style={{ margin: 0 }}>No rounds finished at this practice yet.</p> : (
        <table className="tbl" aria-label={scope === 'practice' ? 'Rounds won this practice' : 'Rounds won this season'}>
          <thead><tr><th>Shooter</th><th>Won</th><th>Played</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.member}><td>{r.name}</td><td>{r.won}</td><td>{r.played}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}
