import { describe, expect, it } from 'vitest';
import {
  customStation,
  GAME_TYPES,
  roundTargetCount,
  standardLayout,
  trapPost,
  validateLayout,
  type GameType,
} from '../src/practice.ts';

describe('standard practice layouts', () => {
  it.each(GAME_TYPES.map((g) => [g.id, g.targets] as [GameType, number]))('%s throws %i targets per shooter and is valid', (id, targets) => {
    const layout = standardLayout(id);
    expect(roundTargetCount(layout)).toBe(targets);
    expect(validateLayout(layout)).toEqual([]);
  });

  it('trap singles: 5 rotations of 5 singles, shot down the line', () => {
    const l = standardLayout('trap_singles');
    expect(l.turnOrder).toBe('squad-rotation');
    expect(l.stations.map((s) => s.name)).toEqual(['Rotation 1', 'Rotation 2', 'Rotation 3', 'Rotation 4', 'Rotation 5']);
    expect(l.stations[2]!.presentations.every((p) => p.kind === 'single')).toBe(true);
    expect(l.stations[2]!.targets.every((t) => t.rotation === 3)).toBe(true);
  });

  it('trap doubles: 5 true pairs at each post', () => {
    const s = standardLayout('trap_doubles').stations[0]!;
    expect(s.presentations).toHaveLength(5);
    expect(s.presentations.every((p) => p.kind === 'true_pair' && p.target_count === 2)).toBe(true);
    expect(s.targets[0]).toMatchObject({ pair: 1, shot: 1, rotation: 1 });
    expect(s.targets[9]).toMatchObject({ pair: 5, shot: 2 });
  });

  it('skeet: singles at every station, doubles at 1, 2, 6 and 7, then the option', () => {
    const l = standardLayout('skeet');
    const counts = l.stations.map((s) => s.targets.length);
    expect(counts).toEqual([4, 4, 2, 2, 2, 4, 4, 2, 1]);
    expect(l.stations[0]!.targets.map((t) => t.house)).toEqual(['H', 'L', 'H', 'L']);
    // At 6 and 7 the low house is outgoing, so it's shot first in the double.
    expect(l.stations[5]!.targets.map((t) => t.house)).toEqual(['H', 'L', 'L', 'H']);
    expect(l.stations[8]!.targets[0]).toMatchObject({ option: true, label: 'Option' });
  });

  it('doubles skeet: 25 pairs walking the field and back', () => {
    const l = standardLayout('skeet_doubles');
    expect(l.stations).toHaveLength(25);
    expect(l.stations.map((s) => Number(s.name.split(' ')[1])).slice(0, 13)).toEqual([1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1]);
  });

  it('5-Stand: a single then two pairs at each stand, shot in rotation', () => {
    const l = standardLayout('five_stand');
    expect(l.turnOrder).toBe('squad-rotation');
    expect(l.stations[0]!.presentations.map((p) => p.kind)).toEqual(['single', 'report_pair', 'true_pair']);
  });
});

describe('trapPost', () => {
  it('moves each shooter one post to the right per rotation, wrapping 5 to 1', () => {
    expect([1, 2, 3, 4, 5].map((r) => trapPost(1, r))).toEqual([1, 2, 3, 4, 5]);
    expect([1, 2, 3, 4, 5].map((r) => trapPost(4, r))).toEqual([4, 5, 1, 2, 3]);
  });
});

describe('custom stations and validation', () => {
  it('labels pairs and singles for a coach-built station', () => {
    const s = customStation(3, 'Crossers', ['single', 'true_pair', 'report_pair']);
    expect(s.targets.map((t) => t.label)).toEqual(['Single 1', 'Pair 1 · 1st', 'Pair 1 · 2nd', 'Pair 2 · 1st', 'Pair 2 · 2nd']);
  });

  it('rejects empty rounds, duplicate numbers and oversized stations', () => {
    expect(validateLayout({ gameType: 'sporting', turnOrder: 'one-at-a-time', stations: [] })).toContain('Add at least one station.');
    const dup = [customStation(1, 'A', ['single']), customStation(1, 'B', ['single'])];
    expect(validateLayout({ gameType: 'sporting', turnOrder: 'one-at-a-time', stations: dup })).toContain('Station 1 appears twice.');
    const big = customStation(1, 'Huge', Array.from({ length: 26 }, () => 'true_pair' as const));
    expect(validateLayout({ gameType: 'sporting', turnOrder: 'one-at-a-time', stations: [big] })[0]).toMatch(/1 to 50 targets/);
  });
});

import { gameType as gt, sportingLayout, sportingStations } from '../src/index.ts';
describe('sporting clays course', () => {
  it('is 100 targets in pairs by default: 10 stations of five pairs', () => {
    const l = standardLayout('sporting');
    expect(roundTargetCount(l)).toBe(100);
    expect(gt('sporting').targets).toBe(100);
    expect(l.stations).toHaveLength(10);
    expect(l.stations.every((s) => s.targets.length === 10 && s.presentations.every((p) => p.target_count === 2))).toBe(true);
    expect(l.stations[0]!.presentations.map((p) => p.kind)).toEqual(['report_pair', 'report_pair', 'report_pair', 'true_pair', 'true_pair']);
  });
  it('keeps its total whatever the number of stations, with 2 to 5 pairs at each', () => {
    for (const targets of [50, 100]) {
      const { min, max } = sportingStations(targets);
      for (let n = min; n <= max; n++) {
        const l = sportingLayout(targets, n);
        expect(roundTargetCount(l)).toBe(targets);
        expect(validateLayout(l)).toEqual([]);
        expect(l.stations.every((s) => s.presentations.length >= 2 && s.presentations.length <= 5)).toBe(true);
      }
    }
    expect(sportingStations(100)).toEqual({ min: 10, max: 25 });
    expect(sportingLayout(100, 12).stations.map((s) => s.presentations.length)).toEqual([5, 5, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4]);
  });
});
