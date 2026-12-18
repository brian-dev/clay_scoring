import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errText } from '../admin/AdminApp.tsx';
import { SyncBadge } from '../components/SyncBadge.tsx';
import type { SquadInfo } from '../lib/api.ts';
import { getPracticeApi, isDemo } from '../lib/env.ts';
import { Outbox } from '../lib/outbox.ts';
import { loadScoring } from '../lib/session.ts';
import { Syncer, type SyncStatus } from '../lib/sync.ts';
import { RejectedList } from '../scorer/RejectedList.tsx';
import { ScoringScreen } from '../scorer/ScoringScreen.tsx';
import type { StationInfo } from '../scorer/stationScoring.ts';
import { useClub } from './clubScope.tsx';
import type { PracticeDetail } from './practiceApi.ts';
import { groupProgress, marksFor, practiceTargetLabel, scoringTitle } from './practiceLabels.ts';

// Coaches' taps queue on the phone and sync in the background, like event scoring.
let coach: { outbox: Outbox; syncer: Syncer } | null = null;
function coachSync() {
  if (!coach) {
    const outbox = new Outbox(isDemo ? 'clay-scoring-coach-demo' : 'clay-scoring-coach');
    coach = { outbox, syncer: new Syncer(outbox, getPracticeApi().transport) };
  }
  return coach;
}

export function RoundScoring({ practiceId, roundId, squadId }: { practiceId: string; roundId: string; squadId: string }) {
  const api = getPracticeApi();
  const { club, base } = useClub();
  const navigate = useNavigate();
  const { outbox, syncer } = coachSync();
  const [detail, setDetail] = useState<PracticeDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState<number | null>(null);
  const [status, setStatus] = useState<SyncStatus>({ pending: 0, rejected: 0, syncing: false, lastSuccessAt: null, lastError: null });
  const [problems, setProblems] = useState(false);

  useEffect(() => {
    syncer.start();
    return syncer.onStatus(setStatus);
  }, [syncer]);
  useEffect(() => {
    api.loadPractice(practiceId).then(
      (d) => (d.orgId === club.id ? setDetail(d) : setError(`That practice isn't one of ${club.name}'s.`)),
      (e) => setError(errText(e)),
    );
  }, [api, club, practiceId]);

  const round = detail?.rounds.find((r) => r.id === roundId);
  const squad = detail?.squads.find((q) => q.id === squadId);

  // Start at the first station this group hasn't finished.
  useEffect(() => {
    if (!detail || !round || !squad || index !== null) return;
    const p = groupProgress(detail, round, squad.shooters.map((s) => s.id));
    const first = p.stations.findIndex((s) => s.scored < s.total);
    setIndex(first === -1 ? 0 : first);
  }, [detail, round, squad, index]);

  const squadInfo = useMemo<SquadInfo | null>(
    () => (squad && round ? { id: squad.id, number: squad.number, isPractice: false, shooters: squad.shooters, turnOrder: round.turnOrder } : null),
    [squad, round],
  );

  if (error) return <div className="error" role="alert">{error}</div>;
  if (!detail || index === null) return <p className="muted">Loading…</p>;
  if (!round || !squad || !squadInfo) return <div className="error" role="alert">That round or group is no longer part of this practice.</div>;
  if (detail.locked || detail.archivedAt || detail.deletedAt) {
    return (
      <div className="stack">
        <div className="note">This practice is {detail.deletedAt ? 'in Trash' : detail.archivedAt ? 'archived' : 'locked'}, so its scores can't change.</div>
        <Link className="btn btn-line btn-sm" to={`${base}/p/${practiceId}`}>← Practice</Link>
      </div>
    );
  }

  const st = round.stations[index]!;
  const station: StationInfo = { id: st.id, number: st.number, name: st.name, targetCount: st.targetCount, presentations: st.presentations, turnOrder: round.turnOrder };
  const startPost = (shooterId: string) => detail.entries.find((e) => e.courseId === round.id && e.shooterId === shooterId)?.startPost ?? null;
  const last = index === round.stations.length - 1;
  const back = `${base}/p/${practiceId}`;
  const ids = squad.shooters.map((s) => s.id);

  return (
    <div className="stack">
      <div className="prow">
        <Link className="btn btn-line btn-sm" to={back}>← Practice</Link>
        <button style={{ background: 'none', border: 'none', padding: 0 }} onClick={() => setProblems((v) => !v)} aria-label="Sync status">
          <SyncBadge status={status} />
        </button>
      </div>
      {problems && <RejectedList outbox={outbox} onClose={() => setProblems(false)} />}
      <nav className="stepper" aria-label="Stations">
        {round.stations.map((s, i) => {
          const local = loadScoring(s.id, squad.id);
          const scored = Object.keys(local?.marks ?? marksFor(detail, ids, s)).length;
          const done = scored >= s.targetCount * ids.length;
          return (
            <button key={s.id} className={[i === index ? 'on' : '', done ? 'done' : ''].join(' ')} aria-current={i === index ? 'step' : undefined} onClick={() => setIndex(i)} title={s.name}>
              {s.number}
            </button>
          );
        })}
      </nav>
      <ScoringScreen
        key={`${st.id}-${squad.id}`}
        station={station}
        squad={squadInfo}
        outbox={outbox}
        onQueued={() => syncer.kick()}
        onExit={() => navigate(back)}
        practice={{
          title: scoringTitle(squad.number, round, st),
          labelFor: (shooterIndex, targetNo) => practiceTargetLabel(round, st, targetNo, startPost(squad.shooters[shooterIndex]!.id)),
          initialMarks: marksFor(detail, ids, st),
          doneLabel: last ? 'Round done · back to the practice' : `Next: ${round.stations[index + 1]!.name}`,
          onDone: () => (last ? navigate(back) : setIndex(index + 1)),
        }}
      />
    </div>
  );
}
