import { describe, expect, it } from 'vitest';
import {
  cellIndex,
  cells,
  initialState,
  isComplete,
  isPairTurn,
  pairLabel,
  markFor,
  select,
  shooterGroups,
  tallies,
  tap,
  tapPair,
  targetLabel,
  turnRanges,
  undo,
  type RosterShooter,
} from '../src/scorer/stationScoring.ts';

const roster: RosterShooter[] = [
  { id: 'a', firstName: 'Ray', lastName: 'Delgado', isMinor: false },
  { id: 'b', firstName: 'Kaden', lastName: 'Whitfield', isMinor: true },
];
const all = cells(roster, 2);
let n = 0;
const ctx = { deviceId: 'dev', newId: () => `id${++n}`, now: () => new Date('2027-04-10T15:00:00Z') };

describe('station scoring', () => {
  it('scores each shooter through the whole station in order', () => {
    expect(all.map((c) => `${c.shooterId}${c.targetNo}`)).toEqual(['a1', 'a2', 'b1', 'b2']);
    let s = initialState('st', 'sq');
    const results = ['hit', 'miss', 'hit', 'hit'] as const;
    const payloads = results.map((r) => {
      const out = tap(s, all, r, ctx);
      s = out.state;
      return out.payload;
    });
    expect(payloads.map((p) => [p.shooter_id, p.target_no, p.result])).toEqual([
      ['a', 1, 'hit'], ['a', 2, 'miss'], ['b', 1, 'hit'], ['b', 2, 'hit'],
    ]);
    expect(payloads.every((p) => p.supersedes_id === undefined)).toBe(true);
    expect(isComplete(s, all)).toBe(true);
    expect(tallies(s, roster, 2)).toEqual([
      { shooterId: 'a', hits: 1, scored: 2 },
      { shooterId: 'b', hits: 2, scored: 2 },
    ]);
  });

  it('undo steps back and the re-tap supersedes the earlier tap', () => {
    let s = initialState('st', 'sq');
    const first = tap(s, all, 'miss', ctx);
    s = undo(first.state, all, { targetCount: 2, presentations: [] });
    expect(s.cursor).toBe(0);
    const fix = tap(s, all, 'hit', ctx);
    expect(fix.payload.supersedes_id).toBe(first.payload.id);
    expect(markFor(fix.state, 'a', 1)?.result).toBe('hit');
    expect(fix.state.cursor).toBe(1);
  });

  it('after fixing an earlier target, the cursor returns to the first unscored one', () => {
    let s = initialState('st', 'sq');
    for (const r of ['hit', 'hit', 'hit'] as const) s = tap(s, all, r, ctx).state; // a1 a2 b1
    s = select(s, all, 0); // go back to a1
    s = tap(s, all, 'miss', ctx).state;
    expect(all[s.cursor]).toMatchObject({ shooterId: 'b', targetNo: 2 });
  });

  it('stamps the scoring round on each tap so taps from before a clear can be refused', () => {
    const s = initialState('st', 'sq', 'official', 'one-at-a-time', 3);
    expect(tap(s, all, 'hit', ctx).payload.round).toBe(3);
    expect(tap(initialState('st', 'sq'), all, 'hit', ctx).payload).not.toHaveProperty('round');
  });

  it('practice squads tag their taps as practice', () => {
    const s = initialState('st', 'sq', 'practice');
    expect(tap(s, all, 'hit', ctx).payload.kind).toBe('practice');
  });

  it('labels targets from the station presentations', () => {
    const station = {
      targetCount: 8,
      presentations: [1, 2, 3, 4].map((ord) => ({ ord, kind: 'report_pair' as const, target_count: 2 })),
    };
    expect(targetLabel(station, 1)).toBe('Report pair 1 · Target 1 of 2');
    expect(targetLabel(station, 8)).toBe('Report pair 4 · Target 2 of 2');
    expect(targetLabel({ targetCount: 5, presentations: [] }, 3)).toBe('Target 3 of 5');
  });
});

describe('two shooters alternating', () => {
  const four: RosterShooter[] = ['a', 'b', 'c', 'd'].map((id) => ({ id, firstName: id.toUpperCase(), lastName: 'X', isMinor: false }));
  const pairs = { targetCount: 8, presentations: [1, 2, 3, 4].map((ord) => ({ ord, kind: 'report_pair' as const, target_count: 2 })) };
  const seq = (cs: { shooterId: string; targetNo: number }[]) => cs.map((c) => `${c.shooterId}${c.targetNo}`);

  it('pairs take turns on each pair of the station, one pair after the other', () => {
    const order = cells(four, pairs, 'alternating-pairs');
    expect(order).toHaveLength(32);
    expect(seq(order.slice(0, 16))).toEqual([
      'a1', 'a2', 'b1', 'b2', 'a3', 'a4', 'b3', 'b4', 'a5', 'a6', 'b5', 'b6', 'a7', 'a8', 'b7', 'b8',
    ]);
    expect(seq(order.slice(16, 20))).toEqual(['c1', 'c2', 'd1', 'd2']);
    expect(new Set(order.slice(0, 16).map((c) => c.group))).toEqual(new Set([0]));
    expect(order[16]!.group).toBe(1);
  });

  it('one shooter at a time stays the default', () => {
    expect(seq(cells(four, pairs).slice(0, 9))).toEqual(['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'b1']);
    expect(seq(cells(four, pairs, 'one-at-a-time'))).toEqual(seq(cells(four, 8)));
  });

  it('alternates on singles one target at a time', () => {
    const singles = { targetCount: 3, presentations: [1, 2, 3].map((ord) => ({ ord, kind: 'single' as const, target_count: 1 })) };
    expect(seq(cells(four.slice(0, 2), singles, 'alternating-pairs'))).toEqual(['a1', 'b1', 'a2', 'b2', 'a3', 'b3']);
  });

  it('with an odd number of shooters, the last one shoots the station alone', () => {
    const five = [...four, { id: 'e', firstName: 'E', lastName: 'X', isMinor: false }];
    expect(shooterGroups(5, 'alternating-pairs')).toEqual([[0, 1], [2, 3], [4]]);
    expect(shooterGroups(3, 'one-at-a-time')).toEqual([[0], [1], [2]]);
    const order = cells(five, pairs, 'alternating-pairs');
    expect(seq(order.slice(32))).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8']);
  });

  it('falls back to pairs of targets when the presentations do not add up', () => {
    expect(turnRanges({ targetCount: 5, presentations: [] })).toEqual([[1, 2], [3, 4], [5, 5]]);
    expect(turnRanges(pairs)).toEqual([[1, 2], [3, 4], [5, 6], [7, 8]]);
  });

  it('records every tap against the right shooter and target, and undo steps back through the turns', () => {
    const two = four.slice(0, 2);
    const order = cells(two, pairs, 'alternating-pairs');
    let s = initialState('st', 'sq');
    const payloads = (['hit', 'miss', 'hit', 'hit'] as const).map((r) => {
      const out = tap(s, order, r, ctx);
      s = out.state;
      return out.payload;
    });
    expect(payloads.map((p) => [p.shooter_id, p.target_no, p.result])).toEqual([
      ['a', 1, 'hit'], ['a', 2, 'miss'], ['b', 1, 'hit'], ['b', 2, 'hit'],
    ]);
    expect(order[s.cursor]).toMatchObject({ shooterId: 'a', targetNo: 3 }); // back to shooter A for pair 2
    s = undo(s, order, pairs);
    expect(order[s.cursor]).toMatchObject({ shooterId: 'b', targetNo: 1 }); // the whole pair again
    // Tapping a dot finds that target wherever it falls in the turn order.
    const where = cellIndex(order);
    s = select(s, order, where.get('a:2')!);
    const fix = tap(s, order, 'hit', ctx);
    expect(fix.payload).toMatchObject({ shooter_id: 'a', target_no: 2 });
    expect(fix.payload.supersedes_id).toBe(payloads[1]!.id);
    expect(tallies(fix.state, two, 8)).toEqual([
      { shooterId: 'a', hits: 2, scored: 2 },
      { shooterId: 'b', hits: 2, scored: 2 },
    ]);
  });
});

describe('one tap for a pair', () => {
  const two: RosterShooter[] = ['a', 'b'].map((id) => ({ id, firstName: id.toUpperCase(), lastName: 'X', isMinor: false }));
  const mixed = { targetCount: 5, presentations: [{ ord: 1, kind: 'single' as const, target_count: 1 }, { ord: 2, kind: 'report_pair' as const, target_count: 2 }, { ord: 3, kind: 'true_pair' as const, target_count: 2 }] };
  const order = cells(two, mixed);

  it('offers it for pairs only: singles, and stations that don\'t list what they throw, stay hit or miss', () => {
    const at = (cursor: number) => isPairTurn({ ...initialState('st', 'sq'), cursor }, order, mixed);
    expect([0, 1, 2, 3, 4].map(at)).toEqual([false, true, false, true, false]);
    const unknown = { targetCount: 4, presentations: [] };
    expect(isPairTurn(initialState('st', 'sq'), cells(two, unknown), unknown)).toBe(false);
  });

  it('records each target on its own and moves past the pair', () => {
    let s = tap(initialState('st', 'sq', 'official', 'one-at-a-time', 2), order, 'hit', ctx).state;
    const out = tapPair(s, order, ['miss', 'hit'], ctx);
    expect(out.payloads.map((p) => [p.shooter_id, p.target_no, p.result, p.round])).toEqual([['a', 2, 'miss', 2], ['a', 3, 'hit', 2]]);
    s = out.state;
    expect(order[s.cursor]).toMatchObject({ shooterId: 'a', targetNo: 4 });
    // Undo brings the whole pair back; scoring it again replaces both records.
    s = undo(s, order, mixed);
    expect(isPairTurn(s, order, mixed)).toBe(true);
    const again = tapPair(s, order, ['hit', 'hit'], ctx);
    expect(again.payloads.map((p) => p.supersedes_id)).toEqual(out.payloads.map((p) => p.id));
    expect(order[again.state.cursor]).toMatchObject({ targetNo: 4 });
    // Undoing again and again walks back turn by turn.
    const back = undo(undo(again.state, order, mixed), order, mixed);
    expect(order[back.cursor]).toMatchObject({ targetNo: 1 });
  });

  it('a tapped dot is fixed on its own, even inside a pair and after everything is scored', () => {
    let s = initialState('st', 'sq');
    for (let i = 0; i < 2; i++) {
      s = tap(s, order, 'hit', ctx).state;
      s = tapPair(s, order, ['hit', 'miss'], ctx).state;
      s = tapPair(s, order, ['hit', 'hit'], ctx).state;
    }
    expect(isComplete(s, order) && !s.fix).toBe(true);
    s = select(s, order, 1);
    expect(s.fix).toBe('one');
    expect(isPairTurn(s, order, mixed)).toBe(false);
    s = tap(s, order, 'miss', ctx).state;
    expect(s.fix).toBeUndefined();
    expect(tallies(s, two, 5)).toEqual([{ shooterId: 'a', hits: 3, scored: 5 }, { shooterId: 'b', hits: 4, scored: 5 }]);
    // Undo from the end goes back to the last turn scored.
    expect(undo(s, order, mixed).fix).toBe('turn');
  });

  it('half a pair (one target still open) is finished one at a time', () => {
    const s = tap({ ...initialState('st', 'sq'), cursor: 1, fix: 'one' }, order, 'hit', ctx).state;
    expect(order[s.cursor]).toMatchObject({ targetNo: 3 });
    expect(isPairTurn(s, order, mixed)).toBe(false);
  });

  it('names the pair', () => {
    expect(pairLabel({ targetCount: 8, presentations: [1, 2, 3, 4].map((ord) => ({ ord, kind: 'report_pair' as const, target_count: 2 })) }, 3)).toBe('Report pair 2 · targets 3 and 4');
    expect(pairLabel({ ...mixed, targetLabels: ['Single 1', 'Pair 1 · 1st', 'Pair 1 · 2nd', 'Pair 2 · 1st', 'Pair 2 · 2nd'] }, 2)).toBe('Pair 1 · targets 2 and 3');
  });
});
