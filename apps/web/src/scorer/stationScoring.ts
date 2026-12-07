import type { Result, TapKind, TapPayload } from '../lib/outbox.ts';

/**
 * Pure state for scoring one squad at one station.
 *
 * The event decides the turn order:
 * - one-at-a-time: each shooter shoots the whole station, so the order is
 *   shooter 1 targets 1..n, then shooter 2 targets 1..n, and so on.
 * - alternating-pairs: neighbours in the shooting order pair up (1 & 2, 3 & 4, ...)
 *   and take turns on each presentation: A pair 1, B pair 1, A pair 2, B pair 2...
 *   With an odd number of shooters, the last one shoots the station alone.
 *
 * Either way every target is still recorded against its shooter and target number,
 * so only the order the scorer is walked through changes.
 */

export type TurnOrder = 'one-at-a-time' | 'alternating-pairs';

export interface RosterShooter {
  id: string;
  firstName: string;
  lastName: string;
  isMinor: boolean;
}

export interface Presentation {
  ord: number;
  kind: 'single' | 'report_pair' | 'true_pair' | 'following_pair';
  target_count: number;
}

export interface StationInfo {
  id: string;
  number: number;
  name: string;
  targetCount: number;
  presentations: Presentation[];
  /** Set by the event; missing means one-at-a-time. */
  turnOrder?: TurnOrder;
}

export interface Cell {
  shooterIndex: number;
  shooterId: string;
  targetNo: number;
  /** Which group shoots together: a pair in alternating mode, or one shooter. */
  group: number;
}

export interface Mark {
  tapId: string;
  result: Result;
}

export interface ScoringState {
  stationId: string;
  squadId: string;
  kind: TapKind;
  /** Fixed when the squad starts, so a setting change never reshuffles a squad mid-station. */
  turnOrder?: TurnOrder;
  /** The event's scoring round when the squad started; stamped on every tap. */
  round?: number;
  /** `${shooterId}:${targetNo}` -> latest mark */
  marks: Record<string, Mark>;
  /** Index into cells() of the target being scored now. */
  cursor: number;
}

const key = (shooterId: string, targetNo: number) => `${shooterId}:${targetNo}`;

type Layout = Pick<StationInfo, 'targetCount' | 'presentations'>;

/**
 * One shooter's turn covers one presentation (a single or a pair), as [first, last]
 * target numbers. If the presentations don't add up to the station's targets, turns
 * fall back to pairs of targets.
 */
export function turnRanges(station: Layout): [number, number][] {
  const ps = [...station.presentations].sort((a, b) => a.ord - b.ord);
  const sum = ps.reduce((n, p) => n + p.target_count, 0);
  const sizes = ps.length && sum === station.targetCount && ps.every((p) => p.target_count > 0)
    ? ps.map((p) => p.target_count)
    : Array.from({ length: Math.ceil(station.targetCount / 2) }, (_, i) => Math.min(2, station.targetCount - i * 2));
  const out: [number, number][] = [];
  let start = 1;
  for (const size of sizes) {
    out.push([start, start + size - 1]);
    start += size;
  }
  return out;
}

/** Roster positions grouped by who shoots together: pairs when alternating, else one each. */
export function shooterGroups(count: number, order: TurnOrder = 'one-at-a-time'): number[][] {
  const size = order === 'alternating-pairs' ? 2 : 1;
  const out: number[][] = [];
  for (let i = 0; i < count; i += size) out.push(Array.from({ length: Math.min(size, count - i) }, (_, k) => i + k));
  return out;
}

/** Every target at the station, in the order the scorer records them. */
export function cells(roster: readonly RosterShooter[], station: number | Layout, order: TurnOrder = 'one-at-a-time'): Cell[] {
  const layout: Layout = typeof station === 'number' ? { targetCount: station, presentations: [] } : station;
  const ranges = order === 'alternating-pairs' ? turnRanges(layout) : [[1, layout.targetCount] as [number, number]];
  const out: Cell[] = [];
  shooterGroups(roster.length, order).forEach((members, group) => {
    for (const [first, last] of ranges) {
      for (const shooterIndex of members) {
        for (let t = first; t <= last; t++) out.push({ shooterIndex, shooterId: roster[shooterIndex]!.id, targetNo: t, group });
      }
    }
  });
  return out;
}

/** Position in cells() of each shooter's target, for jumping to a dot. */
export function cellIndex(all: readonly Cell[]): Map<string, number> {
  return new Map(all.map((c, i) => [key(c.shooterId, c.targetNo), i]));
}

export function initialState(
  stationId: string,
  squadId: string,
  kind: TapKind = 'official',
  turnOrder: TurnOrder = 'one-at-a-time',
  round?: number,
): ScoringState {
  return { stationId, squadId, kind, turnOrder, ...(round ? { round } : {}), marks: {}, cursor: 0 };
}

export const markFor = (state: ScoringState, shooterId: string, targetNo: number): Mark | undefined =>
  state.marks[key(shooterId, targetNo)];

/** First unscored cell at or after `from`, wrapping around; -1 when everything is scored. */
export function nextUnscored(state: ScoringState, all: readonly Cell[], from = 0): number {
  for (let k = 0; k < all.length; k++) {
    const i = (from + k) % all.length;
    const c = all[i]!;
    if (!state.marks[key(c.shooterId, c.targetNo)]) return i;
  }
  return -1;
}

export const isComplete = (state: ScoringState, all: readonly Cell[]): boolean => nextUnscored(state, all) === -1;

export interface TapOutcome {
  state: ScoringState;
  payload: TapPayload;
}

/**
 * Record HIT or MISS at the cursor. Re-scoring a target supersedes its earlier tap,
 * so the server keeps the history and counts only the latest.
 */
export function tap(
  state: ScoringState,
  all: readonly Cell[],
  result: Result,
  ctx: { deviceId: string; newId: () => string; now?: () => Date },
): TapOutcome {
  const cell = all[state.cursor];
  if (!cell) throw new Error('Nothing left to score at this station.');
  const k = key(cell.shooterId, cell.targetNo);
  const previous = state.marks[k];
  const id = ctx.newId();
  const payload: TapPayload = {
    id,
    shooter_id: cell.shooterId,
    station_id: state.stationId,
    squad_id: state.squadId,
    target_no: cell.targetNo,
    result,
    kind: state.kind,
    device_id: ctx.deviceId,
    device_ts: (ctx.now?.() ?? new Date()).toISOString(),
    ...(previous ? { supersedes_id: previous.tapId } : {}),
    ...(state.round ? { round: state.round } : {}),
  };
  const marks = { ...state.marks, [k]: { tapId: id, result } };
  const next = { ...state, marks };
  const after = nextUnscored(next, all, state.cursor + 1);
  return { state: { ...next, cursor: after === -1 ? state.cursor : after }, payload };
}

/** Step back to the previous target so the next tap re-scores it. */
export function undo(state: ScoringState): ScoringState {
  return { ...state, cursor: Math.max(0, state.cursor - 1) };
}

/** Jump to any target (e.g. the scorer taps a dot to fix it). */
export function select(state: ScoringState, all: readonly Cell[], index: number): ScoringState {
  if (index < 0 || index >= all.length) return state;
  return { ...state, cursor: index };
}

export interface ShooterTally {
  shooterId: string;
  hits: number;
  scored: number;
}

export function tallies(state: ScoringState, roster: readonly RosterShooter[], targetCount: number): ShooterTally[] {
  return roster.map((s) => {
    let hits = 0;
    let scored = 0;
    for (let t = 1; t <= targetCount; t++) {
      const m = state.marks[key(s.id, t)];
      if (m) {
        scored++;
        if (m.result === 'hit') hits++;
      }
    }
    return { shooterId: s.id, hits, scored };
  });
}

/** "Report pair 2 · Target 1 of 2" for a target number, using the station's presentations. */
export function targetLabel(station: Pick<StationInfo, 'presentations' | 'targetCount'>, targetNo: number): string {
  const names: Record<Presentation['kind'], string> = {
    single: 'Single',
    report_pair: 'Report pair',
    true_pair: 'True pair',
    following_pair: 'Following pair',
  };
  let start = 1;
  for (const p of [...station.presentations].sort((a, b) => a.ord - b.ord)) {
    const end = start + p.target_count - 1;
    if (targetNo >= start && targetNo <= end) {
      const within = targetNo - start + 1;
      return p.target_count > 1
        ? `${names[p.kind]} ${p.ord} · Target ${within} of ${p.target_count}`
        : `${names[p.kind]} ${p.ord}`;
    }
    start = end + 1;
  }
  return `Target ${targetNo} of ${station.targetCount}`;
}
