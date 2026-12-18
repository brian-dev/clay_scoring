import { describe, expect, it } from 'vitest';
import { NoSignalError, toPack, UserFacingError, type RawPack, type RawStation } from '../src/lib/api.ts';
import { liveOrSaved, squadFrom, stationFrom } from '../src/lib/eventPack.ts';

const station = (id: string, number: number, line: string | null): RawStation => ({
  event_id: 'e', turn_order: 'one-at-a-time', line_game: line,
  station: { id, number, name: `Stand ${number}`, target_count: 5, presentations: [{ ord: 1, kind: 'single', target_count: 1 }, { ord: 2, kind: 'report_pair', target_count: 2 }, { ord: 3, kind: 'true_pair', target_count: 2 }] },
});
const raw: RawPack = {
  event_id: 'e', score_round: 3,
  stations: [{ token: 'tok-1', data: station('s1', 1, 'five') }, { token: 'tok-2', data: station('s2', 2, 'five') }],
  squads: [{ token: 'sq-1', data: { id: 'q1', number: 1, is_practice: false, shooters: [{ id: 'b', first_name: 'B', last_name: 'B', is_minor: false, shoot_order: 2 }, { id: 'a', first_name: 'A', last_name: 'A', is_minor: false, shoot_order: 1 }] } }],
  shooters: [{ id: 'a', first_name: 'A', last_name: 'A', is_minor: false, squad: 1 }],
  line_games: [{ id: 'five', name: '5-Stand', pick: 'any', order: 'turns', reentry: false, stations: ['s1', 's2'], shot: { a: 1 } }],
};

describe('the event kept on the phone', () => {
  const pack = toPack(raw, 1);
  it('finds stations and squads by their printed code', () => {
    expect(stationFrom(pack, 'tok-2')).toMatchObject({ id: 's2', lineGameId: 'five' });
    expect(squadFrom(pack, 'sq-1')!.shooters.map((s) => s.id)).toEqual(['a', 'b']);
    expect(squadFrom(pack, 'nope')).toBeNull();
    expect(squadFrom(null, 'sq-1')).toBeNull();
  });
  it('knows each 5-Stand stand\'s menu', () => expect(pack.lineGames[0]!.stands.map((s) => s.turns)).toEqual([[1, 2, 2], [1, 2, 2]]));
});

describe('asking the server, or using the phone\'s copy', () => {
  it('uses the server\'s answer when there is one', async () => {
    expect(await liveOrSaved(async () => 'new', 'old', { online: true })).toEqual({ value: 'new', fromPhone: false });
  });
  it('doesn\'t even ask in airplane mode', async () => {
    let asked = false;
    expect(await liveOrSaved(async () => ((asked = true), 'new'), 'old', { online: false })).toEqual({ value: 'old', fromPhone: true });
    expect(asked).toBe(false);
  });
  it('uses the copy when the signal drops or is too slow', async () => {
    expect((await liveOrSaved(async () => { throw new NoSignalError(); }, 'old', { online: true })).value).toBe('old');
    expect((await liveOrSaved(() => new Promise<string>(() => {}), 'old', { online: true, waitMs: 5 })).value).toBe('old');
  });
  it('passes on a refusal, and says no signal when nothing is saved', async () => {
    await expect(liveOrSaved(async () => { throw new UserFacingError('Unknown squad card.'); }, 'old', { online: true })).rejects.toThrow('Unknown squad card.');
    await expect(liveOrSaved(async () => { throw new NoSignalError(); }, null, { online: true })).rejects.toThrow('No signal');
  });
});
