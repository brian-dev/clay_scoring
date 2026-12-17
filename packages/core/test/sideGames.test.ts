import { describe, expect, it } from 'vitest';
import { buildSideGames, formatSideScore, ordinal, type SideGameRaw } from '../src/index.ts';

const flurry: SideGameRaw = {
  id: 'g1', name: 'Flurry', kind: 'count', preset: 'flurry', targets: 25, status: 'open',
  players: [
    { id: 'a', name: 'Ann A', is_group: false, best: 18, played: true, tries: 3, paid: 15 },
    { id: 'b', name: 'Booster Moms', is_group: true, members: ['Ann', 'Beth'], best: 21, played: true },
    { id: 'c', name: 'Cal C', is_group: false, best: 18, played: true },
    { id: 'd', name: 'Dee D', is_group: false, played: false },
  ],
  rounds: [],
};

describe('side games', () => {
  it('ranks count games by best try, ties share a place, no result no row', () => {
    const [b] = buildSideGames([flurry]);
    expect(b!.rows.map((r) => [r.name, r.rank, r.tied])).toEqual([['Booster Moms', 1, false], ['Ann A', 2, true], ['Cal C', 2, true]]);
    expect(b!.rows[0]!.members).toEqual(['Ann', 'Beth']);
    expect(JSON.stringify(b)).not.toMatch(/paid|tries/);
  });

  it('ranks long bird by the farthest break and leaves out shooters with no break', () => {
    const [b] = buildSideGames([{
      id: 'g2', name: 'Long Bird', kind: 'distance', preset: 'long_bird', status: 'closed', rounds: [],
      players: [{ id: 'a', name: 'Ann', is_group: false, best: 61.5 }, { id: 'b', name: 'Ben', is_group: false, best: 70 }, { id: 'c', name: 'Cy', is_group: false }],
    }]);
    expect(b!.rows.map((r) => r.name)).toEqual(['Ben', 'Ann']);
    expect(formatSideScore(b!, 61.5)).toBe('61.5 yd');
    expect(formatSideScore(b!, 70)).toBe('70 yd');
    expect(formatSideScore({ kind: 'count', targets: 25 }, 21)).toBe('21/25');
  });

  it('gives each elimination round its own places and tallies rounds won', () => {
    const [b] = buildSideGames([{
      id: 'g3', name: 'Knockout', kind: 'elimination', preset: 'knockout', status: 'open',
      players: [{ id: 'a', name: 'Ann', is_group: false }, { id: 'b', name: 'Ben', is_group: false }, { id: 'c', name: 'Cal', is_group: false }],
      rounds: [
        { id: 'r1', no: 1, status: 'done', players: [{ player: 'a', line: 1, strikes: 0 }, { player: 'b', line: 2, strikes: 1, out: 1 }, { player: 'c', line: 3, strikes: 1, out: 2 }] },
        { id: 'r2', no: 2, status: 'done', players: [{ player: 'b', line: 1, strikes: 0 }, { player: 'a', line: 2, strikes: 1, out: 1 }] },
        { id: 'r3', no: 3, status: 'running', players: [{ player: 'c', line: 1, strikes: 1, out: 1 }, { player: 'a', line: 2, strikes: 0 }, { player: 'b', line: 3, strikes: 0 }] },
      ],
    }]);
    expect(b!.rounds.map((r) => r.no)).toEqual([3, 2, 1]);
    expect(b!.rounds[2]!.results.map((r) => [r.name, r.place])).toEqual([['Ann', 1], ['Cal', 2], ['Ben', 3]]);
    expect(b!.rounds[0]!.results.map((r) => [r.name, r.place, r.out])).toEqual([['Ann', null, false], ['Ben', null, false], ['Cal', 3, true]]);
    expect(b!.wins).toEqual([
      { playerId: 'a', name: 'Ann', won: 1, played: 2 },
      { playerId: 'b', name: 'Ben', won: 1, played: 2 },
      { playerId: 'c', name: 'Cal', won: 0, played: 1 },
    ]);
    expect(b!.rows).toEqual([]);
  });

  it('writes ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st']);
  });
});
