// GENERATED from packages/core/src by scripts/sync-core.mjs. Do not edit here.
import { targetKey } from './scoring.ts';
import type { Game, Result, ScoreRecord, Station } from './types.ts';

/**
 * 5-Stand (and Compak) scored by one person: a whole round at a time.
 *
 * Up to five shooters stand on five stands in a row, one each. Every stand has its own menu
 * (a single, then two pairs). When everyone has shot their stand's menu the line rotates: each
 * shooter moves one stand to the right, and the one on the last stand walks back to the first.
 * After five rotations everyone has shot all five menus: 25 targets.
 *
 * The squad leader, who started on the lowest stand, shoots first in every rotation, so the
 * shooting order never changes; only the stands do.
 */

/** turns: one presentation each down the line, then the next. stand: each shooter shoots their whole menu. */
export type LineOrder = 'turns' | 'stand';
/** any: any registered shooters. squads: an event squad at a time. */
export type LinePick = 'any' | 'squads';

export interface LineStand {
  id: string;
  name: string;
  targetCount: number;
  /** How many targets each presentation throws, in order: [1, 2, 2]. */
  turns: number[];
}

export interface LineShooter {
  id: string;
  /** The stand they start on, from 1. */
  stand: number;
  /** Stopped before the end: the rest stays unscored and nobody waits for them. */
  left?: boolean;
  /** stand id -> one letter per target: H broken, M lost, - not thrown yet. */
  marks: Record<string, string>;
}

export interface LineTurn {
  /** From 0. */
  rotation: number;
  /** Position in the shooters list. */
  shooter: number;
  /** The stand they are on, from 0. */
  stand: number;
  /** Which presentation of the stand's menu, from 0. */
  turn: number;
  /** First target number and how many. */
  first: number;
  count: number;
}

/** The stand (from 0) a shooter is on in a rotation (from 0). */
export const standAt = (startStand: number, rotation: number, stands: number): number => (startStand - 1 + rotation) % stands;

const blank = (n: number) => '-'.repeat(n);
export const standMarks = (s: LineShooter, stand: LineStand): string => {
  const m = s.marks[stand.id] ?? '';
  return m.length === stand.targetCount ? m : blank(stand.targetCount);
};

/** Every turn of the round, in shooting order. */
export function lineTurns(stands: readonly LineStand[], shooters: readonly Pick<LineShooter, 'stand'>[], order: LineOrder): LineTurn[] {
  const out: LineTurn[] = [];
  const line = shooters.map((s, i) => ({ i, start: s.stand })).sort((a, b) => a.start - b.start);
  const most = Math.max(0, ...stands.map((s) => s.turns.length));
  for (let rotation = 0; rotation < stands.length; rotation++) {
    const push = (who: { i: number; start: number }, turn: number) => {
      const stand = standAt(who.start, rotation, stands.length);
      const sizes = stands[stand]!.turns;
      if (turn >= sizes.length) return;
      const first = 1 + sizes.slice(0, turn).reduce((a, b) => a + b, 0);
      out.push({ rotation, shooter: who.i, stand, turn, first, count: sizes[turn]! });
    };
    if (order === 'turns') for (let t = 0; t < most; t++) for (const who of line) push(who, t);
    else for (const who of line) for (let t = 0; t < stands[standAt(who.start, rotation, stands.length)]!.turns.length; t++) push(who, t);
  }
  return out;
}

/** The marks for one turn, e.g. "HM"; contains "-" while it still needs a score. */
export function turnMarks(t: LineTurn, stands: readonly LineStand[], shooters: readonly LineShooter[]): string {
  return standMarks(shooters[t.shooter]!, stands[t.stand]!).slice(t.first - 1, t.first - 1 + t.count);
}

/** Index of the next turn that needs a score (people who left are passed over); -1 when the round is done. */
export function nextTurn(turns: readonly LineTurn[], stands: readonly LineStand[], shooters: readonly LineShooter[], from = 0): number {
  for (let k = 0; k < turns.length; k++) {
    const i = (from + k) % turns.length;
    const t = turns[i]!;
    if (!shooters[t.shooter]!.left && turnMarks(t, stands, shooters).includes('-')) return i;
  }
  return -1;
}

/** Writes marks (e.g. "HM") for one shooter at one stand, starting at a target number. */
export function setMarks(shooters: readonly LineShooter[], index: number, stand: LineStand, first: number, value: string): LineShooter[] {
  return shooters.map((s, i) => {
    if (i !== index) return s;
    const m = standMarks(s, stand);
    return { ...s, marks: { ...s.marks, [stand.id]: m.slice(0, first - 1) + value + m.slice(first - 1 + value.length) } };
  });
}

export const lineHits = (s: LineShooter): number => Object.values(s.marks).reduce((n, m) => n + [...m].filter((c) => c === 'H').length, 0);
export const lineThrown = (s: LineShooter): number => Object.values(s.marks).reduce((n, m) => n + [...m].filter((c) => c !== '-').length, 0);

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export interface LineRound {
  id: string;
  gameId: string;
  status: 'running' | 'final' | 'void';
  startedAt: string;
  shooters: LineShooter[];
}

/**
 * The round that counts for a shooter in a game: their best when they may shoot again, otherwise the
 * first one that was confirmed (or the first started, while none is).
 */
export function countingRound(rounds: readonly LineRound[], shooterId: string, reentry: boolean): LineRound | null {
  const mine = rounds
    .filter((r) => r.status !== 'void' && r.shooters.some((s) => s.id === shooterId))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
  if (!mine.length) return null;
  if (!reentry) return mine.find((r) => r.status === 'final') ?? mine[0]!;
  const hits = (r: LineRound) => lineHits(r.shooters.find((s) => s.id === shooterId)!);
  return mine.reduce((best, r) => (hits(r) > hits(best) ? r : best));
}

/** How many rounds each shooter has finished in each one-scorer game, keyed `${gameId}|${shooterId}`. */
export function roundCounts(rounds: readonly LineRound[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rounds) {
    if (r.status !== 'final') continue;
    for (const s of r.shooters) out.set(`${r.gameId}|${s.id}`, (out.get(`${r.gameId}|${s.id}`) ?? 0) + 1);
  }
  return out;
}

/**
 * Turns the rounds that count into ordinary score records, so every ranking treats them like any
 * other score. For a shooter with a round, any targets scored stand by stand in that game are dropped.
 */
export function mergeLineRounds(scores: readonly ScoreRecord[], rounds: readonly LineRound[], games: readonly Game[], stations: readonly Station[]): ScoreRecord[] {
  const added: ScoreRecord[] = [];
  const replaced = new Set<string>();
  for (const game of games) {
    const inGame = rounds.filter((r) => r.gameId === game.id);
    const stands = stations.filter((s) => s.gameId === game.id);
    for (const shooterId of new Set(inGame.flatMap((r) => r.shooters.map((s) => s.id)))) {
      const round = countingRound(inGame, shooterId, game.reentry === true);
      if (!round) continue;
      const shooter = round.shooters.find((s) => s.id === shooterId)!;
      for (const st of stands) {
        for (let t = 1; t <= st.targetCount; t++) {
          replaced.add(targetKey(shooterId, st.id, t));
          const mark = (shooter.marks[st.id] ?? '')[t - 1];
          if (mark !== 'H' && mark !== 'M') continue;
          const result: Result = mark === 'H' ? 'hit' : 'miss';
          added.push({ id: `${round.id}:${shooterId}:${st.id}:${t}`, shooterId, stationId: st.id, targetNo: t, result, kind: 'official', serverTs: round.startedAt, supersedesId: null });
        }
      }
    }
  }
  return [...scores.filter((s) => !replaced.has(targetKey(s.shooterId, s.stationId, s.targetNo))), ...added];
}
