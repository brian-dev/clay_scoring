import type { AdminMember, AdminSquad, EventSetup, SquadPlacement } from './adminApi.ts';

/** Rules and helpers for managing shooters and squads after the import. */

export const fullName = (m: { firstName: string; lastName: string }) => `${m.firstName} ${m.lastName}`.trim();

/** Shooters who will actually shoot (withdrawn ones keep their place but don't count). */
export const activeMembers = (q: AdminSquad) => q.members.filter((m) => !m.withdrawn);

/** The real (non-practice) squads, in number order. */
export const realSquads = (setup: EventSetup) => setup.squads.filter((q) => !q.isPractice).sort((a, b) => a.number - b.number);

/** Squads over the event's squad size (a warning, not a block). */
export function overSize(setup: EventSetup): AdminSquad[] {
  return realSquads(setup).filter((q) => activeMembers(q).length > setup.event.squadSize);
}

/** Squads whose card would print differently since squad cards were last printed. */
export function needsReprint(setup: EventSetup): AdminSquad[] {
  const printed = setup.event.cardsPrintedAt;
  if (!printed) return [];
  return realSquads(setup).filter((q) => q.changedAt !== null && q.changedAt > printed);
}

/** Moves one id up (-1) or down (+1) in a list; returns a new list. */
export function moved<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const to = index + delta;
  if (to < 0 || to >= list.length) return [...list];
  const out = [...list];
  [out[index], out[to]] = [out[to]!, out[index]!];
  return out;
}

export interface AutoSquadPlan {
  placements: SquadPlacement[];
  /** Existing squads that receive shooters. */
  filled: number[];
  /** New squad numbers the plan creates. */
  created: number[];
}

/**
 * Puts everyone who isn't in a squad (and hasn't withdrawn) into squads of up to `size`,
 * keeping teams together where they fit: each team is cut into chunks of at most `size`,
 * the biggest chunks go first, and each goes into the first squad with room for the whole
 * chunk (existing squads that nobody has been scored in, then new squads). Shooters without
 * a team fill whatever room is left.
 */
export function planAutoSquad(setup: EventSetup): AutoSquadPlan {
  const size = Math.max(1, setup.event.squadSize);
  const people = setup.unsquadded.filter((s) => !s.withdrawn);
  const byTeam = new Map<string, typeof people>();
  const loners: typeof people = [];
  for (const p of people) {
    if (p.team) byTeam.set(p.team, [...(byTeam.get(p.team) ?? []), p]);
    else loners.push(p);
  }
  const sortNames = (a: (typeof people)[number], b: (typeof people)[number]) =>
    a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName);
  const chunks: (typeof people)[] = [];
  for (const team of [...byTeam.keys()].sort()) {
    const members = byTeam.get(team)!.sort(sortNames);
    for (let i = 0; i < members.length; i += size) chunks.push(members.slice(i, i + size));
  }
  chunks.sort((a, b) => b.length - a.length);

  // Open squads: existing ones with room and no scores, in number order.
  const bins = realSquads(setup)
    .filter((q) => !q.hasScores)
    .map((q) => ({ number: q.number, room: size - activeMembers(q).length, existing: true }))
    .filter((b) => b.room > 0);
  let next = Math.max(0, ...setup.squads.map((q) => q.number)) + 1;
  const newBin = () => {
    const b = { number: next++, room: size, existing: false };
    bins.push(b);
    return b;
  };

  const placements: SquadPlacement[] = [];
  const put = (who: (typeof people)[number], bin: { number: number; room: number }) => {
    placements.push({ shooterId: who.shooterId, squadNumber: bin.number });
    bin.room -= 1;
  };
  for (const chunk of chunks) {
    const bin = bins.find((b) => b.room >= chunk.length) ?? newBin();
    for (const who of chunk) put(who, bin);
  }
  for (const who of loners.sort(sortNames)) put(who, bins.find((b) => b.room > 0) ?? newBin());

  const used = new Set(placements.map((p) => p.squadNumber));
  return {
    placements,
    filled: bins.filter((b) => b.existing && used.has(b.number)).map((b) => b.number),
    created: bins.filter((b) => !b.existing && used.has(b.number)).map((b) => b.number),
  };
}

/** "Put 12 shooters into squads of up to 4: fills squads 3 and 5 and adds squads 9–11." */
export function describePlan(plan: AutoSquadPlan, size: number): string {
  const n = plan.placements.length;
  const list = (nums: number[]) =>
    nums.length === 1 ? `squad ${nums[0]}` : nums.length === 2 ? `squads ${nums[0]} and ${nums[1]}` : `squads ${nums.slice(0, -1).join(', ')} and ${nums.at(-1)}`;
  const parts = [plan.filled.length ? `fills ${list(plan.filled)}` : '', plan.created.length ? `adds ${list(plan.created)}` : ''].filter(Boolean);
  return `Put ${n} shooter${n === 1 ? '' : 's'} into squads of up to ${size}${parts.length ? `: ${parts.join(' and ')}` : ''}. Teams stay together where they fit.`;
}

export type Filter = 'all' | 'unsquadded' | 'not-checked-in' | 'withdrawn';

export interface RosterRow extends Omit<AdminMember, 'shootOrder'> {
  squadId: string | null;
  squadNumber: number | null;
  shootOrder: number | null;
}

/** Everyone in the event, with their squad (if any), sorted by last name. */
export function rosterRows(setup: EventSetup): RosterRow[] {
  const rows: RosterRow[] = [];
  for (const q of setup.squads) {
    if (q.isPractice) continue;
    for (const m of q.members) rows.push({ ...m, squadId: q.id, squadNumber: q.number, shootOrder: m.shootOrder });
  }
  for (const m of setup.unsquadded) rows.push({ ...m, squadId: null, squadNumber: null, shootOrder: null });
  return rows.sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
}

export function filterRows(rows: RosterRow[], filter: Filter, search: string): RosterRow[] {
  const q = search.trim().toLowerCase();
  return rows.filter((r) => {
    if (filter === 'unsquadded' && (r.squadId || r.withdrawn)) return false;
    if (filter === 'not-checked-in' && (r.checkedIn || r.withdrawn)) return false;
    if (filter === 'withdrawn' && !r.withdrawn) return false;
    if (!q) return true;
    return [fullName(r), r.team ?? '', r.division ?? '', r.registrationRef ?? '', r.squadNumber ? `squad ${r.squadNumber}` : '']
      .some((v) => v.toLowerCase().includes(q));
  });
}
