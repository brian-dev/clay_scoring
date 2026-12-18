import type { EventSetup } from '../admin/adminApi.ts';
import { demoPack, readDemoStore } from '../lib/demoApi.ts';
import { demoLineRounds } from '../lib/demoLine.ts';
import type { SideState } from '../side/sideApi.ts';
import { buildReport, type ReportRaw, type ReportSource } from './report.ts';

/** Same numbers every time, so the sample doesn't change between visits. */
function dice(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** Demo report: what's been scored in this browser, or a sample shoot when nothing has. */
export function demoReport(setup: EventSetup, side: SideState): ReportSource {
  const pack = demoPack();
  const info = new Map(pack.stations.map((s) => [s.info.id, s.info]));
  const store = readDemoStore();
  const taps = store.taps.filter((t) => t.kind !== 'practice');
  const replaced = new Set(taps.map((t) => t.supersedes_id).filter(Boolean));
  const lines = setup.games.flatMap((g) => demoLineRounds(g.id));
  const sample = taps.length === 0 && lines.length === 0;
  const e = setup.event;
  const members = [...setup.squads.flatMap((q) => q.members), ...setup.unsquadded];
  const raw: ReportRaw = {
    event: {
      id: e.id, name: e.name, venue: e.venue, event_date: e.eventDate, status: e.status, locked_at: e.status === 'locked' ? new Date().toISOString() : null,
      tie_break: e.tieBreak, lewis_groups: e.lewisGroups, team_best_n: e.teamBestN, adult_name_format: e.adultNameFormat, team_mode: e.teamMode,
    },
    games: setup.games.map((g) => ({ id: g.id, name: g.name, game_type: g.gameType, sort_order: g.sortOrder, one_scorer: g.oneScorer, reentry: g.reentry, counts_overall: g.countsOverall })),
    stations: setup.stations.map((s) => ({
      id: s.id, number: s.number, name: s.name, target_count: s.targetCount, game_id: s.gameId,
      presentations: (info.get(s.id)?.presentations ?? []).map((p) => ({ kind: p.kind, target_count: p.target_count })),
    })),
    divisions: setup.divisions.map((d) => ({ id: d.id, name: d.name, sort_order: d.sortOrder, awards_depth: d.awardsDepth })),
    teams: setup.teams,
    shooters: members.map((m) => ({
      id: m.shooterId, first_name: m.firstName, last_name: m.lastName, division_id: m.divisionId, team_id: m.teamId, withdrawn: m.withdrawn, checked_in: m.checkedIn,
    })),
    squads: setup.squads.map((q) => ({ id: q.id, number: q.number, is_practice: q.isPractice, team_id: q.teamId, members: q.members.map((m) => m.shooterId) })),
    scores: taps.filter((t) => !replaced.has(t.id)).map((t) => {
      const saved = Math.round(Date.parse(t.serverTs) / 1000);
      return [t.shooter_id, t.station_id, t.target_no, t.result === 'hit' ? 1 : 0, saved, Math.min(saved, Math.round(Date.parse(t.device_ts) / 1000)), t.squad_id, 'demo-staff', t.supersedes_id ? 1 : 0, t.reason ? 1 : 0];
    }),
    confirmations: store.confirmed.map((c) => ({ squad_id: c.split('|')[0]!, station_id: c.split('|')[1]!, status: 'confirmed', staff_id: 'demo-staff' })),
    disputes: store.disputes.map((d) => ({ id: d.id, shooter_id: d.shooterId, station_id: d.stationId, open: !d.resolved, resolution: d.resolved ? 'upheld' : null })),
    line_rounds: lines.map((r) => ({
      id: r.id, game_id: r.gameId, status: r.status, started_at: r.startedAt, ended_at: null, staff_id: 'demo-staff', corrected: false,
      shooters: r.shooters.map((s) => ({ id: s.id, stand: s.stand, left: !!s.left, marks: s.marks })),
    })),
    staff: [{ id: 'demo-staff', name: 'Demo scorer', role: 'scorer' }],
    side_games: side.games,
    past: [],
  };
  if (!sample) return { raw, pastStandings: new Map() };

  // A finished shoot: squads start on different stations and walk the course.
  const roll = dice(20270410);
  const fill = (level: number): ReportRaw => {
    const scores: ReportRaw['scores'] = [];
    const confirmations: ReportRaw['confirmations'] = [];
    const real = raw.squads.filter((q) => !q.is_practice);
    const start = Date.parse('2027-04-10T09:00:00') / 1000;
    real.forEach((q, qi) => {
      let at = start + qi * 240;
      raw.stations.forEach((_, i) => {
        const st = raw.stations[(i + qi * 2) % raw.stations.length]!;
        const hard = [0, 0.1, 0.2, 0.05, 0.14][(st.number - 1) % 5]!;
        for (const id of q.members) {
          const skill = level - hard + ((id.charCodeAt(id.length - 1) * 7) % 20) / 100;
          for (let t = 1; t <= st.target_count; t++) {
            at += 9 + Math.round(roll() * 8) + (st.number === 3 ? 6 : 0);
            scores.push([id, st.id, t, roll() < skill - (t % 2 ? 0 : 0.08) ? 1 : 0, at, at, q.id, `demo-v${st.number}`, 0, 0]);
          }
        }
        confirmations.push({ squad_id: q.id, station_id: st.id, status: 'confirmed', staff_id: `demo-v${st.number}` });
        at += 240;
      });
    });
    return { ...raw, scores, confirmations };
  };
  const now = fill(0.78);
  now.staff = ['Pat M.', 'Chris L.', 'Dana R.', 'Sam T.', 'Alex W.'].map((name, i) => ({ id: `demo-v${i + 1}`, name, role: 'scorer' }));
  if (!now.side_games.length) {
    now.side_games = [
      {
        id: 'sg1', name: 'Flurry', kind: 'count', preset: 'flurry', targets: 25, status: 'closed', rounds: [],
        players: [{ id: 'p1', name: 'Ray Delgado', is_group: false, best: 19, tries: 2, paid: 20 }, { id: 'p2', name: 'Sara Vance', is_group: false, best: 21, tries: 1, paid: 10 }, { id: 'p3', name: 'Gus Holloway', is_group: false, best: 16, tries: 3, paid: 30 }],
        try_log: ['p1', 'p1', 'p2', 'p3', 'p3', 'p3'].map((player, i) => ({ id: `t${i}`, player, score: 15 + i, at: '2027-04-10T13:00:00' })),
        payments: [['p1', 20, 'cash'], ['p2', 10, 'card'], ['p3', 30, 'cash']].map(([player, amount, method], i) => ({ id: `m${i}`, player: player as string, amount: amount as number, method: method as 'cash' | 'card', note: null, at: '2027-04-10T13:00:00' })),
      },
      {
        id: 'sg2', name: 'Long Bird', kind: 'distance', preset: 'long_bird', status: 'closed', rounds: [],
        players: [{ id: 'p4', name: 'Tom Barrera', is_group: false, best: 62, tries: 2, paid: 10 }, { id: 'p5', name: 'Wyatt Tate', is_group: false, best: 55, tries: 2, paid: 10 }],
        try_log: ['p4', 'p4', 'p5', 'p5'].map((player, i) => ({ id: `u${i}`, player, score: 50 + i, at: '2027-04-10T14:00:00' })),
        payments: ['p4', 'p5'].map((player, i) => ({ id: `n${i}`, player, amount: 10, method: 'cash' as const, note: null, at: '2027-04-10T14:00:00' })),
      },
    ];
  }
  now.past = [{ id: 'demo-2026', name: 'Cedar Creek Classic 2026', date: '2026-04-11', side_money: 55 }, { id: 'demo-2025', name: 'Cedar Creek Classic 2025', date: '2025-04-12', side_money: 40 }];
  const earlier = (level: number, shooters: number) => {
    const r = fill(level);
    const gone = new Set(r.squads.filter((q) => !q.is_practice).flatMap((q) => q.members).slice(shooters));
    return buildReport({ raw: { ...r, scores: r.scores.filter((s) => !gone.has(s[0])), past: [] }, pastStandings: new Map() }).standings;
  };
  return { raw: now, pastStandings: new Map([['demo-2026', earlier(0.74, 9)], ['demo-2025', earlier(0.7, 7)]]), sample: true };
}
