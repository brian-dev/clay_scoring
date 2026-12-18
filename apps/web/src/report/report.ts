import {
  buildSideGames, buildStandings, effectiveScores, formatSideScore, mergeLineRounds, targetKey,
  type Game, type LineRound, type Result, type ScoreRecord, type Shooter, type StandingsFile, type Station,
} from '@slayin/core';
import { moneyTotals, type PayMethod, type SideGameState } from '../side/sideApi.ts';

/**
 * The shoot report: turns everything recorded at an event into the numbers organizers want once it
 * closes. Pure, so the live app and the demo share it. Standings come from the same code as the boards.
 * The raw shape is what event_report() returns (supabase/migrations/20261223000000_event_report.sql).
 */

export interface ReportRaw {
  event: {
    id: string; name: string; venue: string | null; event_date: string | null; status: 'setup' | 'live' | 'locked'; locked_at: string | null;
    tie_break: 'countback' | 'shoot-off'; lewis_groups: number | null; team_best_n: number | null; adult_name_format: 'full' | 'initial-last'; team_mode: string;
  };
  games: { id: string; name: string; game_type: string | null; sort_order: number; one_scorer: boolean; reentry: boolean; counts_overall: boolean }[];
  stations: { id: string; number: number; name: string; target_count: number; game_id: string; presentations: { kind: string; target_count: number }[] }[];
  divisions: { id: string; name: string; sort_order: number; awards_depth: number }[];
  teams: { id: string; name: string }[];
  shooters: { id: string; first_name: string; last_name: string; division_id: string | null; team_id: string | null; withdrawn: boolean; checked_in: boolean }[];
  squads: { id: string; number: number; is_practice: boolean; team_id: string | null; members: string[] }[];
  /** [shooter, station, target, 1 = broken, saved at, scored at (seconds), squad, staff, replaced an earlier score, corrected with a reason] */
  scores: [string, string, number, number, number, number, string, string | null, number, number][];
  confirmations: { squad_id: string; station_id: string; status: 'confirmed' | 'disputed' | 'resolved'; staff_id: string | null }[];
  disputes: { id: string; shooter_id: string; station_id: string; open: boolean; resolution: 'upheld' | 'changed' | null }[];
  line_rounds: {
    id: string; game_id: string; status: 'running' | 'final'; started_at: string; ended_at: string | null; staff_id: string | null; corrected: boolean;
    shooters: { id: string; stand: number; left: boolean; marks: Record<string, string> }[];
  }[];
  staff: { id: string; name: string; role: 'admin' | 'referee' | 'scorer' }[];
  side_games: SideGameState[];
  past: { id: string; name: string; date: string; side_money: number }[];
}

export interface ReportSource {
  raw: ReportRaw;
  /** The public standings of each earlier shoot, by event id (missing when there's no file). */
  pastStandings: Map<string, StandingsFile>;
  /** Demo: made-up scores, because nothing has been scored in this browser. */
  sample?: boolean;
}

/** Shooters and scores, worked out the same way for this shoot and for earlier ones. */
export interface ShootNumbers {
  shooters: number;
  finished: number;
  targets: number;
  average: number | null;
  averagePct: number | null;
  median: number | null;
  high: number | null;
}

export interface ReportPlace { rank: number; name: string; score: string; note?: string }
export interface ReportWinners { title: string; places: ReportPlace[] }

export interface StationRow {
  id: string;
  number: number;
  name: string;
  game: string | null;
  targets: number;
  shots: number;
  pct: number | null;
  /** Middle squad's minutes at the station. */
  minutes: number | null;
  hardest: { target: number; pct: number } | null;
}
export interface TargetRow { station: string; target: number; kind: string; shots: number; pct: number }
export interface KindRow { kind: string; label: string; shots: number; pct: number; pairs: { thrown: number; both: number; one: number; none: number } | null }
export interface SquadRow { number: number; start: number; end: number; minutes: number }
export interface VolunteerRow { id: string; name: string; role: string; targets: number; stations: number }
export interface SideRowReport { id: string; name: string; players: number; entries: number; entriesLabel: string; winners: string; money: number; payments: number }
export interface PastRow { id: string; name: string; date: string | null; current: boolean; numbers: ShootNumbers | null; sideMoney: number }

export interface ShootReport {
  closed: boolean;
  standings: StandingsFile;
  numbers: ShootNumbers;
  turnout: { registered: number; shot: number; finished: number; unfinished: number; noShow: number; withdrawn: number; checkedIn: number; squads: number };
  targetsThrown: number;
  hitPct: number | null;
  divisions: { name: string; shooters: number; average: number | null; high: number | null }[];
  /** Each game on its own targets, when the event has several. */
  games: { name: string; targets: number; shooters: number; average: number | null; high: number | null }[];
  winners: ReportWinners[];
  stations: StationRow[];
  hardest: TargetRow[];
  easiest: TargetRow[];
  kinds: KindRow[];
  day: {
    first: number | null; last: number | null;
    squads: SquadRow[]; averageSquadMinutes: number | null;
    disputes: { raised: number; upheld: number; changed: number; open: number };
    corrections: number; conflicts: number;
    volunteers: VolunteerRow[];
  };
  side: { games: SideRowReport[]; total: number; byMethod: { method: PayMethod; amount: number }[] };
  past: PastRow[];
}

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const median = (xs: readonly number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};
/** Too few shots say nothing about how hard a target is. */
const MIN_SHOTS = 5;

export function shootNumbers(s: StandingsFile): ShootNumbers {
  const shot = s.overall.filter((r) => !r.withdrawn && (r.total > 0 || r.finished || r.progress !== 'thru 0'));
  const done = shot.filter((r) => r.finished).map((r) => r.total);
  const average = mean(done);
  return {
    shooters: shot.length, finished: done.length, targets: s.courseTargets, average,
    averagePct: average !== null && s.courseTargets ? (average / s.courseTargets) * 100 : null,
    median: median(done), high: done.length ? Math.max(...done) : null,
  };
}

const KIND_LABELS: Record<string, string> = { single: 'Singles', report_pair: 'Report pairs', true_pair: 'True pairs', following_pair: 'Following pairs' };
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

/** The same inputs build-standings gives the boards (supabase/functions/build-standings/index.ts). */
function toStandings(raw: ReportRaw) {
  const e = raw.event;
  const real = raw.squads.filter((q) => !q.is_practice);
  const practice = new Set(raw.squads.filter((q) => q.is_practice).flatMap((q) => q.members));
  const squadOf = new Map(real.flatMap((q) => q.members.map((m) => [m, q] as const)));
  const lineRounds: LineRound[] = raw.line_rounds.map((r) => ({
    id: r.id, gameId: r.game_id, status: r.status, startedAt: r.started_at,
    shooters: r.shooters.filter((s) => !practice.has(s.id)).map((s) => ({ id: s.id, stand: s.stand, left: s.left, marks: s.marks })),
  }));
  const onLine = new Set(lineRounds.flatMap((r) => r.shooters.map((s) => s.id)));
  const teamName = new Map(raw.teams.map((t) => [t.id, t.name]));
  const usedTeams = new Set(raw.shooters.filter((s) => squadOf.has(s.id) && s.team_id).map((s) => s.team_id!));
  const stations: Station[] = raw.stations.map((s) => ({ id: s.id, number: s.number, name: s.name, targetCount: s.target_count, gameId: s.game_id }));
  const games: Game[] = raw.games.map((g) => ({
    id: g.id, name: g.name, gameType: g.game_type, sortOrder: g.sort_order, countsOverall: g.counts_overall, oneScorer: g.one_scorer, reentry: g.reentry,
  }));
  const shooters: Shooter[] = raw.shooters.filter((s) => squadOf.has(s.id) || onLine.has(s.id)).map((s) => ({
    id: s.id, firstName: s.first_name, lastName: s.last_name, isMinor: false, divisionId: s.division_id,
    teamId: e.team_mode === 'none' ? null : s.team_id, squadId: squadOf.get(s.id)?.id ?? null, withdrawn: s.withdrawn, gameOnly: !squadOf.has(s.id),
  }));
  // In the order they were saved, so the later of two clashing scores wins, as on the boards.
  const scores: ScoreRecord[] = raw.scores.map((r, i) => ({
    id: String(i).padStart(8, '0'), shooterId: r[0], stationId: r[1], targetNo: r[2], result: r[3] ? 'hit' : 'miss', kind: 'official', serverTs: iso(r[4]), supersedesId: null,
  }));
  const { standings } = buildStandings({
    event: { id: e.id, name: e.name, tieBreak: e.tie_break, lewisGroups: e.lewis_groups, teamBestN: e.team_best_n, adultNameFormat: e.adult_name_format },
    stations, games, lineRounds, shooters, scores,
    divisions: raw.divisions.map((d) => ({ id: d.id, name: d.name, sortOrder: d.sort_order, awardsDepth: d.awards_depth })),
    teams: e.team_mode === 'none' ? [] : raw.teams.filter((t) => usedTeams.has(t.id)).map((t) => {
      const q = e.team_mode === 'squads' ? real.find((x) => x.team_id === t.id) : undefined;
      return { id: t.id, name: q ? `${t.name} · Squad ${q.number}` : t.name };
    }),
    squads: real.map((q) => ({ id: q.id, number: q.number, teamName: q.team_id ? teamName.get(q.team_id) ?? null : null, shooterIds: q.members })),
    confirmations: raw.confirmations.map((c) => ({ squadId: c.squad_id, stationId: c.station_id, status: c.status })),
    disputes: raw.disputes.map((d) => ({ id: d.id, shooterId: d.shooter_id, stationId: d.station_id, open: d.open })),
  });
  const { results } = effectiveScores(lineRounds.length ? mergeLineRounds(scores, lineRounds, games, stations) : scores);
  return { standings, results, stations, games, shooters, squadOf, real, practice };
}

const usedGames = (raw: ReportRaw) => raw.games.filter((g) => raw.stations.some((s) => s.game_id === g.id));

function sideWinners(g: ReturnType<typeof buildSideGames>[number]): string {
  if (g.kind === 'elimination') {
    const done = g.rounds.filter((r) => r.status === 'done');
    const best = g.wins.filter((w) => w.won > 0 && w.won === g.wins[0]!.won);
    if (!best.length) return '—';
    return `${best.map((w) => w.name).join(', ')}${done.length > 1 ? ` (${best[0]!.won} of ${done.length} rounds)` : ''}`;
  }
  const first = g.rows.filter((r) => r.rank === 1);
  return first.length ? `${first.map((r) => r.name).join(', ')} (${formatSideScore(g, first[0]!.best)})` : '—';
}

export function buildReport({ raw, pastStandings }: ReportSource): ShootReport {
  const { standings, results, shooters, squadOf, real, practice } = toStandings(raw);
  const games = usedGames(raw);
  const several = games.length > 1;
  const counting = shooters.filter((s) => !s.withdrawn);

  // Turnout: everyone registered (the practice squad isn't), and who actually shot.
  const thrown = new Map<string, number>();
  for (const key of results.keys()) {
    const id = key.slice(0, key.indexOf('|'));
    thrown.set(id, (thrown.get(id) ?? 0) + 1);
  }
  const registered = raw.shooters.filter((s) => !practice.has(s.id));
  const active = registered.filter((s) => !s.withdrawn);
  const shot = active.filter((s) => thrown.has(s.id));
  const finishedIds = new Set(standings.overall.filter((r) => r.finished).map((r) => r.shooterId));
  // Someone who only shot a game outside High Overall isn't an unfinished round.
  const onlyGame = new Set(shooters.filter((s) => s.gameOnly).map((s) => s.id));
  const finished = shot.filter((s) => finishedIds.has(s.id)).length;
  const unfinished = shot.filter((s) => !finishedIds.has(s.id) && !(several && onlyGame.has(s.id))).length;

  // Stations, targets and how they're thrown.
  const tally = { thrown: 0, hit: 0 };
  const targetRows: TargetRow[] = [];
  const kinds = new Map<string, { shots: number; hits: number; both: number; one: number; none: number }>();
  const perStation = new Map<string, { shots: number; hits: number; hardest: StationRow['hardest'] }>();
  for (const st of raw.stations) {
    const gameName = several ? games.find((g) => g.id === st.game_id)?.name : null;
    const label = `${gameName ? `${gameName} · ` : ''}${st.number}${st.name ? ` ${st.name}` : ''}`;
    const row = { shots: 0, hits: 0, hardest: null as StationRow['hardest'] };
    const at = (shooter: string, t: number): Result | undefined => results.get(targetKey(shooter, st.id, t));
    const kindOf: string[] = st.presentations.flatMap((p) => Array.from({ length: p.target_count }, () => p.kind));
    for (let t = 1; t <= st.target_count; t++) {
      let shots = 0;
      let hits = 0;
      for (const s of counting) {
        const r = at(s.id, t);
        if (!r) continue;
        shots++;
        if (r === 'hit') hits++;
      }
      row.shots += shots;
      row.hits += hits;
      if (!shots) continue;
      const pct = (hits / shots) * 100;
      if (!row.hardest || pct < row.hardest.pct) row.hardest = { target: t, pct };
      targetRows.push({ station: label, target: t, kind: kindOf.length === st.target_count ? kindOf[t - 1]! : '', shots, pct });
    }
    let first = 1;
    if (kindOf.length === st.target_count) {
      for (const p of st.presentations) {
        const k = kinds.get(p.kind) ?? { shots: 0, hits: 0, both: 0, one: 0, none: 0 };
        for (const s of counting) {
          const got = Array.from({ length: p.target_count }, (_, i) => at(s.id, first + i));
          k.shots += got.filter(Boolean).length;
          const hits = got.filter((r) => r === 'hit').length;
          k.hits += hits;
          if (got.length === 2 && got.every(Boolean)) k[hits === 2 ? 'both' : hits === 1 ? 'one' : 'none']++;
        }
        kinds.set(p.kind, k);
        first += p.target_count;
      }
    }
    tally.thrown += row.shots;
    tally.hit += row.hits;
    perStation.set(st.id, row);
  }

  // Time: first to last target, leaving out corrections made later.
  const bySquad = new Map<string, { start: number; end: number }>();
  const bySquadStation = new Map<string, { station: string; start: number; end: number }>();
  let firstShot = Infinity;
  let lastShot = -Infinity;
  const grow = <T extends { start: number; end: number }>(m: Map<string, T>, key: string, at: number, make: () => T) => {
    const x = m.get(key);
    if (!x) m.set(key, make());
    else { x.start = Math.min(x.start, at); x.end = Math.max(x.end, at); }
  };
  const realIds = new Set(real.map((q) => q.id));
  const staffWork = new Map<string, { targets: number; stations: Set<string> }>();
  const work = (id: string | null) => {
    if (!id) return null;
    const w = staffWork.get(id) ?? { targets: 0, stations: new Set<string>() };
    staffWork.set(id, w);
    return w;
  };
  for (const [shooter, station, , , , at, squad, staff, replaced] of raw.scores) {
    if (practice.has(shooter) || !realIds.has(squad)) continue;
    const w = work(staff);
    if (w) { w.targets++; w.stations.add(`${squad}|${station}`); }
    if (replaced) continue;
    firstShot = Math.min(firstShot, at);
    lastShot = Math.max(lastShot, at);
    grow(bySquad, squad, at, () => ({ start: at, end: at }));
    grow(bySquadStation, `${squad}|${station}`, at, () => ({ station, start: at, end: at }));
  }
  const gameStations = (id: string) => raw.stations.filter((s) => s.game_id === id);
  for (const r of raw.line_rounds) {
    const players = r.shooters.filter((s) => !practice.has(s.id));
    if (!players.length) continue;
    const w = work(r.staff_id);
    if (w) {
      w.targets += players.reduce((n, s) => n + Object.values(s.marks).reduce((m, x) => m + [...x].filter((c) => c !== '-').length, 0), 0);
      w.stations.add(`round ${r.id}`);
    }
    const start = Date.parse(r.started_at) / 1000;
    firstShot = Math.min(firstShot, start);
    lastShot = Math.max(lastShot, r.ended_at ? Date.parse(r.ended_at) / 1000 : start);
  }
  const squads: SquadRow[] = real.flatMap((q) => {
    const t = bySquad.get(q.id);
    return t ? [{ number: q.number, start: t.start, end: t.end, minutes: (t.end - t.start) / 60 }] : [];
  }).sort((a, b) => a.start - b.start || a.number - b.number);
  // A squad that came back on another day or after a long break doesn't have a pace.
  const paced = squads.filter((q) => q.minutes > 0 && q.minutes < 12 * 60).map((q) => q.minutes);
  const stationMinutes = (id: string) =>
    median([...bySquadStation.values()].filter((x) => x.station === id && x.end > x.start && x.end - x.start < 4 * 3600).map((x) => (x.end - x.start) / 60));

  const stations: StationRow[] = raw.stations.map((s) => {
    const r = perStation.get(s.id)!;
    const g = games.find((x) => x.id === s.game_id);
    return {
      id: s.id, number: s.number, name: s.name, game: several ? g?.name ?? null : null, targets: s.target_count, shots: r.shots,
      pct: r.shots ? (r.hits / r.shots) * 100 : null, minutes: stationMinutes(s.id),
      hardest: s.target_count > 1 ? r.hardest : null,
    };
  });
  const enough = targetRows.filter((t) => t.shots >= Math.min(MIN_SHOTS, Math.max(1, shot.length)));
  const byPct = [...enough].sort((a, b) => a.pct - b.pct || b.shots - a.shots);

  // Winners: what gets announced. Ties share a place.
  const places = (rows: { rank: number; name: string; total: number; withdrawn?: boolean; shootOff?: boolean; progress?: string }[], depth: number, targets: number | null, skip?: (r: { progress?: string }) => boolean): ReportPlace[] =>
    rows.filter((r) => !r.withdrawn && r.rank > 0 && r.rank <= depth && !(skip?.(r) ?? false)).map((r) => ({
      rank: r.rank, name: r.name, score: targets ? `${r.total}/${targets}` : String(r.total), ...(r.shootOff ? { note: 'tied, shoot-off' } : {}),
    }));
  const notStarted = (r: { progress?: string }) => r.progress === 'thru 0';
  const winners: ReportWinners[] = [
    { title: several ? 'High Overall' : 'Overall', places: places(standings.overall, 3, standings.courseTargets, notStarted) },
    ...standings.divisions.map((d) => ({ title: d.name, places: places(d.rows, d.awardsDepth, standings.courseTargets, notStarted) })),
    { title: 'Teams', places: places(standings.teams.filter((t) => t.total > 0), 3, null) },
    ...(standings.lewis ?? []).map((l) => ({ title: `Lewis Class ${l.group}`, places: places(l.rows, 1, standings.courseTargets, notStarted) })),
    ...(standings.games ?? []).map((g) => ({ title: g.name, places: places(g.rows, 3, g.targets, notStarted) })),
  ].filter((w) => w.places.length > 0);

  const group = (name: string, all: StandingsFile['overall']) => {
    const rows = all.filter((r) => !r.withdrawn && !notStarted(r));
    const done = rows.filter((r) => r.finished).map((r) => r.total);
    return { name, shooters: rows.length, average: mean(done), high: done.length ? Math.max(...done) : null };
  };
  const divisions = standings.divisions.map((d) => group(d.name, d.rows)).filter((d) => d.shooters > 0);
  const perGame = (standings.games ?? []).map((g) => ({ ...group(g.name, g.rows), targets: g.targets }));

  // Side games.
  const boards = buildSideGames(raw.side_games);
  const sideGames: SideRowReport[] = raw.side_games.map((g, i) => {
    const rounds = g.rounds.filter((r) => r.status === 'done').length;
    const entries = g.kind === 'elimination' ? rounds : g.try_log?.length ?? 0;
    return {
      id: g.id, name: g.name, players: g.players.length, entries, entriesLabel: g.kind === 'elimination' ? 'rounds' : 'tries',
      winners: sideWinners(boards[i]!), money: moneyTotals(g.payments ?? []).total, payments: g.payments?.length ?? 0,
    };
  });
  const money = moneyTotals(raw.side_games.flatMap((g) => g.payments ?? []));

  const numbers = shootNumbers(standings);
  const roleName = { admin: 'Organizer', referee: 'Referee', scorer: 'Scorer' } as const;
  const staffById = new Map(raw.staff.map((s) => [s.id, s]));
  return {
    closed: raw.event.status === 'locked',
    standings, numbers, divisions, games: perGame, winners, stations,
    turnout: {
      registered: registered.length, shot: shot.length, finished, unfinished, noShow: active.length - shot.length, withdrawn: registered.length - active.length,
      checkedIn: registered.filter((s) => s.checked_in).length, squads: real.filter((q) => q.members.some((m) => thrown.has(m) && squadOf.has(m))).length,
    },
    targetsThrown: tally.thrown,
    hitPct: tally.thrown ? (tally.hit / tally.thrown) * 100 : null,
    hardest: byPct.slice(0, 5),
    easiest: [...byPct].reverse().slice(0, 5),
    kinds: ['single', 'report_pair', 'true_pair', 'following_pair'].flatMap((kind): KindRow[] => {
      const k = kinds.get(kind);
      const pairs = k ? k.both + k.one + k.none : 0;
      return k?.shots ? [{ kind, label: KIND_LABELS[kind]!, shots: k.shots, pct: (k.hits / k.shots) * 100, pairs: pairs ? { thrown: pairs, both: k.both, one: k.one, none: k.none } : null }] : [];
    }),
    day: {
      first: firstShot === Infinity ? null : firstShot, last: lastShot === -Infinity ? null : lastShot,
      squads, averageSquadMinutes: mean(paced),
      disputes: {
        raised: raw.disputes.length, open: raw.disputes.filter((d) => d.open).length,
        upheld: raw.disputes.filter((d) => d.resolution === 'upheld').length, changed: raw.disputes.filter((d) => d.resolution === 'changed').length,
      },
      corrections: raw.scores.filter((s) => s[9] && !practice.has(s[0])).length + raw.line_rounds.filter((r) => r.corrected).length,
      conflicts: standings.conflictCount,
      volunteers: [...staffWork].map(([id, w]): VolunteerRow => {
        const s = staffById.get(id);
        return { id, name: s?.name.trim() || 'No name given', role: s ? roleName[s.role] : '', targets: w.targets, stations: w.stations.size };
      }).sort((a, b) => b.targets - a.targets || a.name.localeCompare(b.name)),
    },
    side: { games: sideGames, total: money.total, byMethod: [...money.byMethod].map(([method, amount]) => ({ method, amount })) },
    past: raw.past.length === 0 ? [] : [
      { id: raw.event.id, name: raw.event.name, date: raw.event.event_date, current: true, numbers, sideMoney: money.total },
      ...raw.past.map((p) => {
        const file = pastStandings.get(p.id);
        return { id: p.id, name: p.name, date: p.date, current: false, numbers: file ? shootNumbers(file) : null, sideMoney: Number(p.side_money) };
      }),
    ],
  };
}

// ---------------------------------------------------------------------------
// Spreadsheets
// ---------------------------------------------------------------------------

/** Quotes what needs it, and stops a name like "=SUM(A1)" from running as a formula. */
export function csv(rows: readonly (readonly (string | number | null)[])[]): string {
  const cell = (v: string | number | null) => {
    if (v === null) return '';
    if (typeof v === 'number') return String(v);
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** One row per shooter: place, name, division, team, squad, total, each game, each station. */
export function scoresCsv(source: ReportSource): string {
  const { raw } = source;
  const { standings, results, shooters, squadOf } = toStandings(raw);
  const games = usedGames(raw);
  const several = games.length > 1;
  const divisions = new Map(raw.divisions.map((d) => [d.id, d.name]));
  const teams = new Map(raw.teams.map((t) => [t.id, t.name]));
  const overall = new Map(standings.overall.map((r) => [r.shooterId, r]));
  const byId = new Map(shooters.map((s) => [s.id, s]));
  const hits = (shooter: string, station: ReportRaw['stations'][number]) => {
    const got = Array.from({ length: station.target_count }, (_, i) => results.get(targetKey(shooter, station.id, i + 1))).filter(Boolean);
    return got.length ? got.filter((r) => r === 'hit').length : null;
  };
  const sum = (shooter: string, list: ReportRaw['stations']) => {
    const got = list.map((s) => hits(shooter, s)).filter((n): n is number => n !== null);
    return got.length ? got.reduce((a, b) => a + b, 0) : null;
  };
  const gameName = new Map(games.map((g) => [g.id, g.name]));
  const order = [...standings.overall.map((r) => r.shooterId), ...shooters.filter((s) => !overall.has(s.id)).map((s) => s.id)];
  return csv([
    ['Place', 'First name', 'Last name', 'Division', 'Team', 'Squad', 'Status', several ? 'High Overall' : 'Total', 'Out of',
      ...(several ? games.map((g) => g.name) : []),
      ...raw.stations.map((s) => `${several ? `${gameName.get(s.game_id)} ` : ''}Station ${s.number}${s.name && s.name !== `Station ${s.number}` ? ` ${s.name}` : ''} (${s.target_count})`)],
    ...order.map((id) => {
      const s = byId.get(id)!;
      const r = overall.get(id);
      const started = raw.stations.some((st) => hits(id, st) !== null);
      return [
        r && !r.withdrawn && started ? r.rank : null, s.firstName, s.lastName,
        s.divisionId ? divisions.get(s.divisionId) ?? '' : '', s.teamId ? teams.get(s.teamId) ?? '' : '', squadOf.get(id)?.number ?? null,
        s.withdrawn ? 'Withdrawn' : !started ? 'Did not shoot' : !r ? 'Game only' : r.finished ? 'Finished' : 'Not finished',
        r && started ? r.total : null, r ? standings.courseTargets : null,
        ...(several ? games.map((g) => sum(id, raw.stations.filter((st) => st.game_id === g.id))) : []),
        ...raw.stations.map((st) => hits(id, st)),
      ];
    }),
  ]);
}

/** One row per payment taken in side games, then a total. */
export function moneyCsv(raw: ReportRaw): string {
  const rows = raw.side_games.flatMap((g) => (g.payments ?? []).map((p) => {
    const at = new Date(p.at);
    return [g.name, g.players.find((x) => x.id === p.player)?.name ?? '', Number(p.amount), p.method, at.toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' }), p.note ?? ''];
  }));
  const total = rows.reduce((n, r) => n + (r[2] as number), 0);
  return csv([['Game', 'Player', 'Amount', 'Paid by', 'When', 'Note'], ...rows, ['Total', '', Math.round(total * 100) / 100, '', '', '']]);
}
