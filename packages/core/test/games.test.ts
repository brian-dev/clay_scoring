import { describe, expect, it } from 'vitest';
import { buildStandings } from '../src/standings.ts';
import type { EventConfig } from '../src/types.ts';
import { scoreStation, shooter, station } from './fixtures.ts';

const event: EventConfig = { id: 'ev', name: 'County 4-H Shoot', tieBreak: 'countback', lewisGroups: null, teamBestN: null, adultNameFormat: 'full' };

describe('events with several games', () => {
  const trap = { ...station('t1', 1, 5), gameId: 'trap' };
  const skeet1 = { ...station('k1', 2, 4), gameId: 'skeet' };
  const skeet2 = { ...station('k2', 3, 4), gameId: 'skeet' };
  const base = {
    event,
    stations: [trap, skeet1, skeet2],
    divisions: [],
    teams: [],
    shooters: [shooter('a', 'Avery', 'Mendez', { squadId: 'q' }), shooter('b', 'Cole', 'Ramsey', { squadId: 'q' })],
    squads: [{ id: 'q', number: 1, shooterIds: ['a', 'b'] }],
    confirmations: [],
    disputes: [],
    games: [
      { id: 'skeet', name: 'Skeet', gameType: 'skeet', sortOrder: 2 },
      { id: 'trap', name: 'Trap', gameType: 'trap_singles', sortOrder: 1 },
    ],
  };

  it('ranks each game on its own targets, and High Overall on all of them', () => {
    const { standings } = buildStandings({
      ...base,
      scores: [
        ...scoreStation('a', trap, 'HHHHH'), // Avery wins trap 5–2
        ...scoreStation('b', trap, 'HHMMM'),
        ...scoreStation('a', skeet1, 'MMMM'), // Cole wins skeet 8–2
        ...scoreStation('a', skeet2, 'HHMM'),
        ...scoreStation('b', skeet1, 'HHHH'),
        ...scoreStation('b', skeet2, 'HHHH'),
      ],
    });
    expect(standings.games!.map((g) => g.name)).toEqual(['Trap', 'Skeet']);
    const [trapBoard, skeetBoard] = standings.games!;
    expect(trapBoard!.targets).toBe(5);
    expect(trapBoard!.rows.map((r) => [r.name, r.total, r.progress])).toEqual([['Avery Mendez', 5, 'Final'], ['Cole Ramsey', 2, 'Final']]);
    expect(skeetBoard!.rows.map((r) => [r.name, r.total])).toEqual([['Cole Ramsey', 8], ['Avery Mendez', 2]]);
    expect(standings.overall.map((r) => [r.name, r.total])).toEqual([['Cole Ramsey', 10], ['Avery Mendez', 7]]);
  });

  it('shows progress within a game', () => {
    const { standings } = buildStandings({ ...base, scores: [...scoreStation('a', skeet1, 'HHHH')] });
    expect(standings.games![1]!.rows.find((r) => r.name === 'Avery Mendez')!.progress).toBe('thru 1');
  });

  it('a single-game event has no per-game boards', () => {
    const { standings } = buildStandings({ ...base, stations: [trap], scores: [] });
    expect(standings.games).toBeNull();
  });
});
