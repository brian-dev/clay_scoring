import { displayName } from '@slayin/core';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { PairButtons } from '../components/PairButtons.tsx';
import type { SquadInfo } from '../lib/api.ts';
import type { Outbox } from '../lib/outbox.ts';
import { clearScoring, deviceId, loadScoring, markSquadDone, saveScoring } from '../lib/session.ts';
import {
  cellIndex,
  cells,
  initialState,
  isComplete,
  isPairTurn,
  lastMisses,
  malfunction,
  markFor,
  nextUnscored,
  pairLabel,
  select,
  shooterGroups,
  tagMiss,
  tallies,
  tap,
  tapPair,
  targetLabel,
  undo,
  type Mark,
  type ScoringState,
  type StationInfo,
} from './stationScoring.ts';

type Phase = 'scoring' | 'confirm' | 'dispute';

const MISS_TAGS = [
  ['behind', 'Behind'],
  ['ahead', 'Ahead'],
  ['over', 'Over'],
  ['under', 'Under'],
] as const;

/** Practice mode: signed-in coach, no confirming or disputes, optional miss tags. */
export interface PracticeMode {
  /** Shown above the shooter's name, e.g. "Group 1 · Round 2 · Trap singles". */
  title: string;
  /** Label for a target, e.g. "Post 3 · Shot 2" or "High house". */
  labelFor: (shooterIndex: number, targetNo: number) => string;
  /** Scores already on the server (another phone, or an earlier visit), keyed `${shooterId}:${targetNo}`. */
  initialMarks: Record<string, Mark>;
  doneLabel: string;
  onDone: () => void;
}

export function ScoringScreen({
  station,
  squad,
  outbox,
  onQueued,
  onExit,
  practice,
}: {
  station: StationInfo;
  squad: SquadInfo;
  outbox: Outbox;
  onQueued: () => void;
  onExit: (message: string) => void;
  practice?: PracticeMode;
}) {
  const [state, setState] = useState<ScoringState>(() => {
    // Trap-style games always rotate the whole squad. Otherwise the squad card carries the event's
    // current turn order; a squad already in progress keeps its own.
    const fresh = station.squadRotation ? 'squad-rotation' : squad.turnOrder ?? station.turnOrder ?? 'one-at-a-time';
    const saved = loadScoring(station.id, squad.id);
    if (!saved) {
      const start = initialState(station.id, squad.id, squad.isPractice ? 'practice' : 'official', fresh, squad.scoreRound);
      if (!practice) return start;
      const withServer = { ...start, marks: { ...practice.initialMarks } };
      const first = nextUnscored(withServer, cells(squad.shooters, station, fresh));
      return first === -1 ? withServer : { ...withServer, cursor: first };
    }
    const { fix: _fix, ...kept } = saved;
    const resumed: ScoringState = { ...kept, turnOrder: saved.turnOrder ?? fresh };
    // Resume at the first target still to score.
    const first = nextUnscored(resumed, cells(squad.shooters, station, resumed.turnOrder));
    return first === -1 ? resumed : { ...resumed, cursor: first };
  });
  const order = state.turnOrder ?? 'one-at-a-time';
  const alternating = order === 'alternating-pairs';
  const rotation = order === 'squad-rotation';
  const all = useMemo(() => cells(squad.shooters, station, order), [squad, station, order]);
  const where = useMemo(() => cellIndex(all), [all]);
  const groups = useMemo(() => shooterGroups(squad.shooters.length, order), [squad, order]);
  const [phase, setPhase] = useState<Phase>('scoring');
  const [disputeShooter, setDisputeShooter] = useState<string>('');
  const [disputeNote, setDisputeNote] = useState('');

  useEffect(() => saveScoring(state), [state]);

  // Everything is scored, and nobody is fixing anything.
  const complete = isComplete(state, all) && !state.fix;
  const pairTurn = isPairTurn(state, all, station);
  const current = all[state.cursor]!;
  const shooter = squad.shooters[current.shooterIndex]!;
  const group = groups[current.group]!;
  // In alternating mode, name who shoots after this turn so the scorer can see the hand-off coming.
  const upNext = (() => {
    if ((!alternating && !rotation) || complete) return null;
    const next = all.slice(state.cursor + 1).find((c) => c.shooterIndex !== current.shooterIndex && !markFor(state, c.shooterId, c.targetNo));
    return next ? squad.shooters[next.shooterIndex]! : null;
  })();
  const totals = tallies(state, squad.shooters, station.targetCount);
  const name = (id: string) => {
    const s = squad.shooters.find((x) => x.id === id)!;
    return displayName(s);
  };

  const ctx = () => ({ deviceId: deviceId(), newId: () => crypto.randomUUID() });
  const record = async (result: 'hit' | 'miss') => {
    const out = tap(state, all, result, ctx());
    setState(out.state);
    await outbox.add({ kind: 'tap', payload: out.payload });
    onQueued();
    if (navigator.vibrate) navigator.vibrate(30);
  };
  const recordPair = async (first: 'hit' | 'miss', second: 'hit' | 'miss') => {
    const out = tapPair(state, all, [first, second], ctx());
    setState(out.state);
    for (const payload of out.payloads) await outbox.add({ kind: 'tap', payload });
    onQueued();
    if (navigator.vibrate) navigator.vibrate(30);
  };
  const tagLast = async (tag: (typeof MISS_TAGS)[number][0], targetNo: number) => {
    const out = tagMiss(state, tag, ctx(), targetNo);
    if (!out) return;
    setState(out.state);
    await outbox.add({ kind: 'tap', payload: out.payload });
    onQueued();
  };
  const logMalfunction = async () => {
    const out = malfunction(state, all, ctx());
    setState(out.state);
    await outbox.add({ kind: 'tap', payload: out.payload });
    onQueued();
  };
  const missed = practice ? lastMisses(state) : [];
  const label = (shooterIndex: number, targetNo: number) =>
    practice ? practice.labelFor(shooterIndex, targetNo) : targetLabel(station, targetNo);
  const nowLabel = !pairTurn ? label(current.shooterIndex, current.targetNo)
    : practice ? `${practice.labelFor(current.shooterIndex, current.targetNo).replace(/ · 1st$/, '')} · both targets`
    : pairLabel(station, current.targetNo);

  const finish = (message: string) => {
    if (!squad.isPractice) markSquadDone(station.id, squad.id);
    clearScoring(station.id, squad.id);
    onExit(message);
  };

  if (phase === 'confirm' && practice) {
    return (
      <div className="card stack">
        <span className="eyebrow">{practice.title}</span>
        <h2>{station.gameName ? `${station.gameName} · ` : ''}{station.name || `Station ${station.number}`} done</h2>
        <div className="totals">
          {squad.shooters.map((s, i) => (
            <div className="row" key={s.id}>
              <span style={{ fontWeight: 600 }}>{displayName(s)}</span>
              <span>
                <span className="big">{totals[i]!.hits}</span>
                <span className="muted"> / {station.targetCount}</span>
              </span>
            </div>
          ))}
        </div>
        <button className="btn btn-clay btn-block" onClick={practice.onDone}>{practice.doneLabel}</button>
        <button className="btn btn-line btn-block" onClick={() => setPhase('scoring')}>Back to fix a target</button>
      </div>
    );
  }

  if (phase === 'confirm') {
    return (
      <div className="card stack">
        <span className="eyebrow">Squad {squad.number} · Station {station.number}</span>
        <h2>Check the totals</h2>
        <p className="muted" style={{ margin: 0 }}>Show the squad this screen. The squad leader confirms, or asks for a referee.</p>
        <div className="totals">
          {squad.shooters.map((s, i) => (
            <div className="row" key={s.id}>
              <span style={{ fontWeight: 600 }}>{displayName(s)}</span>
              <span>
                <span className="big">{totals[i]!.hits}</span>
                <span className="muted"> / {station.targetCount}</span>
              </span>
            </div>
          ))}
        </div>
        <button
          className="btn btn-clay btn-block"
          onClick={async () => {
            await outbox.add({ kind: 'confirm', payload: { squad_id: squad.id, station_id: station.id } });
            onQueued();
            finish(squad.isPractice ? 'Practice squad done. Nothing was counted.' : `Squad ${squad.number} confirmed. Ready for the next squad.`);
          }}
        >
          Squad confirms
        </button>
        <button className="btn btn-line btn-block" onClick={() => setPhase('dispute')}>Dispute a score</button>
        <button className="btn btn-line btn-block" onClick={() => setPhase('scoring')}>Back to fix a target</button>
      </div>
    );
  }

  if (phase === 'dispute') {
    return (
      <form
        className="card stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!disputeShooter) return;
          await outbox.add({
            kind: 'dispute',
            payload: { squad_id: squad.id, station_id: station.id, shooter_id: disputeShooter, note: disputeNote.trim() },
          });
          onQueued();
          finish(`Referee called for ${name(disputeShooter)}. Squad ${squad.number} can move on.`);
        }}
      >
        <span className="eyebrow">Call a referee</span>
        <h2>Which shooter?</h2>
        {squad.shooters.map((s) => (
          <label key={s.id} className="card" style={{ display: 'flex', gap: 10, alignItems: 'center', padding: 12 }}>
            <input type="radio" name="sh" value={s.id} checked={disputeShooter === s.id} onChange={() => setDisputeShooter(s.id)} />
            <span>{displayName(s)}</span>
          </label>
        ))}
        <label className="field">
          <span>What's the disagreement? (optional)</span>
          <input className="text" value={disputeNote} onChange={(e) => setDisputeNote(e.target.value)} placeholder="Target 3 broke" />
        </label>
        <button className="btn btn-clay btn-block" disabled={!disputeShooter}>Call referee</button>
        <button type="button" className="btn btn-line btn-block" onClick={() => setPhase('confirm')}>Cancel</button>
      </form>
    );
  }

  return (
    <div className="stack">
      <div className="card stack">
        <div className="score-head">
          <span className="eyebrow">{practice ? practice.title : `Squad ${squad.number}${squad.isPractice ? ' · Practice' : ''}`}</span>
          <span className="lab muted">
            {alternating
              ? group.length > 1
                ? `Pair ${current.group + 1} of ${groups.length}`
                : `Shooting alone · ${current.group + 1} of ${groups.length}`
              : `Shooter ${current.shooterIndex + 1} of ${squad.shooters.length}`}
          </span>
        </div>
        {complete ? (
          <>
            <p className="shooter-name">All targets scored</p>
            <button className="btn btn-clay btn-block" onClick={() => setPhase('confirm')}>{practice ? 'Station totals' : 'Show totals to the squad'}</button>
          </>
        ) : (
          <>
            <p className="shooter-name">{displayName(shooter)}</p>
            <p className="target-label">{nowLabel}</p>
            {upNext && <p className="up-next">Next turn: {displayName(upNext)}</p>}
            {pairTurn ? (
              <PairButtons onScore={(a, b) => void recordPair(a, b)} />
            ) : (
              <div className="hm">
                <button className="hit" onClick={() => void record('hit')}>HIT</button>
                <button className="miss" onClick={() => void record('miss')}>MISS</button>
              </div>
            )}
            {practice && (
              <button className="btn btn-line btn-sm" onClick={() => void logMalfunction()}>
                Gun or ammo problem · throw again{state.malfunctions ? ` (${state.malfunctions} logged)` : ''}
              </button>
            )}
          </>
        )}
        {missed.map((m) => {
          const who = displayName(squad.shooters.find((x) => x.id === m.shooterId)!);
          const which = label(squad.shooters.findIndex((x) => x.id === m.shooterId), m.targetNo);
          return (
          <div key={`${m.shooterId}:${m.targetNo}`} className="miss-tags" role="group" aria-label={`Why did ${who} miss${missed.length > 1 ? ` ${which}` : ''}? (optional)`}>
            <span className="lab muted">Why the miss? {who} · {which}</span>
            <div className="chips">
              {MISS_TAGS.map(([tag, text]) => (
                <button key={tag} className="chip" aria-pressed={m.mark.tag === tag} onClick={() => void tagLast(tag, m.targetNo)}>{text}</button>
              ))}
            </div>
          </div>
          );
        })}
        <button className="btn btn-line btn-sm" onClick={() => setState(undo(state, all, station))} disabled={Object.keys(state.marks).length === 0 || (state.fix === 'turn' && state.cursor === 0)}>
          ↶ Undo last tap
        </button>
      </div>

      <div className="card grid" aria-label="Scores at this station">
        {squad.shooters.map((s, si) => {
          const gi = groups.findIndex((g) => g[0] === si);
          const rowCls = ['row', si === current.shooterIndex && !complete ? 'current' : '', alternating && group.includes(si) && !complete ? 'on-stand' : '']
            .filter(Boolean)
            .join(' ');
          return (
            <Fragment key={s.id}>
              {alternating && gi >= 0 && <span className="pair-lab">{groups[gi]!.length > 1 ? `Pair ${gi + 1}` : 'Shoots alone'}</span>}
              <div className={rowCls}>
                <div className="stack" style={{ gap: 4 }}>
                  <span className="nm">{displayName(s)}</span>
                  <div className="dots">
                    {Array.from({ length: station.targetCount }, (_, t) => {
                      const idx = where.get(`${s.id}:${t + 1}`) ?? 0;
                      const m = markFor(state, s.id, t + 1);
                      const cls = ['dot', m?.result ?? '', idx === state.cursor && !complete ? 'cursor' : ''].join(' ');
                      return (
                        <button
                          key={t}
                          className={cls}
                          aria-label={`${displayName(s)} target ${t + 1}: ${m?.result ?? 'not scored'}${m?.tag ? `, ${m.tag}` : ''}`}
                          onClick={() => setState(select(state, all, idx))}
                        >
                          {t + 1}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <span />
                <span className="tally">{totals[si]!.hits}</span>
              </div>
            </Fragment>
          );
        })}
        <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>Tap any numbered dot to re-score that target.</p>
      </div>

      <button
        className="btn btn-line btn-sm"
        onClick={() => {
          if (practice) onExit('Scores so far are saved.');
          else if (confirm('Leave this squad? Scores already tapped stay saved.')) onExit('Left the squad without confirming.');
        }}
      >
        {practice ? 'Back to the practice' : 'Leave squad'}
      </button>
    </div>
  );
}
