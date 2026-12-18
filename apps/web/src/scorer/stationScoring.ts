import type { MissTag, Result, TapKind, TapPayload } from '../lib/outbox.ts';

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
 * - squad-rotation (practice trap and 5-Stand): the whole squad takes turns down the line,
 *   one presentation each: everyone's shot 1, then everyone's shot 2, and so on.
 *
 * Either way every target is still recorded against its shooter and target number,
 * so only the order the scorer is walked through changes.
 */

export type TurnOrder = 'one-at-a-time' | 'alternating-pairs' | 'squad-rotation';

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
  /** True when the station's game always rotates the whole squad (trap, 5-Stand, Whizbang, Compak). */
  squadRotation?: boolean;
  /** What each target is (e.g. "High house", "Pair 2 · 1st"), from the game template. */
  targetLabels?: string[];
  /** The game this station belongs to, in events with several games. */
  gameName?: string;
  /** Set when this is a stand of a game one person scores as whole rounds (5-Stand): that game's id. */
  lineGameId?: string;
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
  /** Why it was missed, when the scorer said. */
  tag?: Exclude<MissTag, 'malfunction'>;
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
  /** Key of the most recent HIT/MISS, so a miss can be tagged right after it. */
  last?: string;
  /** Gun or ammo problems logged at this station (they don't count). */
  malfunctions?: number;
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

/** Roster positions grouped by who shoots together: pairs when alternating, the whole squad in rotation, else one each. */
export function shooterGroups(count: number, order: TurnOrder = 'one-at-a-time'): number[][] {
  if (order === 'squad-rotation') return count > 0 ? [Array.from({ length: count }, (_, i) => i)] : [];
  const size = order === 'alternating-pairs' ? 2 : 1;
  const out: number[][] = [];
  for (let i = 0; i < count; i += size) out.push(Array.from({ length: Math.min(size, count - i) }, (_, k) => i + k));
  return out;
}

/** Every target at the station, in the order the scorer records them. */
export function cells(roster: readonly RosterShooter[], station: number | Layout, order: TurnOrder = 'one-at-a-time'): Cell[] {
  const layout: Layout = typeof station === 'number' ? { targetCount: station, presentations: [] } : station;
  const ranges = order === 'one-at-a-time' ? [[1, layout.targetCount] as [number, number]] : turnRanges(layout);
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
  const next = { ...state, marks, last: k };
  const after = nextUnscored(next, all, state.cursor + 1);
  return { state: { ...next, cursor: after === -1 ? state.cursor : after }, payload };
}

/** The most recent tap, if it was a miss: the one the tag buttons apply to. */
export function lastMiss(state: ScoringState): { shooterId: string; targetNo: number; mark: Mark } | null {
  if (!state.last) return null;
  const mark = state.marks[state.last];
  if (!mark || mark.result !== 'miss') return null;
  const i = state.last.lastIndexOf(':');
  return { shooterId: state.last.slice(0, i), targetNo: Number(state.last.slice(i + 1)), mark };
}

/**
 * Say why the last target was missed. Stored as a corrected miss that supersedes the
 * untagged one, so the score log keeps both. Tapping the same tag again clears it.
 */
export function tagMiss(
  state: ScoringState,
  tag: Exclude<MissTag, 'malfunction'>,
  ctx: { deviceId: string; newId: () => string; now?: () => Date },
): TapOutcome | null {
  const miss = lastMiss(state);
  if (!miss) return null;
  const id = ctx.newId();
  const clear = miss.mark.tag === tag;
  const payload: TapPayload = {
    id,
    shooter_id: miss.shooterId,
    station_id: state.stationId,
    squad_id: state.squadId,
    target_no: miss.targetNo,
    result: 'miss',
    kind: state.kind,
    device_id: ctx.deviceId,
    device_ts: (ctx.now?.() ?? new Date()).toISOString(),
    supersedes_id: miss.mark.tapId,
    ...(clear ? {} : { miss_tag: tag }),
    ...(state.round ? { round: state.round } : {}),
  };
  const mark: Mark = clear ? { tapId: id, result: 'miss' } : { tapId: id, result: 'miss', tag };
  return { state: { ...state, marks: { ...state.marks, [state.last!]: mark } }, payload };
}

/**
 * Log a gun or ammo problem on the target at the cursor. It never counts, and the
 * cursor stays put because the target is thrown again.
 */
export function malfunction(
  state: ScoringState,
  all: readonly Cell[],
  ctx: { deviceId: string; newId: () => string; now?: () => Date },
): TapOutcome {
  const cell = all[state.cursor];
  if (!cell) throw new Error('Nothing left to score at this station.');
  const payload: TapPayload = {
    id: ctx.newId(),
    shooter_id: cell.shooterId,
    station_id: state.stationId,
    squad_id: state.squadId,
    target_no: cell.targetNo,
    result: 'miss',
    kind: state.kind,
    device_id: ctx.deviceId,
    device_ts: (ctx.now?.() ?? new Date()).toISOString(),
    miss_tag: 'malfunction',
    ...(state.round ? { round: state.round } : {}),
  };
  return { state: { ...state, malfunctions: (state.malfunctions ?? 0) + 1 }, payload };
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
export function targetLabel(station: Pick<StationInfo, 'presentations' | 'targetCount' | 'targetLabels'>, targetNo: number): string {
  const fromTemplate = station.targetLabels?.[targetNo - 1];
  if (fromTemplate) return `${fromTemplate} · Target ${targetNo} of ${station.targetCount}`;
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
