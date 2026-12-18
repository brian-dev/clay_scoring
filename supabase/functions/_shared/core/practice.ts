// GENERATED from packages/core/src by scripts/sync-core.mjs. Do not edit here.
/**
 * Practice rounds: game types, their standard layouts, and where each target was thrown.
 *
 * A practice holds any number of rounds. Each round is one game type and is stored as a
 * course with its own stations, so every tap already belongs to a round. Each target also
 * carries a small description (post, house, pair...) so the members area can break scores
 * down by where the target came from.
 *
 * Layouts are starting points: coaches can change station names, target counts and
 * presentations before saving a round (useful for sporting, 5-Stand, FITASC and club
 * variations of doubles skeet).
 */

export type GameType =
  | 'trap_singles'
  | 'trap_handicap'
  | 'trap_doubles'
  | 'skeet'
  | 'skeet_doubles'
  | 'sporting'
  | 'five_stand'
  | 'fitasc'
  | 'wobble_trap'
  | 'whizbang'
  | 'super_sporting'
  | 'compak'
  | 'clover_clays';

export type Discipline = 'trap' | 'skeet' | 'sporting';

export interface GameTypeInfo {
  id: GameType;
  name: string;
  short: string;
  discipline: Discipline;
  /** Standard number of targets per shooter in a round. */
  targets: number;
  description: string;
}

export const GAME_TYPES: readonly GameTypeInfo[] = [
  { id: 'trap_singles', name: 'Trap singles', short: 'Trap', discipline: 'trap', targets: 25, description: '16 yards · 5 posts × 5 targets' },
  { id: 'trap_handicap', name: 'Trap handicap', short: 'Handicap', discipline: 'trap', targets: 25, description: '5 posts × 5 targets · each shooter’s yardage recorded' },
  { id: 'trap_doubles', name: 'Trap doubles', short: 'Doubles trap', discipline: 'trap', targets: 50, description: '5 posts × 5 pairs' },
  { id: 'skeet', name: 'Skeet', short: 'Skeet', discipline: 'skeet', targets: 25, description: '8 stations · high & low house singles, doubles at 1, 2, 6, 7 · option' },
  { id: 'skeet_doubles', name: 'Doubles skeet', short: 'Doubles skeet', discipline: 'skeet', targets: 50, description: '25 pairs: stations 1–7, 6–1, 2–7, 6–1' },
  { id: 'sporting', name: 'Sporting clays', short: 'Sporting', discipline: 'sporting', targets: 100, description: '100 targets, all pairs · usually 10 to 15 stations, 3 to 5 pairs at each' },
  { id: 'five_stand', name: '5-Stand', short: '5-Stand', discipline: 'sporting', targets: 25, description: '5 stands × 5 targets: a single, then two pairs' },
  { id: 'fitasc', name: 'FITASC', short: 'FITASC', discipline: 'sporting', targets: 25, description: 'Parcours of 25 · singles, then pairs at each peg' },
  { id: 'wobble_trap', name: 'Wobble trap', short: 'Wobble', discipline: 'trap', targets: 25, description: '5 posts × 5 targets · height and angle vary' },
  { id: 'whizbang', name: 'Whizbang', short: 'Whizbang', discipline: 'sporting', targets: 50, description: '5 stands × 5 true pairs · squad rotates stands (Texas 4-H / TPWD)' },
  { id: 'super_sporting', name: 'Super sporting', short: 'Super sporting', discipline: 'sporting', targets: 25, description: 'Organizer sets the stands · default 5 stands × 5 targets: single, report pair, true pair' },
  { id: 'compak', name: 'Compak sporting', short: 'Compak', discipline: 'sporting', targets: 25, description: '5 stands × 5 targets: a single, then two pairs · squad rotates stands' },
  { id: 'clover_clays', name: '4-H Clover Clays', short: 'Clover Clays', discipline: 'sporting', targets: 25, description: 'Short sporting course for 4-H · default 3 stations, organizer can change them' },
];

export const gameType = (id: GameType): GameTypeInfo => GAME_TYPES.find((g) => g.id === id)!;
export const isGameType = (v: unknown): v is GameType => GAME_TYPES.some((g) => g.id === v);

export type PresentationKind = 'single' | 'report_pair' | 'true_pair' | 'following_pair';

/** Where one target in a station came from. Every field is optional except the label. */
export interface TargetMeta {
  /** Short label for score sheets, e.g. "H", "L", "Pair 2 · 1st", "Option". */
  label: string;
  /** Skeet: which house threw it. */
  house?: 'H' | 'L';
  /** Pair number within the station, when the target is part of a pair. */
  pair?: number;
  /** 1 = first target of a pair, 2 = second. */
  shot?: 1 | 2;
  /** Trap: rotation (1–5). The shooter's post is worked out from their start post. */
  rotation?: number;
  /** Skeet option target. */
  option?: boolean;
}

export interface LayoutPresentation {
  ord: number;
  kind: PresentationKind;
  target_count: number;
}

export interface StationLayout {
  number: number;
  name: string;
  presentations: LayoutPresentation[];
  targets: TargetMeta[];
}

/**
 * one-at-a-time: each shooter shoots the whole station, then the next shooter (skeet, sporting, FITASC).
 * squad-rotation: shooters take turns one presentation each, down the line (trap, 5-Stand).
 */
export type RoundTurnOrder = 'one-at-a-time' | 'squad-rotation';

export interface RoundLayout {
  gameType: GameType;
  turnOrder: RoundTurnOrder;
  stations: StationLayout[];
}

export const targetCount = (station: Pick<StationLayout, 'targets'>): number => station.targets.length;
export const roundTargetCount = (layout: Pick<RoundLayout, 'stations'>): number =>
  layout.stations.reduce((n, s) => n + s.targets.length, 0);

type Part = { kind: PresentationKind; meta?: Partial<TargetMeta>[] };

/** Build a station from a list of presentations, labelling each target. */
function station(number: number, name: string, parts: Part[]): StationLayout {
  const presentations: LayoutPresentation[] = [];
  const targets: TargetMeta[] = [];
  let pair = 0;
  parts.forEach((p, i) => {
    const count = p.kind === 'single' ? 1 : 2;
    presentations.push({ ord: i + 1, kind: p.kind, target_count: count });
    if (count === 2) pair++;
    for (let k = 0; k < count; k++) {
      const extra = p.meta?.[k] ?? {};
      const base: TargetMeta =
        count === 2
          ? { label: `Pair ${pair} · ${k === 0 ? '1st' : '2nd'}`, pair, shot: (k + 1) as 1 | 2 }
          : { label: `Single ${i + 1}` };
      targets.push({ ...base, ...extra, label: extra.label ?? (extra.house && count === 1 ? `${extra.house === 'H' ? 'High' : 'Low'} house` : base.label) });
    }
  });
  return { number, name, presentations, targets };
}

function trap(doubles: boolean): StationLayout[] {
  return Array.from({ length: 5 }, (_, r) => {
    const rotation = r + 1;
    const parts = Array.from({ length: 5 }, (_, s) =>
      doubles
        ? { kind: 'true_pair' as const, meta: [{ rotation, label: `Pair ${s + 1} · 1st` }, { rotation, label: `Pair ${s + 1} · 2nd` }] }
        : { kind: 'single' as const, meta: [{ rotation, label: `Shot ${s + 1}` }] },
    );
    return station(rotation, `Rotation ${rotation}`, parts);
  });
}

const single = (house: 'H' | 'L') => ({ kind: 'single' as const, meta: [{ house }] });
/** Skeet double: the outgoing target is shot first (high house at 1–3, low house at 5–7). */
const skeetDouble = (stationNo: number) => {
  const first: 'H' | 'L' = stationNo <= 4 ? 'H' : 'L';
  const second: 'H' | 'L' = first === 'H' ? 'L' : 'H';
  return { kind: 'true_pair' as const, meta: [{ house: first, label: `Double · ${first} 1st` }, { house: second, label: `Double · ${second} 2nd` }] };
};

function skeet(): StationLayout[] {
  const out: StationLayout[] = [];
  for (let n = 1; n <= 8; n++) {
    const parts: Part[] = [single('H'), single('L')];
    if ([1, 2, 6, 7].includes(n)) parts.push(skeetDouble(n));
    out.push(station(n, `Station ${n}`, parts));
  }
  // The option: the first target missed is shot again right away; with no miss, it's taken at 8 low house.
  out.push(station(9, 'Option', [{ kind: 'single', meta: [{ option: true, label: 'Option' }] }]));
  return out;
}

function skeetDoubles(): StationLayout[] {
  const order = [1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1];
  return order.map((pos, i) => {
    const s = station(i + 1, `Station ${pos}`, [skeetDouble(pos)]);
    return s;
  });
}

/** Most pairs one sporting clays station throws. */
const SPORTING_MAX_PAIRS = 5;

/** How many stations a sporting clays course of this many targets can have: 2 to 5 pairs at each. */
export function sportingStations(targets: number): { min: number; max: number } {
  const pairs = Math.floor(targets / 2);
  return { min: Math.max(1, Math.ceil(pairs / SPORTING_MAX_PAIRS)), max: Math.max(1, Math.floor(pairs / 2)) };
}

/**
 * A sporting clays course: all pairs, spread as evenly as they go over the stations (the first ones
 * get the extras). Each station throws report pairs, then true pairs. 100 targets over 10 stations is
 * five pairs at each; over 12 stations, two have five pairs and ten have four.
 */
export function sportingLayout(targets = 100, stations = 10): RoundLayout {
  const pairs = Math.floor(targets / 2);
  return {
    gameType: 'sporting',
    turnOrder: 'one-at-a-time',
    stations: Array.from({ length: stations }, (_, i) => {
      const n = Math.floor(pairs / stations) + (i < pairs % stations ? 1 : 0);
      return station(i + 1, `Station ${i + 1}`, Array.from({ length: n }, (_, k) => ({ kind: k < Math.ceil(n / 2) ? ('report_pair' as const) : ('true_pair' as const) })));
    }),
  };
}

function fiveStand(): StationLayout[] {
  return Array.from({ length: 5 }, (_, i) =>
    station(i + 1, `Stand ${i + 1}`, [{ kind: 'single' }, { kind: 'report_pair' }, { kind: 'true_pair' }]),
  );
}

/** Whizbang: five stands, five true pairs at each; the squad rotates stands after each series. */
function whizbang(): StationLayout[] {
  return Array.from({ length: 5 }, (_, i) =>
    station(i + 1, `Stand ${i + 1}`, Array.from({ length: 5 }, () => ({ kind: 'true_pair' as const }))),
  );
}

/** 4-H Clover Clays starting layout: three stations (9, 8 and 8 targets); organizers adjust to their course. */
function cloverClays(): StationLayout[] {
  return [
    station(1, 'Station 1', [{ kind: 'single' }, { kind: 'report_pair' }, { kind: 'report_pair' }, { kind: 'true_pair' }, { kind: 'true_pair' }]),
    station(2, 'Station 2', [{ kind: 'report_pair' }, { kind: 'report_pair' }, { kind: 'true_pair' }, { kind: 'true_pair' }]),
    station(3, 'Station 3', [{ kind: 'report_pair' }, { kind: 'report_pair' }, { kind: 'true_pair' }, { kind: 'true_pair' }]),
  ];
}

function fitasc(): StationLayout[] {
  const peg = (n: number, singles: number) =>
    station(n, `Peg ${n}`, [
      ...Array.from({ length: singles }, () => ({ kind: 'single' as const })),
      { kind: 'report_pair' as const },
      { kind: 'report_pair' as const },
      { kind: 'true_pair' as const },
    ]);
  return [peg(1, 3), peg(2, 2), peg(3, 2)];
}

/** The standard layout for a game type. */
export function standardLayout(id: GameType): RoundLayout {
  switch (id) {
    case 'trap_singles':
    case 'trap_handicap':
      return { gameType: id, turnOrder: 'squad-rotation', stations: trap(false) };
    case 'trap_doubles':
      return { gameType: id, turnOrder: 'squad-rotation', stations: trap(true) };
    case 'skeet':
      return { gameType: id, turnOrder: 'one-at-a-time', stations: skeet() };
    case 'skeet_doubles':
      return { gameType: id, turnOrder: 'one-at-a-time', stations: skeetDoubles() };
    case 'sporting':
      return sportingLayout();
    case 'five_stand':
      return { gameType: id, turnOrder: 'squad-rotation', stations: fiveStand() };
    case 'fitasc':
      return { gameType: id, turnOrder: 'one-at-a-time', stations: fitasc() };
    case 'wobble_trap':
      return { gameType: id, turnOrder: 'squad-rotation', stations: trap(false) };
    case 'whizbang':
      return { gameType: id, turnOrder: 'squad-rotation', stations: whizbang() };
    case 'super_sporting':
      return { gameType: id, turnOrder: 'one-at-a-time', stations: Array.from({ length: 5 }, (_, i) => station(i + 1, `Stand ${i + 1}`, [{ kind: 'single' }, { kind: 'report_pair' }, { kind: 'true_pair' }])) };
    case 'compak':
      return { gameType: id, turnOrder: 'squad-rotation', stations: fiveStand() };
    case 'clover_clays':
      return { gameType: id, turnOrder: 'one-at-a-time', stations: cloverClays() };
  }
}

/**
 * Rebuild a station after a coach edits it (sporting, 5-Stand, FITASC): a list of
 * presentation kinds in order. Target labels are regenerated.
 */
export function customStation(number: number, name: string, kinds: PresentationKind[]): StationLayout {
  return station(number, name, kinds.map((kind) => ({ kind })));
}

/** Trap: the post a shooter stands on in a rotation, given the post they started on. */
export function trapPost(startPost: number, rotation: number): number {
  return ((((startPost - 1 + rotation - 1) % 5) + 5) % 5) + 1;
}

/** Problems with a layout a coach edited; empty when it can be saved. */
export function validateLayout(layout: RoundLayout): string[] {
  const errors: string[] = [];
  if (layout.stations.length === 0) errors.push('Add at least one station.');
  if (layout.stations.length > 40) errors.push('A round can have at most 40 stations.');
  const numbers = new Set<number>();
  for (const s of layout.stations) {
    if (numbers.has(s.number)) errors.push(`Station ${s.number} appears twice.`);
    numbers.add(s.number);
    const count = s.presentations.reduce((n, p) => n + p.target_count, 0);
    if (count < 1 || count > 50) errors.push(`${s.name || `Station ${s.number}`} needs 1 to 50 targets.`);
    if (count !== s.targets.length) errors.push(`${s.name || `Station ${s.number}`}: target labels don't match its presentations.`);
    for (const p of s.presentations) {
      if (p.target_count !== (p.kind === 'single' ? 1 : 2)) errors.push(`${s.name || `Station ${s.number}`}: a ${p.kind.replace('_', ' ')} has the wrong number of targets.`);
    }
  }
  return errors;
}
