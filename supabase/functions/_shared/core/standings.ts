// GENERATED from packages/core/src by scripts/sync-core.mjs. Do not edit here.
import { normalizeBranding, type Branding } from './branding.ts';
import type { SideGameBoard } from './sideGames.ts';
import { mergeLineRounds, roundCounts, type LineRound } from './lineRounds.ts';
import { displayName } from './names.ts';
import { lewisClasses, rankEntries, type RankInput, type Ranked } from './rankings.ts';
import { courseTargetCount, effectiveScores, shooterTotals, type ShooterTotal } from './scoring.ts';
import type {
  Dispute,
  Division,
  EventConfig,
  Game,
  ScoreRecord,
  Shooter,
  Squad,
  Station,
  StationConfirmation,
  Team,
} from './types.ts';

/**
 * Builds the cached JSON files that every public screen polls:
 *   standings.json         overall, divisions, teams, Lewis Class
 *   squads/<squadId>.json  one squad's station-by-station scorecard
 *
 * Public files never contain contact details. Names follow the event's name format (full names by default).
 */

export interface StandingsInput {
  event: EventConfig;
  stations: Station[];
  divisions: Division[];
  teams: Team[];
  shooters: Shooter[];
  squads: Squad[];
  scores: ScoreRecord[];
  confirmations: StationConfirmation[];
  disputes: Dispute[];
  /** The event's games; results per game are added when two or more have stations. */
  games?: Game[];
  /** Whole rounds scored by one person (5-Stand). */
  lineRounds?: LineRound[];
  /** Injected for deterministic tests. */
  now?: Date;
}

export interface BoardRow {
  shooterId: string;
  rank: number;
  tied: boolean;
  shootOff: boolean;
  name: string;
  division: string | null;
  total: number;
  /** "Final" or "thru 9" */
  progress: string;
  finished: boolean;
  underReview: boolean;
  /** Withdrawn: rank is 0 and the board shows WD. */
  withdrawn?: boolean;
}

export interface DivisionBoard {
  id: string;
  name: string;
  awardsDepth: number;
  count: number;
  rows: BoardRow[];
}

export interface TeamRow {
  teamId: string;
  rank: number;
  tied: boolean;
  name: string;
  total: number;
  members: number;
  finished: boolean;
}

/** Results for one game of a multi-game event (e.g. Trap, Skeet), ranked on that game's targets only. */
export interface GameBoard {
  id: string;
  name: string;
  gameType: string | null;
  targets: number;
  rows: BoardRow[];
  /** False when this game isn't part of High Overall (missing = it is). */
  countsOverall?: false;
  /** True when shooters may shoot it again and their best round counts. */
  reentry?: true;
}

export interface LewisBoard {
  group: number;
  rows: BoardRow[];
}

export interface StandingsFile {
  version: 1;
  eventId: string;
  eventName: string;
  /** How the boards should look (theme, title, logo, sponsors). Missing in files written before Dec 2026. */
  branding?: Branding;
  generatedAt: string;
  courseTargets: number;
  stationCount: number;
  squadsOnCourse: number;
  squadsFinished: number;
  /** True once every shooter has finished and no dispute is open. */
  final: boolean;
  overall: BoardRow[];
  divisions: DivisionBoard[];
  teams: TeamRow[];
  /** Present when the event uses Lewis Class. Provisional until `final`. */
  lewis: LewisBoard[] | null;
  /** Present when the event has two or more games; `overall` is then the combined High Overall. */
  games?: GameBoard[] | null;
  /** Scores two devices disagree on; shown to staff, not on public boards. */
  conflictCount: number;
  /** Side games (flurry, long bird, knockout...): separate from every ranking above. */
  sideGames?: SideGameBoard[];
}

export interface SquadShooterCard {
  shooterId: string;
  name: string;
  division: string | null;
  total: number;
  overallRank: number | null;
  divisionRank: number | null;
  progress: string;
  stations: {
    number: number;
    name: string;
    /** The game it belongs to, in events with several. */
    game?: string;
    /** False when its game isn't part of High Overall. */
    countsOverall?: false;
    hits: number;
    targetCount: number;
    /** "H" broken, "M" lost, null not yet thrown */
    targets: ('H' | 'M' | null)[];
  }[];
}

export interface SquadFile {
  version: 1;
  eventId: string;
  branding?: Branding;
  generatedAt: string;
  squadId: string;
  squadNumber: number;
  /** When each squad is a team. */
  teamName?: string | null;
  shooters: SquadShooterCard[];
}

export interface StandingsOutput {
  standings: StandingsFile;
  squads: Map<string, SquadFile>;
}

const progressLabel = (t: ShooterTotal): string => (t.finished ? 'Final' : `thru ${t.stationsComplete}`);

interface ShooterRankInput extends RankInput {
  shooter: Shooter;
  totals: ShooterTotal;
  /** Every station, games outside High Overall included. */
  all: ShooterTotal;
  name: string;
}

export function buildStandings(input: StandingsInput): StandingsOutput {
  const { event } = input;
  const generatedAt = (input.now ?? new Date()).toISOString();
  const stationsAsc = [...input.stations].sort((a, b) => a.number - b.number);
  const divisionsById = new Map(input.divisions.map((d) => [d.id, d]));

  // Games that make up High Overall, divisions and teams. (If none is left, all of them do.)
  const games = input.games ?? [];
  const gameById = new Map(games.map((g) => [g.id, g]));
  const withStations = games.filter((g) => stationsAsc.some((s) => s.gameId === g.id));
  const several = withStations.length > 1;
  const countsStation = (s: Station) => gameById.get(s.gameId ?? '')?.countsOverall !== false;
  const counted = several && stationsAsc.some(countsStation) ? stationsAsc.filter(countsStation) : stationsAsc;
  const countedDesc = [...counted].reverse();
  const separate = (g: Game) => counted.length < stationsAsc.length && g.countsOverall === false;

  const lineRounds = input.lineRounds ?? [];
  const { results, conflicts } = effectiveScores(lineRounds.length ? mergeLineRounds(input.scores, lineRounds, games, stationsAsc) : input.scores);
  const allTotals = shooterTotals(input.shooters, stationsAsc, results);
  const overallTotals = counted.length === stationsAsc.length ? allTotals : shooterTotals(input.shooters, counted, results);
  const openDisputeShooters = new Set(input.disputes.filter((d) => d.open).map((d) => d.shooterId));

  const allInputs: ShooterRankInput[] = input.shooters.map((shooter) => {
    const t = overallTotals.get(shooter.id)!;
    const name = displayName(shooter, event.adultNameFormat);
    return {
      id: shooter.id,
      total: t.total,
      finished: t.finished,
      countback: countedDesc.map((s) => t.stations.get(s.id)?.hits ?? 0),
      sortKey: name.toLowerCase(),
      shooter,
      totals: t,
      all: allTotals.get(shooter.id)!,
      name,
    };
  });
  const inOverall = (r: ShooterRankInput) => !several || !r.shooter.gameOnly;
  // Withdrawn shooters are listed (as WD, after everyone ranked) but never ranked.
  const rankInputs = allInputs.filter((r) => !r.shooter.withdrawn && inOverall(r));
  const withdrawnInputs = allInputs
    .filter((r) => r.shooter.withdrawn && inOverall(r))
    .sort((a, b) => b.total - a.total || a.sortKey.localeCompare(b.sortKey));
  const wdRows = (pick: (r: ShooterRankInput) => boolean, map: (r: ShooterRankInput) => ShooterRankInput = (r) => r): BoardRow[] =>
    withdrawnInputs.filter(pick).map(map).map((entry) => ({ ...toRow({ entry, rank: 0, tied: false, shootOff: false }), progress: 'WD', withdrawn: true }));

  const toRow = (r: Ranked<ShooterRankInput>): BoardRow => ({
    shooterId: r.entry.id,
    rank: r.rank,
    tied: r.tied,
    shootOff: r.shootOff,
    name: r.entry.name,
    division: r.entry.shooter.divisionId ? divisionsById.get(r.entry.shooter.divisionId)?.name ?? null : null,
    total: r.entry.total,
    progress: progressLabel(r.entry.totals),
    finished: r.entry.finished,
    underReview: openDisputeShooters.has(r.entry.id),
  });

  const overallRanked = rankEntries(rankInputs, { tieBreak: event.tieBreak, awardsDepth: 1 });
  const overall = [...overallRanked.map(toRow), ...wdRows(() => true)];
  const overallRankById = new Map(overallRanked.map((r) => [r.entry.id, r.rank]));

  const divisionRankById = new Map<string, number>();
  const divisions: DivisionBoard[] = [...input.divisions]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((d) => {
      const members = rankInputs.filter((r) => r.shooter.divisionId === d.id);
      const ranked = rankEntries(members, { tieBreak: event.tieBreak, awardsDepth: d.awardsDepth });
      for (const r of ranked) divisionRankById.set(r.entry.id, r.rank);
      const wd = wdRows((r) => r.shooter.divisionId === d.id);
      return { id: d.id, name: d.name, awardsDepth: d.awardsDepth, count: members.length + wd.length, rows: [...ranked.map(toRow), ...wd] };
    });

  const teams = buildTeams(input.teams, rankInputs, event.teamBestN);

  const everyoneFinished = rankInputs.length > 0 && rankInputs.every((r) => r.finished);
  const final = everyoneFinished && openDisputeShooters.size === 0;

  const lewis =
    event.lewisGroups && event.lewisGroups > 0
      ? lewisClasses(rankInputs, event.lewisGroups, { tieBreak: event.tieBreak, awardsDepth: 1 }).map((g) => ({
          group: g.group,
          rows: g.ranked.map(toRow),
        }))
      : null;

  // Squad progress from confirmations.
  const confirmedBySquad = new Map<string, Set<string>>();
  for (const c of input.confirmations) {
    if (c.status === 'disputed') continue;
    const set = confirmedBySquad.get(c.squadId) ?? new Set<string>();
    set.add(c.stationId);
    confirmedBySquad.set(c.squadId, set);
  }
  // One-scorer games have no confirmations, so they don't hold a squad back.
  const confirmable = new Set(stationsAsc.filter((s) => !gameById.get(s.gameId ?? '')?.oneScorer).map((s) => s.id));
  let squadsOnCourse = 0;
  let squadsFinished = 0;
  for (const squad of input.squads) {
    const done = [...(confirmedBySquad.get(squad.id) ?? [])].filter((id) => confirmable.has(id)).length;
    if (confirmable.size > 0 && done >= confirmable.size) squadsFinished++;
    else if (done > 0) squadsOnCourse++;
  }

  const gameBoards = buildGames(
    games,
    stationsAsc,
    allInputs.filter((r) => !r.shooter.withdrawn),
    allInputs.filter((r) => r.shooter.withdrawn),
    toRow,
    event,
    separate,
    roundCounts(lineRounds),
  );

  const branding = event.branding ?? normalizeBranding(undefined, event.name);
  const standings: StandingsFile = {
    version: 1,
    eventId: event.id,
    eventName: event.name,
    branding,
    generatedAt,
    courseTargets: courseTargetCount(counted),
    stationCount: counted.length,
    squadsOnCourse,
    squadsFinished,
    final,
    overall,
    divisions,
    teams,
    lewis,
    games: gameBoards,
    conflictCount: conflicts.length,
  };

  const byId = new Map(allInputs.map((r) => [r.id, r]));
  const squads = new Map<string, SquadFile>();
  for (const squad of input.squads) {
    const shooters: SquadShooterCard[] = squad.shooterIds
      .map((id) => byId.get(id))
      .filter((r): r is ShooterRankInput => r !== undefined)
      .map((r) => ({
        shooterId: r.id,
        name: r.name,
        division: r.shooter.divisionId ? divisionsById.get(r.shooter.divisionId)?.name ?? null : null,
        total: r.total,
        overallRank: overallRankById.get(r.id) ?? null,
        divisionRank: divisionRankById.get(r.id) ?? null,
        progress: r.shooter.withdrawn ? 'WD' : progressLabel(r.totals),
        stations: stationsAsc.map((s) => {
          const st = r.all.stations.get(s.id)!;
          const g = several ? gameById.get(s.gameId ?? '') : undefined;
          return {
            number: s.number,
            name: s.name,
            ...(g ? { game: g.name } : {}),
            ...(g && separate(g) ? { countsOverall: false as const } : {}),
            hits: st.hits,
            targetCount: s.targetCount,
            targets: st.targets.map((t) => (t === 'hit' ? 'H' : t === 'miss' ? 'M' : null)),
          };
        }),
      }));
    squads.set(squad.id, { version: 1, eventId: event.id, branding, generatedAt, squadId: squad.id, squadNumber: squad.number, teamName: squad.teamName ?? null, shooters });
  }

  return { standings, squads };
}

/** Per-game results when the event has two or more games with stations. */
function buildGames(
  games: Game[],
  stationsAsc: Station[],
  shooters: ShooterRankInput[],
  withdrawn: ShooterRankInput[],
  toRow: (r: Ranked<ShooterRankInput>) => BoardRow,
  event: EventConfig,
  separate: (g: Game) => boolean,
  rounds: Map<string, number>,
): GameBoard[] | null {
  const withStations = [...games]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((g) => ({ game: g, stations: stationsAsc.filter((s) => s.gameId === g.id) }))
    .filter((g) => g.stations.length > 0);
  if (withStations.length < 2) return null;
  return withStations.map(({ game, stations }) => {
    const desc = [...stations].reverse();
    const forGame = (r: ShooterRankInput): ShooterRankInput => {
      const per = stations.map((s) => r.all.stations.get(s.id)!);
      const total = per.reduce((n, s) => n + s.hits, 0);
      const done = per.filter((s) => s.complete).length;
      return {
        ...r,
        total,
        finished: done === stations.length,
        countback: desc.map((s) => r.all.stations.get(s.id)?.hits ?? 0),
        totals: { ...r.all, total, stationsComplete: done, stationCount: stations.length, finished: done === stations.length },
      };
    };
    // A game with its own results lists whoever shot it; a game in High Overall lists every squadded shooter.
    const shot = (r: ShooterRankInput) => stations.some((s) => r.all.stations.get(s.id)!.scored > 0);
    const listed = (r: ShooterRankInput) => shot(r) || !(separate(game) || r.shooter.gameOnly);
    const best = (row: BoardRow): BoardRow => {
      const n = game.reentry ? rounds.get(`${game.id}|${row.shooterId}`) ?? 0 : 0;
      return n > 1 && row.finished ? { ...row, progress: `Best of ${n}` } : row;
    };
    const ranked = rankEntries(shooters.filter(listed).map(forGame), { tieBreak: event.tieBreak, awardsDepth: 1 });
    const wd = withdrawn
      .filter(listed)
      .map(forGame)
      .sort((a, b) => b.total - a.total || a.sortKey.localeCompare(b.sortKey))
      .map((entry) => ({ ...toRow({ entry, rank: 0, tied: false, shootOff: false }), progress: 'WD', withdrawn: true }));
    return { id: game.id, name: game.name, gameType: game.gameType, targets: courseTargetCount(stations), rows: [...ranked.map(toRow).map(best), ...wd],
      ...(separate(game) ? { countsOverall: false as const } : {}), ...(game.reentry ? { reentry: true as const } : {}) };
  });
}

function buildTeams(teams: Team[], shooters: ShooterRankInput[], bestN: number | null): TeamRow[] {
  const entries = teams.map((team) => {
    const members = shooters.filter((s) => s.shooter.teamId === team.id);
    const scores = members.map((m) => m.total).sort((a, b) => b - a);
    const counted = bestN && bestN > 0 ? scores.slice(0, bestN) : scores;
    return {
      id: team.id,
      total: counted.reduce((a, b) => a + b, 0),
      finished: members.length > 0 && members.every((m) => m.finished),
      countback: [] as number[],
      sortKey: team.name.toLowerCase(),
      name: team.name,
      members: members.length,
    };
  });
  return rankEntries(entries, { tieBreak: 'shoot-off', awardsDepth: 3 }).map((r) => ({
    teamId: r.entry.id,
    rank: r.rank,
    tied: r.tied,
    name: r.entry.name,
    total: r.entry.total,
    members: r.entry.members,
    finished: r.entry.finished,
  }));
}
