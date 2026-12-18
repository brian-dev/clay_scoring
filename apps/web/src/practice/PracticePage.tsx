import { displayName, gameType } from '@slayin/core';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LifecycleBanner, LifecycleCard, useLifecycleActions, type LifecycleItem } from '../components/Lifecycle.tsx';
import { lifecycleState } from '../lib/lifecycle.ts';
import { errText } from '../admin/AdminApp.tsx';
import { getPracticeApi, getStaffSideApi } from '../lib/env.ts';
import { SideGamesPanel } from '../side/SideGamesPanel.tsx';
import { PracticeSideStats } from '../side/PracticeSideStats.tsx';
import { useNotify } from '../lib/toast.tsx';
import { useClub } from './clubScope.tsx';
import { roundTally, type PracticeDetail, type PracticeRound, type RosterMember } from './practiceApi.ts';
import { groupProgress } from './practiceLabels.ts';
import { AttendancePicker, fmtDate } from './PracticesPanel.tsx';
import { RoundBuilder } from './RoundBuilder.tsx';

function TrapEntries({ detail, round, onSaved }: { detail: PracticeDetail; round: PracticeRound; onSaved: (msg: string) => void }) {
  const api = getPracticeApi();
  const handicap = round.gameType === 'trap_handicap';
  const shooters = detail.squads.flatMap((q) => q.shooters.map((s) => ({ ...s, group: q.number })));
  const entry = (shooterId: string) => detail.entries.find((e) => e.courseId === round.id && e.shooterId === shooterId);
  const save = async (shooterId: string, patch: { startPost?: number | null; yardage?: number | null }) => {
    const e = entry(shooterId);
    try {
      await api.setEntry({
        practiceId: detail.id,
        courseId: round.id,
        shooterId,
        startPost: patch.startPost !== undefined ? patch.startPost : e?.startPost ?? null,
        yardage: patch.yardage !== undefined ? patch.yardage : e?.yardage ?? null,
      });
      onSaved('Saved.');
    } catch (err) {
      onSaved(errText(err));
    }
  };
  return (
    <details>
      <summary className="lab muted" style={{ cursor: 'pointer' }}>Start posts{handicap ? ' and yardage' : ''}</summary>
      <table className="tbl">
        <thead><tr><th>Shooter</th><th>Group</th><th>Starts on post</th>{handicap && <th>Yardage</th>}</tr></thead>
        <tbody>
          {shooters.map((s) => (
            <tr key={s.id}>
              <td>{displayName(s)}</td>
              <td>{s.group}</td>
              <td>
                <select className="text tiny" aria-label={`${displayName(s)} start post`} value={entry(s.id)?.startPost ?? ''} onChange={(e) => void save(s.id, { startPost: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">–</option>
                  {[1, 2, 3, 4, 5].map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </td>
              {handicap && (
                <td>
                  <input
                    className="text tiny"
                    type="number"
                    min={16}
                    max={27}
                    step={0.5}
                    aria-label={`${displayName(s)} yardage`}
                    defaultValue={entry(s.id)?.yardage ?? ''}
                    onBlur={(e) => void save(s.id, { yardage: e.target.value ? Number(e.target.value) : null })}
                  />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

export function PracticePage({ practiceId }: { practiceId: string }) {
  const api = getPracticeApi();
  const { club, base } = useClub();
  const [detail, setDetail] = useState<PracticeDetail | null>(null);
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const setMsg = useNotify();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [late, setLate] = useState<Set<string>>(new Set());
  const [sideTick, setSideTick] = useState(0);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      const [d, r] = await Promise.all([api.loadPractice(practiceId), api.listRoster(club.id)]);
      if (d.orgId !== club.id) throw new Error(`That practice isn't one of ${club.name}'s.`);
      setDetail(d);
      setRoster(r);
      setLoadError(null);
    } catch (e) {
      setLoadError(errText(e));
    }
  }, [api, club, practiceId]);
  useEffect(() => void load(), [load]);
  const actions = useLifecycleActions('practice', api.lifecycle, load, () => navigate(base));

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      await load();
      setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    }
  };

  if (!detail) return loadError ? <div className="error" role="alert">{loadError}</div> : <p className="muted">Loading practice…</p>;

  const item: LifecycleItem = { id: detail.id, name: detail.name, archivedAt: detail.archivedAt, deletedAt: detail.deletedAt, status: detail.locked ? 'locked' : 'live' };
  const closed = lifecycleState(detail) !== 'active';
  const here = new Set(detail.squads.flatMap((q) => q.shooters.map((s) => s.memberId)));
  const notHere = roster.filter((m) => m.active && !here.has(m.id));
  const groupSize = Math.max(1, ...detail.squads.map((q) => q.shooters.length));

  return (
    <div className="stack">
      <div className="prow">
        <div>
          <span className="eyebrow">{fmtDate(detail.date)}</span>
          <h2 style={{ margin: 0 }}>{detail.name}{detail.venue ? ` · ${detail.venue}` : ''}</h2>
        </div>
        <Link className="btn btn-line btn-sm" to={base}>All practices</Link>
      </div>
      <LifecycleBanner kind="practice" item={item} actions={actions} />
      {!closed && detail.locked && (
        <div className="note lifecycle-locked">
          <span>This practice is locked, so its scores can't change.</span>
          <button type="button" className="btn btn-line btn-sm" onClick={() => void run(() => api.unlock(detail.id), 'Practice unlocked. Scores can change again.')}>Unlock</button>
        </div>
      )}
      <fieldset className="readonly-wrap" disabled={closed || detail.locked}>

      <div className="card stack">
        <div className="prow">
          <span className="eyebrow">Rounds</span>
          {!adding && <button className="btn btn-clay btn-sm" onClick={() => setAdding(true)}>+ Add a round</button>}
        </div>
        {detail.rounds.length === 0 && !adding && <p className="muted" style={{ margin: 0 }}>No rounds yet. Add one for each game you shoot today: as many as you like.</p>}
        {detail.rounds.map((r) => (
          <div className="stack" key={r.id} style={{ gap: 8, borderTop: '1px solid var(--row-line)', paddingTop: 10 }}>
            <div className="prow">
              <b>Round {r.no} · {gameType(r.gameType).name}</b>
              <button
                className="btn btn-line btn-sm"
                onClick={() => confirm(`Delete round ${r.no} and every score in it?`) && void run(() => api.deleteRound(r.id), `Round ${r.no} deleted.`)}
              >
                Delete
              </button>
            </div>
            {detail.squads.map((q) => {
              const ids = q.shooters.map((s) => s.id);
              const p = groupProgress(detail, r, ids);
              return (
                <div className="prow" key={q.id}>
                  <div>
                    <span className="lab">Group {q.number}</span>{' '}
                    <span className="progress">
                      {q.shooters.map((s) => {
                        const t = roundTally(r, s.id, detail.scores);
                        return `${displayName(s)} ${t.hits}/${t.scored}`;
                      }).join(' · ')}
                    </span>
                    <div className="progress"><b>{p.scored}</b> of {p.total} targets scored</div>
                  </div>
                  <Link className="btn btn-ink btn-sm" to={`${base}/p/${detail.id}/score/${r.id}/${q.id}`}>
                    {p.scored === 0 ? 'Score' : p.scored < p.total ? 'Keep scoring' : 'Review'}
                  </Link>
                </div>
              );
            })}
            {r.gameType.startsWith('trap_') && <TrapEntries detail={detail} round={r} onSaved={(t) => setMsg({ ok: t === 'Saved.', text: t })} />}
          </div>
        ))}
        {adding && (
          <RoundBuilder
            onCancel={() => setAdding(false)}
            onAdd={(layout) => run(async () => { await api.addRound(detail.id, layout); setAdding(false); }, `${gameType(layout.gameType).name} round added.`)}
          />
        )}
      </div>

      <div className="card stack">
        <span className="eyebrow">Groups</span>
        <div className="squads">
          {detail.squads.map((q) => (
            <div className="sq" key={q.id}>
              <div className="prow">
                <span className="lab">Group {q.number}</span>
                <button
                  className="btn btn-line btn-sm"
                  aria-label={`Remove group ${q.number}`}
                  onClick={() =>
                    confirm(`Remove group ${q.number} from this practice? Their scores from today go with it. They stay on the club roster.`) &&
                    void run(() => api.removeGroup(detail.id, q.id), `Group ${q.number} removed.`)
                  }
                >
                  Remove
                </button>
              </div>
              <ol>{q.shooters.map((s) => <li key={s.id}>{displayName({ ...s, isMinor: false })}</li>)}</ol>
            </div>
          ))}
        </div>
        {notHere.length > 0 && (
          <details>
            <summary className="lab muted" style={{ cursor: 'pointer' }}>Add late arrivals</summary>
            <div className="stack" style={{ marginTop: 8 }}>
              <AttendancePicker members={notHere} chosen={late} onChange={setLate} />
              <button
                className="btn btn-ink btn-sm"
                disabled={late.size === 0}
                onClick={() => void run(async () => { await api.addShooters(detail.id, [...late], groupSize); setLate(new Set()); }, 'Added to the practice.')}
              >
                Add {late.size || ''} to the practice
              </button>
            </div>
          </details>
        )}
      </div>

      <div className="card stack">
        <span className="eyebrow">Coach notes</span>
        <p className="muted small" style={{ margin: 0 }}>Parents see the note for their own shooter on the team site.</p>
        {detail.squads.flatMap((q) => q.shooters).filter((s) => s.memberId).map((s) => (
          <label className="field note-row" key={s.id}>
            <span>{displayName({ ...s, isMinor: false })}</span>
            <textarea
              className="text"
              rows={2}
              maxLength={1000}
              defaultValue={detail.notes[s.memberId!] ?? ''}
              onBlur={(e) => {
                if ((detail.notes[s.memberId!] ?? '') !== e.target.value.trim()) void run(() => api.saveNote(detail.id, s.memberId!, e.target.value), 'Note saved.');
              }}
            />
          </label>
        ))}
      </div>
      </fieldset>
      <SideGamesPanel api={getStaffSideApi()} eventId={detail.id} readOnly={closed} onChange={() => setSideTick((n) => n + 1)} />
      <PracticeSideStats api={getStaffSideApi()} club={club.slug} practiceId={detail.id} refreshKey={sideTick} />
      <LifecycleCard kind="practice" item={item} actions={actions} />
    </div>
  );
}
