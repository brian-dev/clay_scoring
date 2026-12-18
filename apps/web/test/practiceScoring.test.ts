import { describe, expect, it } from 'vitest';
import {
  cells,
  initialState,
  isPairTurn,
  lastMisses,
  malfunction,
  markFor,
  shooterGroups,
  tagMiss,
  tap,
  tapPair,
  type RosterShooter,
  type StationInfo,
} from '../src/scorer/stationScoring.ts';

const roster: RosterShooter[] = ['a', 'b', 'c'].map((id) => ({ id, firstName: id.toUpperCase(), lastName: 'Test', isMinor: true }));
let n = 0;
const ctx = { deviceId: 'dev', newId: () => `id${++n}`, now: () => new Date('2026-12-12T15:00:00Z') };

const trapPost: StationInfo = {
  id: 'post', number: 1, name: 'Rotation 1', targetCount: 5,
  presentations: [1, 2, 3, 4, 5].map((ord) => ({ ord, kind: 'single' as const, target_count: 1 })),
};
const fiveStand: StationInfo = {
  id: 'stand', number: 1, name: 'Stand 1', targetCount: 5,
  presentations: [
    { ord: 1, kind: 'single', target_count: 1 },
    { ord: 2, kind: 'report_pair', target_count: 2 },
    { ord: 3, kind: 'true_pair', target_count: 2 },
  ],
};

describe('squad rotation (trap and 5-Stand)', () => {
  it('puts the whole squad in one group', () => {
    expect(shooterGroups(3, 'squad-rotation')).toEqual([[0, 1, 2]]);
    expect(shooterGroups(0, 'squad-rotation')).toEqual([]);
  });

  it('trap: everyone shoots shot 1 down the line, then shot 2, and so on', () => {
    const order = cells(roster, trapPost, 'squad-rotation').map((c) => `${c.shooterId}${c.targetNo}`);
    expect(order.slice(0, 7)).toEqual(['a1', 'b1', 'c1', 'a2', 'b2', 'c2', 'a3']);
    expect(order).toHaveLength(15);
  });

  it('5-Stand: each shooter takes the whole presentation (single or pair) in turn', () => {
    const order = cells(roster, fiveStand, 'squad-rotation').map((c) => `${c.shooterId}${c.targetNo}`);
    expect(order).toEqual(['a1', 'b1', 'c1', 'a2', 'a3', 'b2', 'b3', 'c2', 'c3', 'a4', 'a5', 'b4', 'b5', 'c4', 'c5']);
  });
});

describe('miss tags', () => {
  const all = cells(roster, trapPost, 'squad-rotation');

  it('tags the last miss by replacing it, and clears the tag when tapped again', () => {
    let s = initialState('post', 'sq');
    s = tap(s, all, 'hit', ctx).state;
    expect(lastMisses(s)).toEqual([]);
    expect(tagMiss(s, 'behind', ctx)).toBeNull();

    const missed = tap(s, all, 'miss', ctx);
    s = missed.state;
    expect(lastMisses(s)).toMatchObject([{ shooterId: 'b', targetNo: 1 }]);

    const tagged = tagMiss(s, 'behind', ctx)!;
    expect(tagged.payload).toMatchObject({ shooter_id: 'b', target_no: 1, result: 'miss', miss_tag: 'behind', supersedes_id: missed.payload.id });
    s = tagged.state;
    expect(markFor(s, 'b', 1)).toMatchObject({ result: 'miss', tag: 'behind', tapId: tagged.payload.id });
    expect(s.cursor).toBe(missed.state.cursor);

    const changed = tagMiss(s, 'over', ctx)!;
    expect(changed.payload).toMatchObject({ miss_tag: 'over', supersedes_id: tagged.payload.id });
    const cleared = tagMiss(changed.state, 'over', ctx)!;
    expect(cleared.payload.miss_tag).toBeUndefined();
    expect(markFor(cleared.state, 'b', 1)?.tag).toBeUndefined();
  });

  it('after missing both of a pair, each miss can be tagged', () => {
    const order = cells(roster, fiveStand, 'squad-rotation');
    let s = { ...initialState('stand', 'sq', 'official', 'squad-rotation'), cursor: 3 }; // a's first pair
    expect(isPairTurn(s, order, fiveStand)).toBe(true);
    const out = tapPair(s, order, ['miss', 'miss'], ctx);
    s = out.state as typeof s;
    expect(lastMisses(s).map((m) => m.targetNo)).toEqual([2, 3]);
    const first = tagMiss(s, 'behind', ctx, 2)!;
    expect(first.payload).toMatchObject({ target_no: 2, miss_tag: 'behind', supersedes_id: out.payloads[0]!.id });
    const second = tagMiss(first.state, 'over', ctx, 3)!;
    expect([markFor(second.state, 'a', 2)?.tag, markFor(second.state, 'a', 3)?.tag]).toEqual(['behind', 'over']);
    expect(tagMiss(s, 'over', ctx, 4)).toBeNull();
  });

  it('logs a gun or ammo problem without moving on or scoring the target', () => {
    let s = initialState('post', 'sq', 'official', 'squad-rotation', 3);
    const out = malfunction(s, all, ctx);
    expect(out.payload).toMatchObject({ shooter_id: 'a', target_no: 1, result: 'miss', miss_tag: 'malfunction', round: 3 });
    expect(out.payload.supersedes_id).toBeUndefined();
    s = out.state;
    expect(s.cursor).toBe(0);
    expect(markFor(s, 'a', 1)).toBeUndefined();
    expect(s.malfunctions).toBe(1);
    // The re-thrown target is then scored normally.
    s = tap(s, all, 'hit', ctx).state;
    expect(markFor(s, 'a', 1)?.result).toBe('hit');
  });
});
