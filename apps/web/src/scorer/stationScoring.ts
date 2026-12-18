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
  /** Keys scored by the most recent tap: two when it was a pair. */
  recent?: string[];
  /** Re-scoring on purpose: 'one' target (its dot was tapped) or the last 'turn' (undo). Ends with the next tap. */
  fix?: 'one' | 'turn';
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

/** The [first, second] target numbers of the pair a target is thrown in; null for singles (or when the station doesn't say). */
export function pairAt(station: Layout, targetNo: number): [number, number] | null {
  const ps = [...station.presentations].sort((a, b) => a.ord - b.ord);
  if (ps.reduce((n, p) => n + p.target_count, 0) !== station.targetCount) return null;
  let start = 1;
  for (const p of ps) {
    if (targetNo < start + p.target_count) return p.target_count === 2 && p.kind !== 'single' ? [start, start + 1] : null;
    start += p.target_count;
  }
  return null;
}

/** True when the targets to score now are a whole pair, so one tap can score both. */
export function isPairTurn(state: ScoringState, all: readonly Cell[], station: Layout): boolean {
  const cell = all[state.cursor];
  const second = all[state.cursor + 1];
  if (!cell || !second || state.fix === 'one') return false;
  const pair = pairAt(station, cell.targetNo);
  if (!pair || cell.targetNo !== pair[0] || second.shooterId !== cell.shooterId || second.targetNo !== pair[1]) return false;
  // Half a pair already scored: finish it one target at a time.
  return !!markFor(state, cell.shooterId, cell.targetNo) === !!markFor(state, second.shooterId, second.targetNo);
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
  const out = record(state, all, [result], ctx);
  return { state: out.state, payload: out.payloads[0]! };
}

/** Record both targets of the pair at the cursor with one tap. Each target still gets its own record. */
export function tapPair(
  state: ScoringState,
  all: readonly Cell[],
  results: [Result, Result],
  ctx: { deviceId: string; newId: () => string; now?: () => Date },
): { state: ScoringState; payloads: TapPayload[] } {
  return record(state, all, results, ctx);
}

function record(
  state: ScoringState,
  all: readonly Cell[],
  results: readonly Result[],
  ctx: { deviceId: string; newId: () => string; now?: () => Date },
): { state: ScoringState; payloads: TapPayload[] } {
  const marks = { ...state.marks };
  const keys: string[] = [];
  const payloads = results.map((result, i) => {
    const cell = all[state.cursor + i];
    if (!cell) throw new Error('Nothing left to score at this station.');
    const k = key(cell.shooterId, cell.targetNo);
    const previous = marks[k];
    const id = ctx.newId();
    marks[k] = { tapId: id, result };
    keys.push(k);
    return payloadFor(state, cell, id, result, previous, ctx);
  });
  const { fix: _done, ...rest } = state;
  const next: ScoringState = { ...rest, marks, last: keys.at(-1)!, recent: keys };
  const after = nextUnscored(next, all, state.cursor + results.length);
  return { state: { ...next, cursor: after === -1 ? state.cursor : after }, payloads };
}

const payloadFor = (
  state: ScoringState,
  cell: Cell,
  id: string,
  result: Result,
  previous: Mark | undefined,
  ctx: { deviceId: string; now?: () => Date },
): TapPayload => ({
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
});

export interface RecentMiss {
  shooterId: string;
  targetNo: number;
  mark: Mark;
}

/** The misses in the most recent tap (up to two for a pair): what the tag buttons apply to. */
export function lastMisses(state: ScoringState): RecentMiss[] {
  return (state.recent ?? (state.last ? [state.last] : [])).flatMap((k) => {
    const mark = state.marks[k];
    const i = k.lastIndexOf(':');
    return mark?.result === 'miss' ? [{ shooterId: k.slice(0, i), targetNo: Number(k.slice(i + 1)), mark }] : [];
  });
}

/**
 * Say why the last target was missed. Stored as a corrected miss that supersedes the
 * untagged one, so the score log keeps both. Tapping the same tag again clears it.
 */
export function tagMiss(
  state: ScoringState,
  tag: Exclude<MissTag, 'malfunction'>,
  ctx: { deviceId: string; newId: () => string; now?: () => Date },
  /** Which target, when the last tap missed both of a pair (default: the last one). */
  targetNo?: number,
): TapOutcome | null {
  const misses = lastMisses(state);
  const miss = targetNo === undefined ? misses.at(-1) : misses.find((m) => m.targetNo === targetNo);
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
  return { state: { ...state, marks: { ...state.marks, [key(miss.shooterId, miss.targetNo)]: mark } }, payload };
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

/** Step back to the previous turn (a target, or a whole pair) so the next tap re-scores it. */
export function undo(state: ScoringState, all: readonly Cell[], station: Layout): ScoringState {
  // The first undo goes to what was scored last; undoing again keeps walking back.
  const last = !state.fix && state.last ? all.findIndex((c) => key(c.shooterId, c.targetNo) === state.last) : -1;
  let to = Math.max(0, last >= 0 ? last : state.cursor - 1);
  const cell = all[to];
  const before = all[to - 1];
  if (cell && before && before.shooterId === cell.shooterId) {
    const pair = pairAt(station, cell.targetNo);
    if (pair && pair[1] === cell.targetNo && before.targetNo === pair[0]) to -= 1;
  }
  return { ...state, cursor: to, fix: 'turn' };
}

/** Jump to any target (e.g. the scorer taps a dot to fix it). */
export function select(state: ScoringState, all: readonly Cell[], index: number): ScoringState {
  if (index < 0 || index >= all.length) return state;
  return { ...state, cursor: index, fix: 'one' };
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

/** "Report pair 2 · targets 3 and 4" for a pair scored with one tap. */
export function pairLabel(station: Pick<StationInfo, 'presentations' | 'targetCount' | 'targetLabels'>, targetNo: number): string {
  const one = targetLabel(station, targetNo);
  return `${one.split(' · ').slice(0, station.targetLabels?.[targetNo - 1] ? -1 : 1).join(' · ').replace(/ · 1st$/, '')} · targets ${targetNo} and ${targetNo + 1}`;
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
