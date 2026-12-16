import { describe, expect, it } from 'vitest';
import { summarizeKinds } from '../src/admin/games.ts';
import { toStation } from '../src/lib/api.ts';
import { targetLabel } from '../src/scorer/stationScoring.ts';

describe('event games on the scorer phone', () => {
  const raw = {
    event_id: 'e',
    turn_order: 'squad-rotation' as const,
    game: { id: 'g', name: 'Whizbang', game_type: 'whizbang' },
    station: {
      id: 's', number: 7, name: 'Stand 2', target_count: 2,
      presentations: [{ ord: 1, kind: 'true_pair' as const, target_count: 2 }],
      targets: [{ label: 'Pair 1 · 1st' }, { label: 'Pair 1 · 2nd' }],
      turn_order: 'squad-rotation' as const,
    },
  };
  it('a squad-rotation game station keeps its rotation, game name and target labels', () => {
    const st = toStation(raw);
    expect(st.squadRotation).toBe(true);
    expect(st.gameName).toBe('Whizbang');
    expect(targetLabel(st, 2)).toBe('Pair 1 · 2nd · Target 2 of 2');
  });
  it('a plain sporting station still describes targets by presentation', () => {
    const st = toStation({ event_id: 'e', station: { id: 's', number: 1, name: 'Rabbit', target_count: 2, presentations: [{ ord: 1, kind: 'report_pair', target_count: 2 }] } });
    expect(st.squadRotation).toBeUndefined();
    expect(targetLabel(st, 1)).toBe('Report pair 1 · Target 1 of 2');
  });
  it('summarizes what a templated station throws', () => {
    expect(summarizeKinds(['true_pair', 'true_pair', 'true_pair'])).toBe('3 true pairs');
    expect(summarizeKinds(['single', 'report_pair', 'true_pair'])).toBe('1 single, 1 report pair, 1 true pair');
  });
});
