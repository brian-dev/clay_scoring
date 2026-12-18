import { beforeEach, describe, expect, it } from 'vitest';
import { buildSideGames } from '@slayin/core';
import { createDemoSideApi, demoSideBoard } from '../src/side/demoSideApi.ts';
import { dollars, moneyTotals, summarizeMemberStats } from '../src/side/sideApi.ts';

// A tiny in-memory localStorage for the node test environment.
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
};

const roster = async () => [
  { id: 'sh1', name: 'Ray Delgado', memberId: 'm1', practice: { id: 'p1', date: '2026-12-19' } },
  { id: 'sh2', name: 'Nora Ortiz', memberId: 'm2', practice: { id: 'p1', date: '2026-12-19' } },
];

describe('side games (demo rules)', () => {
  let organizer = true;
  const api = createDemoSideApi({ organizer: () => organizer, roster, practiceRosters: roster });
  beforeEach(() => {
    mem.clear();
    organizer = true;
  });

  it('keeps the best try, finds registered shooters by name, and hides money from volunteers', async () => {
    const g = await api.saveGame('ev', null, { name: 'Flurry', kind: 'count', preset: 'flurry', entry_type: 'either', targets: 25 });
    const ray = await api.addPlayer(g, { shooter_id: 'sh1' });
    expect(await api.addPlayer(g, { first_name: 'ray', last_name: 'delgado' })).toBe(ray);
    await api.recordTry(g, ray, 18);
    await api.recordTry(g, ray, 22);
    await api.recordPayment(g, ray, 5, 'cash');
    await api.recordPayment(g, ray, 5, 'card');
    const team = await api.addPlayer(g, { group_name: 'Booster Moms', members: ['Ann', ' ', 'Beth'] });
    await api.recordTry(g, team, 20);
    await expect(api.recordTry(g, team, 26)).rejects.toThrow('throws 25 targets');

    const st = await api.state('ev');
    const p = st.games[0]!.players.find((x) => x.id === ray)!;
    expect([p.best, p.tries, p.paid]).toEqual([22, 2, 10]);
    expect(moneyTotals(st.games[0]!.payments!).total).toBe(10);

    organizer = false;
    const pub = await api.state('ev');
    expect(JSON.stringify(pub)).not.toMatch(/"paid"|"tries"|payments|try_log/);
    await expect(api.deleteGame(g)).rejects.toThrow('Only the people who run this event');
    expect(JSON.stringify(demoSideBoard('ev'))).not.toMatch(/"paid"|"tries"/);
    const [board] = buildSideGames(demoSideBoard('ev'));
    expect(board!.rows.map((r) => [r.name, r.best])).toEqual([['Ray Delgado', 22], ['Booster Moms', 20]]);
    expect(board!.rows[1]!.members).toEqual(['Ann', 'Beth']);
  });

  it('runs knockout rounds with strikes, undo, and member stats', async () => {
    const g = await api.saveGame('p1', null, { name: 'Chips', kind: 'elimination', preset: 'chips', strikes: 2 });
    const a = await api.addPlayer(g, { shooter_id: 'sh1' });
    const b = await api.addPlayer(g, { shooter_id: 'sh2' });
    const c = await api.addPlayer(g, { first_name: 'Visiting', last_name: 'Dad' });
    await expect(api.recordTry(g, a, 3)).rejects.toThrow('played in rounds');
    const r = await api.startRound(g, [a, b, c]);
    await expect(api.startRound(g, [a, b])).rejects.toThrow('already going');
    await api.markRound(r, c, 'strike');
    await api.markRound(r, c, 'strike');
    await api.markRound(r, b, 'strike');
    await api.markRound(r, r, 'undo');
    let st = await api.state('p1');
    expect(st.games[0]!.rounds[0]!.players.find((p) => p.player === b)!.strikes).toBe(0);
    await api.markRound(r, b, 'strike');
    await api.markRound(r, b, 'strike');
    st = await api.state('p1');
    expect(st.games[0]!.rounds[0]!.status).toBe('done');
    const [board] = buildSideGames(st.games);
    expect(board!.rounds[0]!.results.map((x) => [x.name, x.place])).toEqual([['Ray Delgado', 1], ['Nora Ortiz', 2], ['Visiting Dad', 3]]);

    const stats = await api.memberStats('cedar-creek');
    expect(summarizeMemberStats(stats).map((s) => [s.name, s.won, s.played])).toEqual([['Ray Delgado', 1, 1], ['Nora Ortiz', 0, 1]]);
    expect(summarizeMemberStats(stats, 'other-practice')).toEqual([]);
  });

  it('formats money', () => {
    expect([dollars(5), dollars(12.5), dollars(0)]).toEqual(['$5', '$12.50', '$0']);
  });
});
