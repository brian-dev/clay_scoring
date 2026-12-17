import { describe, expect, it } from 'vitest';
import type { AdminMember, AdminSquad, EventSetup } from '../src/admin/adminApi.ts';
import { describePlan, filterRows, moved, needsReprint, planAutoSquad, rosterRows } from '../src/admin/roster.ts';

let n = 0;
const person = (first: string, team: string | null, extra: Partial<AdminMember> = {}): AdminMember => ({
  shooterId: `s${++n}`, firstName: first, lastName: 'X', isMinor: false, division: null, team, shootOrder: 1,
  divisionId: null, teamId: team, registrationRef: null, withdrawn: false, checkedIn: false, hasScores: false, ...extra,
});
const squad = (number: number, members: AdminMember[], extra: Partial<AdminSquad> = {}): AdminSquad => ({
  id: `q${number}`, number, isPractice: false, qrToken: `t${number}`, startStationNumber: null,
  members: members.map((m, i) => ({ ...m, shootOrder: i + 1 })), changedAt: null, hasScores: false, teamId: null, teamName: null, ...extra,
});
const setup = (squads: AdminSquad[], unsquadded: AdminMember[], size = 4, cardsPrintedAt: string | null = null): EventSetup =>
  ({ event: { squadSize: size, cardsPrintedAt }, squads, unsquadded, divisions: [], teams: [], stations: [], games: [], courseId: '', shooterCount: 0 }) as unknown as EventSetup;

describe('auto-squad', () => {
  it('keeps teams together, fills open squads first and adds new ones as needed', () => {
    const pirates = ['A', 'B', 'C'].map((f) => person(f, 'Pirates'));
    const tigers = ['D', 'E', 'F', 'G', 'H'].map((f) => person(f, 'Tigers'));
    const solo = person('Z', null);
    const s = setup([squad(1, [person('old1', null), person('old2', null)])], [...pirates, ...tigers, solo]);
    const plan = planAutoSquad(s);
    const where = new Map(plan.placements.map((p) => [p.shooterId, p.squadNumber]));
    // Tigers (5) split into 4 + 1; the 4 and Pirates (3) each get a whole squad.
    expect(new Set(pirates.map((p) => where.get(p.shooterId))).size).toBe(1);
    expect(tigers.slice(0, 4).every((t) => where.get(t.shooterId) === where.get(tigers[0]!.shooterId))).toBe(true);
    // Squad 1 had room for 2: the lone Tiger and the shooter with no team go there.
    expect(where.get(tigers[4]!.shooterId)).toBe(1);
    expect(where.get(solo.shooterId)).toBe(1);
    expect(plan.filled).toEqual([1]);
    expect(plan.created).toEqual([2, 3]);
    expect(describePlan(plan, 4)).toBe('Put 9 shooters into squads of up to 4: fills squad 1 and adds squads 2 and 3. Teams stay together where they fit.');
  });

  it('leaves out withdrawn shooters and squads that are already shooting', () => {
    const s = setup([squad(1, [person('a', null)], { hasScores: true })], [person('b', null), person('c', null, { withdrawn: true })], 4);
    const plan = planAutoSquad(s);
    expect(plan.placements).toHaveLength(1);
    expect(plan.placements[0]!.squadNumber).toBe(2);
  });

  it('does not count withdrawn squad members against the squad size', () => {
    const s = setup([squad(1, [person('a', null), person('b', null, { withdrawn: true })])], [person('c', null)], 2);
    expect(planAutoSquad(s).placements[0]!.squadNumber).toBe(1);
  });
});

describe('roster helpers', () => {
  it('moves shooters up and down the order', () => {
    expect(moved(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moved(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
  });

  it('flags squads changed since the cards were printed', () => {
    const s = setup([squad(1, [], { changedAt: '2027-04-09T10:00:00Z' }), squad(2, [], { changedAt: '2027-04-09T12:00:00Z' })], [], 4, '2027-04-09T11:00:00Z');
    expect(needsReprint(s).map((q) => q.number)).toEqual([2]);
    expect(needsReprint(setup(s.squads, [], 4, null))).toEqual([]);
  });

  it('filters the roster', () => {
    const s = setup([squad(1, [person('Ann', 'Pirates', { checkedIn: true })])], [person('Bo', null), person('Cy', null, { withdrawn: true })]);
    const rows = rosterRows(s);
    expect(filterRows(rows, 'unsquadded', '').map((r) => r.firstName)).toEqual(['Bo']);
    expect(filterRows(rows, 'not-checked-in', '').map((r) => r.firstName)).toEqual(['Bo']);
    expect(filterRows(rows, 'withdrawn', '').map((r) => r.firstName)).toEqual(['Cy']);
    expect(filterRows(rows, 'all', 'pirates').map((r) => r.firstName)).toEqual(['Ann']);
    expect(filterRows(rows, 'all', 'squad 1').map((r) => r.firstName)).toEqual(['Ann']);
  });
});
