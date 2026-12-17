// GENERATED from packages/core/src by scripts/sync-core.mjs. Do not edit here.
/**
 * Side games: optional games people join beside an event or a practice (flurry, long bird,
 * knockout, chips...). They never affect High Overall, divisions, teams or Lewis Class.
 *
 *   count        targets broken per try; best try ranks (flurry, any hit/miss game)
 *   distance     yards of the farthest break ranks (long bird)
 *   elimination  rounds; the scorer marks who is out; each round is its own result (knockout, chips)
 *
 * Public results never include money or how many tries someone took.
 */

export type SideGameKind = 'count' | 'distance' | 'elimination';
export type SideGamePreset = 'flurry' | 'long_bird' | 'knockout' | 'chips' | 'custom';
export type SideEntryType = 'individual' | 'group' | 'either';
/** Long bird: how the distance is decided (still to be settled by the club). */
export type DistanceRule = 'measured' | 'step_back';

export interface SidePresetInfo {
  id: SideGamePreset;
  name: string;
  kind: SideGameKind;
  description: string;
  entryType?: SideEntryType;
  targets?: number | null;
  strikes?: number;
}

export const SIDE_GAME_PRESETS: readonly SidePresetInfo[] = [
  { id: 'flurry', name: 'Flurry', kind: 'count', entryType: 'either', targets: 25,
    description: 'Several targets thrown in quick succession; break as many as you can. Individuals or groups.' },
  { id: 'long_bird', name: 'Long Bird', kind: 'distance',
    description: 'A target thrown far out; the longest successful break wins.' },
  { id: 'knockout', name: 'Knockout', kind: 'elimination', strikes: 1,
    description: 'Shooters in a line. Miss, and if the next shooter breaks it you’re out. Last one standing wins.' },
  { id: 'chips', name: 'Chips', kind: 'elimination', strikes: 1,
    description: 'Two guns up. If the first breaks it, the second may shoot a chip; if the second breaks the bird or a chip, the first is out. Last one standing wins.' },
  { id: 'custom', name: 'Custom game', kind: 'count',
    description: 'Your own game: count targets broken, measure distance, or knock players out.' },
];

export const SIDE_KIND_LABELS: Record<SideGameKind, string> = {
  count: 'Targets broken (best try counts)',
  distance: 'Farthest break wins',
  elimination: 'Knockout rounds (last one standing)',
};

export const DISTANCE_RULES: { id: DistanceRule; label: string; help: string }[] = [
  { id: 'measured', label: 'Scorer records the yards of each break', help: 'Each try: the distance where the bird was broken, or lost.' },
  { id: 'step_back', label: 'Shooters move back each round', help: 'Each try: the farthest yardage broken before a miss.' },
];

// Raw shapes from the database (side_games_data). Absent keys mean null.
export interface SidePlayerRaw {
  id: string;
  name: string;
  is_group: boolean;
  members?: string[];
  shooter_id?: string;
  member_id?: string;
  best?: number | null;
  played?: boolean;
  /** Organizers only. */
  tries?: number;
  /** Organizers only. */
  paid?: number;
}

export interface SideRoundRaw {
  id: string;
  no: number;
  status: 'running' | 'done';
  undo?: boolean;
  players: { player: string; line: number; strikes: number; out?: number | null }[];
}

export interface SideGameRaw {
  id: string;
  name: string;
  kind: SideGameKind;
  preset: SideGamePreset;
  entry_type?: SideEntryType;
  targets?: number | null;
  distance_rule?: DistanceRule;
  strikes?: number;
  status: 'open' | 'closed';
  players: SidePlayerRaw[];
  rounds: SideRoundRaw[];
}

export interface SideRow {
  playerId: string;
  rank: number;
  tied: boolean;
  name: string;
  isGroup: boolean;
  members?: string[];
  /** Count: targets broken. Distance: yards. */
  best: number;
}

export interface SideRoundPlace {
  playerId: string;
  name: string;
  /** 1 = winner. Null while still in a running round. */
  place: number | null;
  strikes: number;
  out: boolean;
}

export interface SideRoundResult {
  no: number;
  status: 'running' | 'done';
  /** Running: line order. Done: by place. */
  results: SideRoundPlace[];
}

export interface SideWinRow {
  playerId: string;
  name: string;
  won: number;
  played: number;
}

export interface SideGameBoard {
  id: string;
  name: string;
  kind: SideGameKind;
  preset: SideGamePreset;
  status: 'open' | 'closed';
  targets: number | null;
  distanceRule: DistanceRule;
  /** Count and distance: everyone with a result, best first. */
  rows: SideRow[];
  /** Elimination: newest round first. */
  rounds: SideRoundResult[];
  /** Elimination: rounds won and played per player across finished rounds. */
  wins: SideWinRow[];
}

/** Finishing places for one elimination round. */
export function roundPlaces(round: SideRoundRaw, nameOf: (id: string) => string): SideRoundResult {
  const n = round.players.length;
  const results: SideRoundPlace[] = round.players.map((p) => {
    const out = p.out != null;
    const place = out ? n - (p.out as number) + 1 : round.status === 'done' ? 1 : null;
    return { playerId: p.player, name: nameOf(p.player), place, strikes: p.strikes, out };
  });
  if (round.status === 'done') results.sort((a, b) => (a.place ?? 0) - (b.place ?? 0));
  else {
    const line = new Map(round.players.map((p) => [p.player, p.line]));
    results.sort((a, b) => Number(a.out) - Number(b.out) || (line.get(a.playerId) ?? 0) - (line.get(b.playerId) ?? 0));
  }
  return { no: round.no, status: round.status, results };
}

/** Ranks every side game for the boards. */
export function buildSideGames(raw: readonly SideGameRaw[]): SideGameBoard[] {
  return raw.map((g) => {
    const players = g.players ?? [];
    const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? 'Player';

    // Anyone with a result (a distance try with no break has none). Higher is better; ties share a rank.
    const scored = players
      .filter((p) => p.best != null)
      .map((p) => ({ p, best: Number(p.best) }))
      .sort((a, b) => b.best - a.best || a.p.name.localeCompare(b.p.name));
    const rows: SideRow[] = g.kind === 'elimination' ? [] : scored.map(({ p, best }) => {
      const first = scored.findIndex((x) => x.best === best);
      const tied = scored.filter((x) => x.best === best).length > 1;
      return {
        playerId: p.id, rank: first + 1, tied, name: p.name, isGroup: !!p.is_group,
        ...(p.is_group && p.members?.length ? { members: p.members } : {}), best,
      };
    });

    const rounds = g.kind === 'elimination'
      ? [...(g.rounds ?? [])].sort((a, b) => b.no - a.no).map((r) => roundPlaces(r, nameOf))
      : [];
    const tally = new Map<string, SideWinRow>();
    for (const r of rounds) {
      if (r.status !== 'done') continue;
      for (const res of r.results) {
        const t = tally.get(res.playerId) ?? { playerId: res.playerId, name: res.name, won: 0, played: 0 };
        t.played++;
        if (res.place === 1) t.won++;
        tally.set(res.playerId, t);
      }
    }
    const wins = [...tally.values()].sort((a, b) => b.won - a.won || a.played - b.played || a.name.localeCompare(b.name));

    return {
      id: g.id, name: g.name, kind: g.kind, preset: g.preset ?? 'custom', status: g.status,
      targets: g.targets ?? null, distanceRule: g.distance_rule ?? 'measured', rows, rounds, wins,
    };
  });
}

/** "21", "21/25", "62 yd". */
export function formatSideScore(game: Pick<SideGameBoard, 'kind' | 'targets'>, best: number): string {
  if (game.kind === 'distance') return `${Number.isInteger(best) ? best : best.toFixed(1)} yd`;
  return game.targets ? `${best}/${game.targets}` : String(best);
}

const ORD = ['th', 'st', 'nd', 'rd'];
export function ordinal(n: number): string {
  const v = n % 100;
  return n + (ORD[(v - 20) % 10] ?? ORD[v] ?? ORD[0]!);
}
