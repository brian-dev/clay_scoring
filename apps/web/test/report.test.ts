import { describe, expect, it } from 'vitest';
import { buildReport, csv, moneyCsv, scoresCsv, type ReportRaw, type ReportSource } from '../src/report/report.ts';

const T0 = Date.parse('2027-04-10T14:00:00Z') / 1000;
const src = (raw: ReportRaw): ReportSource => ({ raw, pastStandings: new Map() });

/** Two squads, two stations of a true pair each, plus a withdrawn shooter, a no-show and a practice squad. */
function raw(): ReportRaw {
  const sh = (id: string, first: string, extra = {}) => ({ id, first_name: first, last_name: 'X', division_id: 'd1', team_id: null, withdrawn: false, checked_in: true, ...extra });
  const scores: ReportRaw['scores'] = [];
  const add = (who: string, squad: string, station: string, marks: string, at: number, extra: [number, number] = [0, 0]) =>
    [...marks].forEach((m, i) => scores.push([who, station, i + 1, m === 'H' ? 1 : 0, T0 + at + i, T0 + at + i, squad, 'v1', ...extra]));
  add('a', 'q1', 's1', 'HH', 0); add('b', 'q1', 's1', 'HM', 60); add('a', 'q1', 's2', 'HH', 600); add('b', 'q1', 's2', 'MM', 660);
  add('c', 'q2', 's1', 'HM', 300);
  add('w', 'q2', 's1', 'MM', 320);
  add('p', 'q99', 's1', 'MM', -5000);
  scores.push(['b', 's2', 1, 1, T0 + 9000, T0 + 9000, 'q1', 'ref', 1, 1]); // corrected much later
  scores.splice(scores.findIndex((s) => s[0] === 'b' && s[1] === 's2' && s[2] === 1 && !s[9]), 1);
  return {
    event: { id: 'e', name: 'Test Shoot', venue: null, event_date: '2027-04-10', status: 'locked', locked_at: null, tie_break: 'countback', lewis_groups: null, team_best_n: null, adult_name_format: 'full', team_mode: 'none' },
    games: [{ id: 'g', name: 'Sporting clays', game_type: 'sporting', sort_order: 0, one_scorer: false, reentry: false, counts_overall: true }],
    stations: ['s1', 's2'].map((id, i) => ({ id, number: i + 1, name: `Station ${i + 1}`, target_count: 2, game_id: 'g', presentations: [{ kind: 'true_pair', target_count: 2 }] })),
    divisions: [{ id: 'd1', name: 'Adult', sort_order: 0, awards_depth: 3 }],
    teams: [],
    shooters: [sh('a', 'Ann'), sh('b', 'Bo'), sh('c', 'Cy'), sh('n', 'Nan', { checked_in: false }), sh('w', 'Will', { withdrawn: true }), sh('p', 'Practice')],
    squads: [
      { id: 'q1', number: 1, is_practice: false, team_id: null, members: ['a', 'b'] }, { id: 'q2', number: 2, is_practice: false, team_id: null, members: ['c', 'n', 'w'] },
      { id: 'q99', number: 99, is_practice: true, team_id: null, members: ['p'] },
    ],
    scores, confirmations: [], line_rounds: [], past: [],
    disputes: [{ id: 'x', shooter_id: 'b', station_id: 's2', open: false, resolution: 'changed' }],
    staff: [{ id: 'v1', name: 'Pat', role: 'scorer' }, { id: 'ref', name: 'Rae', role: 'referee' }],
    side_games: [],
  };
}

describe('shoot report', () => {
  it('counts who came, who finished, and leaves out practice and withdrawn shooters', () => {
    const r = buildReport(src(raw()));
    expect(r.turnout).toMatchObject({ registered: 5, shot: 3, finished: 2, unfinished: 1, noShow: 1, withdrawn: 1, squads: 2 });
    // Ann 4, Bo 2 finished; Cy didn't.
    expect(r.numbers).toMatchObject({ shooters: 3, finished: 2, targets: 4, average: 3, averagePct: 75, median: 3, high: 4 });
    expect(r.winners[0]).toEqual({ title: 'Overall', places: [{ rank: 1, name: 'Ann X', score: '4/4' }, { rank: 2, name: 'Bo X', score: '2/4' }, { rank: 3, name: 'Cy X', score: '1/4' }] });
  });

  it('works out stations, targets and pairs', () => {
    const r = buildReport(src(raw()));
    expect(r.targetsThrown).toBe(10);
    expect(r.hitPct).toBe(70);
    expect(r.stations[0]).toMatchObject({ number: 1, shots: 6, hardest: { target: 2 }, game: null });
    expect(r.stations[0]!.pct).toBeCloseTo(66.67, 1);
    expect(r.stations[0]!.hardest!.pct).toBeCloseTo(33.33, 1);
    expect(r.kinds).toEqual([{ kind: 'true_pair', label: 'True pairs', shots: 10, pct: 70, pairs: { thrown: 5, both: 2, one: 3, none: 0 } }]);
  });

  it('times squads by their targets, not by corrections made later', () => {
    const { day } = buildReport(src(raw()));
    expect(day.first).toBe(T0);
    expect(day.last).toBe(T0 + 661);
    expect(day.squads.map((q) => [q.number, Math.round(q.minutes)])).toEqual([[1, 11], [2, 0]]);
    expect(day).toMatchObject({ corrections: 1, conflicts: 0, disputes: { raised: 1, changed: 1, upheld: 0, open: 0 } });
    expect(day.volunteers.map((v) => [v.name, v.targets])).toEqual([['Pat', 11], ['Rae', 1]]);
  });

  it('adds up side game money by game and by how it was paid', () => {
    const x = raw();
    const pay = (id: string, player: string | null, amount: number, method: 'cash' | 'card') => ({ id, player, amount, method, note: null, at: '2027-04-10T15:00:00Z' });
    x.side_games = [
      { id: 'f', name: 'Flurry', kind: 'count', preset: 'flurry', targets: 25, status: 'closed', rounds: [], players: [{ id: '1', name: 'Ann X', is_group: false, best: 20 }, { id: '2', name: 'Bo X', is_group: false, best: 20 }],
        try_log: [{ id: 't', player: '1', score: 20, at: '' }, { id: 'u', player: '2', score: 20, at: '' }, { id: 'v', player: '2', score: 9, at: '' }], payments: [pay('a', '1', 10, 'cash'), pay('b', null, 5.5, 'card')] },
      { id: 'k', name: 'Knockout', kind: 'elimination', preset: 'knockout', status: 'closed', players: [{ id: '1', name: 'Ann X', is_group: false }, { id: '2', name: 'Bo X', is_group: false }],
        rounds: [{ id: 'r', no: 1, status: 'done', players: [{ player: '1', line: 1, strikes: 1, out: 1 }, { player: '2', line: 2, strikes: 0 }] }], payments: [pay('c', '1', 4, 'cash')] },
    ];
    const { side } = buildReport(src(x));
    expect(side.total).toBe(19.5);
    expect(side.byMethod).toEqual([{ method: 'cash', amount: 14 }, { method: 'card', amount: 5.5 }]);
    expect(side.games).toMatchObject([
      { name: 'Flurry', players: 2, entries: 3, winners: 'Ann X, Bo X (20/25)', money: 15.5 }, { name: 'Knockout', entries: 1, entriesLabel: 'rounds', winners: 'Bo X', money: 4 },
    ]);
    expect(moneyCsv(x).trim().split('\r\n').at(-1)).toBe('Total,,19.5,,,');
  });

  it('counts 5-Stand rounds scored by one person, in their own game', () => {
    const x = raw();
    x.games.push({ id: 'five', name: '5-Stand', game_type: 'five_stand', sort_order: 1, one_scorer: true, reentry: true, counts_overall: false });
    x.stations.push({ id: 'f1', number: 3, name: 'Stand 1', target_count: 1, game_id: 'five', presentations: [{ kind: 'single', target_count: 1 }] });
    x.shooters.push({ id: 'z', first_name: 'Zoe', last_name: 'X', division_id: null, team_id: null, withdrawn: false, checked_in: false });
    x.line_rounds = [{ id: 'r', game_id: 'five', status: 'final', started_at: new Date((T0 + 700) * 1000).toISOString(), ended_at: new Date((T0 + 1000) * 1000).toISOString(), staff_id: 'v1', corrected: false,
      shooters: [{ id: 'z', stand: 1, left: false, marks: { f1: 'H' } }, { id: 'a', stand: 2, left: false, marks: { f1: 'M' } }] }];
    const r = buildReport(src(x));
    expect(r.numbers).toMatchObject({ targets: 4, finished: 2, average: 3 });
    expect(r.turnout).toMatchObject({ registered: 6, shot: 4, unfinished: 1 });
    expect(r.winners.find((w) => w.title === '5-Stand')!.places[0]).toMatchObject({ name: 'Zoe X', score: '1/1' });
    expect(r.day.last).toBe(T0 + 1000);
    expect(r.games).toEqual([{ name: 'Sporting clays', targets: 4, shooters: 3, average: 3, high: 4 }, { name: '5-Stand', targets: 1, shooters: 2, average: 0.5, high: 1 }]);
    expect(scoresCsv(src(x))).toContain(',Zoe,X,,,,Game only,');
  });

  it('compares with earlier shoots, and copes when one has no file', () => {
    const earlier = buildReport(src(raw())).standings;
    const x = raw();
    x.past = [{ id: 'old', name: 'Last year', date: '2026-04-11', side_money: 40 }, { id: 'lost', name: 'Older', date: '2025-04-11', side_money: 0 }];
    const { past } = buildReport({ raw: x, pastStandings: new Map([['old', earlier]]) });
    expect(past.map((p) => [p.name, p.current, p.numbers?.averagePct ?? null, p.sideMoney])).toEqual([['Test Shoot', true, 75, 0], ['Last year', false, 75, 40], ['Older', false, null, 0]]);
  });

  it('an event nobody has shot gives an empty report, not an error', () => {
    const x = raw();
    x.scores = [];
    x.disputes = [];
    const r = buildReport(src(x));
    expect(r.winners).toEqual([]);
    expect(r.numbers.average).toBeNull();
    expect(r.day.first).toBeNull();
    expect(scoresCsv(src(x))).toContain('Did not shoot');
  });

  it('writes a spreadsheet with a column per station, safe to open', () => {
    const lines = scoresCsv(src(raw())).trim().split('\r\n');
    expect(lines[0]).toBe('Place,First name,Last name,Division,Team,Squad,Status,Total,Out of,Station 1 (2),Station 2 (2)');
    expect(lines[1]).toBe('1,Ann,X,Adult,,1,Finished,4,4,2,2');
    expect(lines.some((l) => l.startsWith(',Will,X,Adult,,2,Withdrawn'))).toBe(true);
    expect(lines.some((l) => l.includes('Practice'))).toBe(false);
    expect(csv([['=1+1', 'a,"b"', null, -3]])).toBe(`'=1+1,"a,""b""",,-3\r\n`);
  });
});
