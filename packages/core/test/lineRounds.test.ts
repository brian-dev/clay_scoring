import { describe, expect, it } from 'vitest';
import {
  buildStandings, countingRound, lineHits, lineTurns, mergeLineRounds, nextTurn, setMarks, turnMarks,
  type LineRound, type LineShooter, type LineStand, type Shooter, type StandingsInput,
} from '../src/index.ts';

const stands: LineStand[] = [1, 2, 3, 4, 5].map((n) => ({ id: `f${n}`, name: `Stand ${n}`, targetCount: 5, turns: [1, 2, 2] }));
const line = (ids: string[], marks = ''): LineShooter[] => ids.map((id, i) => ({ id, stand: i + 1, marks: marks ? Object.fromEntries(stands.map((s) => [s.id, marks])) : {} }));

describe('5-Stand order', () => {
  it('down the line by turn: everyone\'s single, then each pair, then the line moves one stand right', () => {
    const t = lineTurns(stands, line(['a', 'b', 'c', 'd', 'e']), 'turns');
    expect(t).toHaveLength(5 * 5 * 3);
    expect(t.slice(0, 6).map((x) => [x.shooter, x.stand, x.turn])).toEqual([[0, 0, 0], [1, 1, 0], [2, 2, 0], [3, 3, 0], [4, 4, 0], [0, 0, 1]]);
    expect(t[5]).toMatchObject({ first: 2, count: 2 });
    // Second rotation: the leader still shoots first, now on stand 2; stand 5 walked back to stand 1.
    expect(t.slice(15, 20).map((x) => [x.shooter, x.stand])).toEqual([[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]]);
  });
  it('all five at once: each shooter finishes their stand before the next one starts', () => {
    const t = lineTurns(stands, line(['a', 'b']), 'stand');
    expect(t.slice(0, 7).map((x) => [x.rotation, x.shooter, x.stand, x.turn])).toEqual([[0, 0, 0, 0], [0, 0, 0, 1], [0, 0, 0, 2], [0, 1, 1, 0], [0, 1, 1, 1], [0, 1, 1, 2], [1, 0, 1, 0]]);
  });
  it('everyone shoots every stand once, whatever stands they start on', () => {
    for (const order of ['turns', 'stand'] as const) {
      const shooters = [{ stand: 2 }, { stand: 5 }, { stand: 3 }];
      const t = lineTurns(stands, shooters, order);
      for (let i = 0; i < 3; i++) {
        const seen = t.filter((x) => x.shooter === i).map((x) => `${x.stand}:${x.turn}`);
        expect(new Set(seen).size).toBe(15);
      }
    }
  });
  it('walks to the next unscored turn, passes over someone who left, and ends', () => {
    let s = line(['a', 'b']);
    const t = lineTurns(stands, s, 'turns');
    s = setMarks(s, 0, stands[0]!, 1, 'H');
    expect(nextTurn(t, stands, s)).toBe(1);
    expect(turnMarks(t[0]!, stands, s)).toBe('H');
    s = setMarks(s, 0, stands[0]!, 2, 'HM');
    expect(s[0]!.marks.f1).toBe('HHM--');
    expect(lineHits(s[0]!)).toBe(2);
    s = s.map((x, i) => (i === 1 ? { ...x, left: true } : x));
    expect(t[nextTurn(t, stands, s)]).toMatchObject({ shooter: 0, turn: 2 });
    expect(nextTurn(t, stands, line(['a', 'b'], 'HHHHH'))).toBe(-1);
  });
});

const round = (id: string, startedAt: string, shooters: LineShooter[], status: LineRound['status'] = 'final'): LineRound => ({ id, gameId: 'five', status, startedAt, shooters });

describe('which round counts', () => {
  const first = round('r1', '2027-05-01T15:00:00Z', line(['a'], 'HMMMM'));
  const better = round('r2', '2027-05-01T16:00:00Z', line(['a'], 'HHHMM'));
  it('the best one when shooters may shoot again', () => expect(countingRound([first, better], 'a', true)!.id).toBe('r2'));
  it('the first confirmed one when they may not', () => {
    expect(countingRound([better, first], 'a', false)!.id).toBe('r1');
    expect(countingRound([{ ...first, status: 'running' }, better], 'a', false)!.id).toBe('r2');
    expect(countingRound([{ ...first, status: 'void' }, better], 'a', false)!.id).toBe('r2');
    expect(countingRound([], 'a', false)).toBeNull();
  });
});

const shooter = (id: string, extra: Partial<Shooter> = {}): Shooter => ({ id, firstName: id.toUpperCase(), lastName: 'Test', isMinor: false, divisionId: 'd', teamId: null, squadId: 'q', ...extra });
const input = (five: object, rounds: LineRound[], extra: Partial<StandingsInput> = {}): StandingsInput => ({
  event: { id: 'e', name: 'Shoot', tieBreak: 'shoot-off', lewisGroups: null, teamBestN: null, adultNameFormat: 'full' },
  stations: [{ id: 'm1', number: 1, name: 'Main', targetCount: 2, gameId: 'main' }, ...stands.map((s, i) => ({ id: s.id, number: i + 2, name: s.name, targetCount: 5, gameId: 'five' }))],
  games: [{ id: 'main', name: 'Main course', gameType: null, sortOrder: 0 }, { id: 'five', name: '5-Stand', gameType: 'five_stand', sortOrder: 1, oneScorer: true, ...five }],
  divisions: [{ id: 'd', name: 'Open', sortOrder: 0, awardsDepth: 3 }],
  teams: [],
  shooters: [shooter('a'), shooter('b'), shooter('walk', { squadId: null, gameOnly: true })],
  squads: [{ id: 'q', number: 1, shooterIds: ['a', 'b'] }],
  scores: [['a', 'hit', 1], ['a', 'hit', 2], ['b', 'hit', 1], ['b', 'miss', 2]].map(([s, result, t], i) => ({
    id: `t${i}`, shooterId: s as string, stationId: 'm1', targetNo: t as number, result: result as 'hit', kind: 'official' as const, serverTs: '2027-05-01T14:00:00Z', supersedesId: null,
  })),
  confirmations: [{ squadId: 'q', stationId: 'm1', status: 'confirmed' }],
  disputes: [],
  lineRounds: rounds,
  ...extra,
});

describe('5-Stand on the boards', () => {
  const rounds = [round('r1', '2027-05-01T15:00:00Z', [{ id: 'b', stand: 1, marks: Object.fromEntries(stands.map((s) => [s.id, 'HHHHM'])) }, { id: 'walk', stand: 2, marks: Object.fromEntries(stands.map((s) => [s.id, 'HHHHH'])) }])];
  it('counts toward High Overall by default; someone not in a squad is listed only in its own results', () => {
    const { standings } = buildStandings(input({}, rounds));
    expect(standings.overall.map((r) => [r.shooterId, r.total])).toEqual([['b', 21], ['a', 2]]);
    expect(standings.courseTargets).toBe(27);
    const five = standings.games!.find((g) => g.id === 'five')!;
    expect(five.rows.map((r) => [r.shooterId, r.total, r.progress])).toEqual([['walk', 25, 'Final'], ['b', 20, 'Final'], ['a', 0, 'thru 0']]);
    expect(standings.games!.find((g) => g.id === 'main')!.rows.map((r) => r.shooterId)).toEqual(['a', 'b']);
    expect(standings.squadsFinished).toBe(1); // nobody waits for stand-by-stand confirmations
  });
  it('can have its own results: High Overall, divisions and progress leave it out', () => {
    const { standings, squads } = buildStandings(input({ countsOverall: false }, rounds));
    expect(standings.overall.map((r) => [r.shooterId, r.total, r.progress])).toEqual([['a', 2, 'Final'], ['b', 1, 'Final']]);
    expect(standings.divisions[0]!.rows.map((r) => r.shooterId)).toEqual(['a', 'b']);
    expect(standings.courseTargets).toBe(2);
    expect(standings.final).toBe(true);
    const five = standings.games!.find((g) => g.id === 'five')!;
    expect(five.countsOverall).toBe(false);
    expect(five.rows.map((r) => r.shooterId)).toEqual(['walk', 'b']); // only those who shot it
    const card = squads.get('q')!.shooters.find((s) => s.shooterId === 'b')!;
    expect(card.total).toBe(1);
    expect(card.stations.filter((s) => s.countsOverall === false).map((s) => s.hits)).toEqual([4, 4, 4, 4, 4]);
  });
  it('shoot again: the best round counts and the board says so', () => {
    const again = round('r2', '2027-05-01T17:00:00Z', line(['b'], 'HHHHH'));
    const worse = round('r3', '2027-05-01T18:00:00Z', line(['b'], 'MMMMM'));
    const { standings } = buildStandings(input({ countsOverall: false, reentry: true }, [...rounds, again, worse]));
    const five = standings.games!.find((g) => g.id === 'five')!;
    expect(five.reentry).toBe(true);
    expect(five.rows.find((r) => r.shooterId === 'b')).toMatchObject({ total: 25, progress: 'Best of 3', rank: 1, tied: true });
  });
  it('someone who left early keeps what they shot', () => {
    const left = round('r1', '2027-05-01T15:00:00Z', [{ id: 'a', stand: 1, left: true, marks: { f1: 'HHHHH', f2: 'HM---' } }]);
    const five = buildStandings(input({ countsOverall: false }, [left])).standings.games!.find((g) => g.id === 'five')!;
    expect(five.rows).toMatchObject([{ shooterId: 'a', total: 6, progress: 'thru 1', finished: false }]);
  });
  it('a round replaces targets scored stand by stand for that shooter', () => {
    const tap = { id: 'x', shooterId: 'b', stationId: 'f1', targetNo: 5, result: 'hit' as const, kind: 'official' as const, serverTs: '2027-05-01T19:00:00Z', supersedesId: null };
    const i = input({}, rounds);
    const merged = mergeLineRounds([tap, { ...tap, id: 'y', shooterId: 'a' }], rounds, i.games!, i.stations);
    expect(merged.filter((s) => s.shooterId === 'b' && s.stationId === 'f1' && s.targetNo === 5).map((s) => s.result)).toEqual(['miss']);
    expect(merged.some((s) => s.id === 'y')).toBe(true);
  });
  it('an event that is only 5-Stand ranks everyone who shot it', () => {
    const i = input({ countsOverall: false }, rounds);
    const only = buildStandings({ ...i, stations: i.stations.filter((s) => s.gameId === 'five'), scores: [] }).standings;
    expect(only.games).toBeNull();
    expect(only.overall.map((r) => [r.shooterId, r.total])).toEqual([['walk', 25], ['b', 20], ['a', 0]]);
  });
});
