import { normalizeBranding, type BoardRow, type StandingsFile } from '@slayin/core';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Band } from '../components/Brand.tsx';
import { parseCode } from '../lib/qr.ts';
import { useStandings } from './useStandings.ts';
import { useBranding } from '../lib/branding.ts';
import { useEventScope } from './eventScope.tsx';
import { SideBoard } from './SideBoard.tsx';

type Tab = 'overall' | 'games' | 'divisions' | 'teams' | 'side' | 'me';

export function RankChip({ rank }: { rank: number }) {
  if (rank === 0) return <span className="rk wd" title="Withdrawn">WD</span>;
  return <span className={`rk${rank === 1 ? ' g' : rank <= 3 ? ' s' : ''}`}>{rank}</span>;
}

export function Rows({ rows, limit }: { rows: BoardRow[]; limit?: number }) {
  const shown = limit ? rows.slice(0, limit) : rows;
  if (shown.length === 0) return <p className="muted" style={{ padding: 12, margin: 0 }}>No scores yet.</p>;
  return (
    <div className="list">
      {shown.map((r, i) => (
        <div className={`lrow${r.rank === 1 && i === 0 ? ' first' : ''}${r.withdrawn ? ' withdrawn' : ''}`} key={r.shooterId}>
          <RankChip rank={r.rank} />
          <div className="nm">
            {r.name}
            {r.underReview && <span className="flag">UNDER REVIEW</span>}
            {r.shootOff && <span className="flag">SHOOT-OFF</span>}
            <small>
              {r.division ? `${r.division} · ` : ''}
              {r.progress}
            </small>
          </div>
          <span className="scr">{r.total}</span>
        </div>
      ))}
    </div>
  );
}

function Updated({ data, updatedAt }: { data: StandingsFile; updatedAt: number | null }) {
  return (
    <p className="muted small">
      {data.squadsOnCourse} squads on course · {data.squadsFinished} finished
      {updatedAt ? ` · updated ${new Date(updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}
      {data.final ? ' · FINAL RESULTS' : ''}
    </p>
  );
}

export function BoardPage() {
  const { data, error, updatedAt } = useStandings(30_000);
  const { base, notFound } = useEventScope();
  const games = data?.games && data.games.length > 1 ? data.games : null;
  const [game, setGame] = useState(0);
  useBranding(data ? data.branding ?? normalizeBranding(undefined, data.eventName) : undefined);
  const [tab, setTab] = useState<Tab>('overall');
  const [division, setDivision] = useState(0);
  const [code, setCode] = useState('');
  const navigate = useNavigate();

  const openCard = (e: FormEvent) => {
    e.preventDefault();
    const token = parseCode(code, 'squad');
    if (token) navigate(`${base}/me/${encodeURIComponent(token)}`);
  };

  return (
    <div className="board">
      <Band
        label={tab === 'divisions' ? 'Division rankings' : tab === 'teams' ? 'Team awards' : tab === 'games' ? 'Results by game' : tab === 'side' ? 'Side games' : games ? 'High overall' : 'Live standings'}
        right={<span className="live">LIVE</span>}
      />
      <main className="page stack">
        <div className="tabs">
          {(['overall', ...(games ? ['games'] : []), 'divisions', ...(data && data.teams.length === 0 ? [] : ['teams']), ...(data?.sideGames?.length ? ['side'] : []), 'me'] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {t === 'me' ? 'Me' : t === 'side' ? 'Side games' : t}
            </button>
          ))}
        </div>

        {notFound ? <div className="note">No event uses this address. Check the link on your squad card or ask the organizers.</div> : error && <div className="note">{error}</div>}
        {!data && !error && <p className="muted">Loading standings…</p>}

        {data && tab === 'overall' && (
          <>
            <Rows rows={data.overall} />
            <Updated data={data} updatedAt={updatedAt} />
          </>
        )}

        {data && tab === 'games' && games && (
          <>
            <div className="tabs sub">
              {games.map((g, i) => (
                <button key={g.id} className={game === i ? 'on' : ''} onClick={() => setGame(i)}>
                  {g.name}
                </button>
              ))}
            </div>
            {games[game] && (
              <>
                <div className="divhead">
                  <span className="lab">{games[game]!.name}</span>
                  <span className="muted small">{games[game]!.targets} targets{games[game]!.reentry ? ' · best round counts' : ''}</span>
                </div>
                {games[game]!.countsOverall === false && <p className="muted small" style={{ margin: 0 }}>Its own results: not part of High Overall.</p>}
                {games[game]!.rows.length === 0 && <p className="muted">No scores yet.</p>}
                <Rows rows={games[game]!.rows} />
              </>
            )}
            <Updated data={data} updatedAt={updatedAt} />
          </>
        )}

        {data && tab === 'divisions' && (
          <>
            <div className="tabs sub">
              {data.divisions.map((d, i) => (
                <button key={d.id} className={division === i ? 'on' : ''} onClick={() => setDivision(i)}>
                  {d.name}
                </button>
              ))}
            </div>
            {data.divisions[division] && (
              <>
                <div className="divhead">
                  <span className="lab">{data.divisions[division]!.name}</span>
                  <span className="muted small">{data.divisions[division]!.count} shooters</span>
                </div>
                <Rows rows={data.divisions[division]!.rows} />
              </>
            )}
            {data.lewis && (
              <p className="muted small">
                Lewis Class results are calculated automatically once every score is final.
              </p>
            )}
          </>
        )}

        {data && tab === 'teams' && (
          <div className="list">
            {data.teams.map((t) => (
              <div className="lrow" key={t.teamId}>
                <RankChip rank={t.rank} />
                <div className="nm">
                  {t.name}
                  <small>{t.members} shooters{t.finished ? ' · Final' : ''}</small>
                </div>
                <span className="scr">{t.total}</span>
              </div>
            ))}
          </div>
        )}

        {data && tab === 'side' && data.sideGames?.length ? <SideBoard games={data.sideGames} /> : null}

        {tab === 'me' && (
          <form className="card stack" onSubmit={openCard}>
            <span className="eyebrow">My scorecard</span>
            <p style={{ margin: 0 }}>Scan the QR code on your squad card with your phone camera, or type the code printed under it.</p>
            <input className="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="squad-1" autoCapitalize="none" />
            <button className="btn btn-clay" disabled={!code.trim()}>Show my scorecard</button>
          </form>
        )}
      </main>
    </div>
  );
}
