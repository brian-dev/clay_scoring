import type { RoundLayout } from '@slayin/core';
import type { TapPayload } from '../lib/outbox.ts';
import type { Transport } from '../lib/sync.ts';
import { normalizeBranding } from '@slayin/core';
import type { MyOrg } from '../account/accountApi.ts';
import { localLifecycle } from '../lib/lifecycle.ts';
import {
  PracticeError,
  isEmail,
  normalizeEmail,
  scoreKey,
  type PracticeApi,
  type PracticeDetail,
  type PracticeRound,
  type PracticeSquad,
  type RosterMember,
  type RoundEntry,
  type ScoreMap,
} from './practiceApi.ts';

/**
 * Demo-mode practice tracker: roster, practices and rounds kept in this browser (localStorage).
 * Taps go through the demo scoring "server" (the same store the event demo uses), so the
 * offline outbox and sync work exactly as on a real phone.
 */

interface DemoPractice {
  id: string;
  orgId: string;
  date: string;
  name: string;
  venue: string | null;
  squads: PracticeSquad[];
  rounds: PracticeRound[];
  entries: RoundEntry[];
  notes: Record<string, string>;
  status?: string;
  archivedAt?: string | null;
  deletedAt?: string | null;
}
interface DemoState {
  members: (RosterMember & { orgId: string })[];
  /** Each club's saved look, by club id. */
  looks: Record<string, unknown>;
  practices: DemoPractice[];
  seq: number;
}

const KEY = 'cs.demo.practice';
const DEMO_CLUB = 'demo-org';
const SCORING_KEY = 'cs.demo.scoring';

function seed(): DemoState {
  const names: [string, string, string][] = [
    ['Avery', 'Molina', 'Intermediate'], ['Cole', 'Ramsey', 'Intermediate'], ['Jaden', 'Torres', 'Junior'], ['Kaylee', 'Sutton', 'Intermediate'],
    ['Mason', 'Briggs', 'Junior'], ['Riley', 'Gentry', 'Intermediate'], ['Sophie', 'Lowell', 'Junior'], ['Wyatt', 'Hargrove', 'Intermediate'],
  ];
  return {
    members: names.map(([firstName, lastName, division], i) => ({
      orgId: DEMO_CLUB, id: `dm${i + 1}`, firstName, lastName, isMinor: true, division, active: true,
      guardians: i === 3 ? ['parent@demo.test'] : [],
    })),
    looks: {},
    practices: [],
    seq: 100,
  };
}

function demoTaps(): (TapPayload & { serverTs: string })[] {
  try {
    return (JSON.parse(localStorage.getItem(SCORING_KEY) ?? 'null')?.taps ?? []) as (TapPayload & { serverTs: string })[];
  } catch {
    return [];
  }
}

/** Latest live score per target, the way the database's effective_scores view works. */
export function demoScoreMap(taps: (TapPayload & { serverTs: string })[]): ScoreMap {
  const counting = taps.filter((t) => t.kind === 'official' && t.miss_tag !== 'malfunction');
  const superseded = new Set(counting.map((t) => t.supersedes_id).filter(Boolean));
  const out: ScoreMap = new Map();
  for (const t of [...counting].sort((a, b) => (a.serverTs < b.serverTs ? -1 : a.serverTs > b.serverTs ? 1 : 0))) {
    if (superseded.has(t.id)) continue;
    out.set(scoreKey(t.shooter_id, t.station_id, t.target_no), { result: t.result, tag: t.miss_tag ?? null, recordId: t.id });
  }
  return out;
}

export interface DemoClubs {
  /** The organizations the demo person belongs to. */
  mine: () => Promise<MyOrg[]>;
  /** Every organization in this browser's demo. */
  all: () => Promise<{ id: string; name: string; slug: string; suspended: boolean }[]>;
}

export function createDemoPracticeApi(transport: Transport, clubs: DemoClubs): PracticeApi {
  let state: DemoState;
  try {
    state = JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? seed();
  } catch {
    state = seed();
  }
  // Saved before clubs: everything belonged to the demo club.
  state.looks ??= {};
  for (const m of state.members) m.orgId ??= DEMO_CLUB;
  for (const p of state.practices) {
    p.orgId ??= DEMO_CLUB;
    p.status ??= 'live';
    p.archivedAt ??= null;
    p.deletedAt ??= null;
  }
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* memory only */
    }
  };
  const id = (p: string) => `${p}-${++state.seq}`;
  const practice = (pid: string) => {
    const p = state.practices.find((x) => x.id === pid);
    if (!p) throw new PracticeError('Practice not found.');
    return p;
  };

  const addShooters = (p: DemoPractice, memberIds: string[], groupSize: number) => {
    const size = Math.max(1, Math.min(groupSize || 5, 12));
    let added = 0;
    for (const mid of memberIds) {
      const m = state.members.find((x) => x.id === mid && x.orgId === p.orgId);
      if (!m || p.squads.some((q) => q.shooters.some((s) => s.memberId === mid))) continue;
      let squad = [...p.squads].reverse().find((q) => q.shooters.length < size);
      if (!squad) p.squads.push((squad = { id: id('psq'), number: p.squads.length + 1, shooters: [] }));
      const sh = { id: id('psh'), firstName: m.firstName, lastName: m.lastName, isMinor: m.isMinor, memberId: m.id };
      squad.shooters.push(sh);
      added++;
      // Trap rounds already added get a start post for the late arrival.
      for (const r of p.rounds) {
        p.entries.push({ courseId: r.id, shooterId: sh.id, startPost: r.gameType.startsWith('trap_') ? ((squad.shooters.length - 1) % 5) + 1 : null, yardage: null });
      }
    }
    return added;
  };

  return {
    mode: 'demo',
    lifecycle: localLifecycle(
      (pid) => state.practices.find((p) => p.id === pid) as (DemoPractice & { archivedAt: string | null; deletedAt: string | null }) | undefined,
      save,
      (pid) => {
        state.practices = state.practices.filter((p) => p.id !== pid);
      },
      (m) => new PracticeError(m),
    ),
    transport,

    async clubLook(slug) {
      const o = (await clubs.all()).find((x) => x.slug === slug.toLowerCase() && !x.suspended);
      return o ? { name: o.name, slug: o.slug, branding: normalizeBranding(state.looks[o.id], o.name) } : null;
    },
    async saveClubLook(clubId, branding) {
      if ((await clubs.mine()).find((o) => o.id === clubId)?.role !== 'owner') throw new PracticeError("Only owners can change the club's look.");
      state.looks[clubId] = branding;
      save();
    },

    async access() {
      const mine = (await clubs.mine()).filter((o) => !o.suspended);
      return { email: 'organizer@demo', clubs: mine.map((o) => ({ id: o.id, name: o.name, slug: o.slug, role: o.role, branding: normalizeBranding(state.looks[o.id], o.name) })) };
    },

    async listRoster(clubId) {
      return structuredClone(state.members.filter((m) => m.orgId === clubId).sort((a, b) => a.firstName.localeCompare(b.firstName) || a.lastName.localeCompare(b.lastName)));
    },
    async saveMember(clubId, m) {
      if (!m.firstName.trim()) throw new PracticeError('First name is required.');
      const row = { firstName: m.firstName.trim(), lastName: m.lastName.trim(), isMinor: m.isMinor, division: m.division?.trim() || null, active: m.active };
      if (m.id) {
        state.members = state.members.map((x) => (x.id === m.id ? { ...x, ...row } : x));
        save();
        return m.id;
      }
      const nid = id('dm');
      state.members.push({ orgId: clubId, id: nid, ...row, guardians: [] });
      save();
      return nid;
    },
    async setGuardians(memberId, emails) {
      const clean = [...new Set(emails.map(normalizeEmail).filter(Boolean))];
      const bad = clean.find((e) => !isEmail(e));
      if (bad) throw new PracticeError(`"${bad}" is not an email address.`);
      state.members = state.members.map((m) => (m.id === memberId ? { ...m, guardians: clean } : m));
      save();
    },

    async unlock(pid) {
      practice(pid).status = 'live';
      save();
    },

    async listPractices(clubId) {
      return state.practices
        .filter((p) => p.orgId === clubId)
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
        .map((p) => ({ id: p.id, date: p.date, name: p.name, venue: p.venue, rounds: p.rounds.length, shooters: p.squads.reduce((n, q) => n + q.shooters.length, 0), archivedAt: p.archivedAt ?? null, deletedAt: p.deletedAt ?? null }));
    },
    async createPractice({ clubId, date, name, venue, memberIds, groupSize }) {
      if (!date) throw new PracticeError('Pick the practice date.');
      const p: DemoPractice = { id: id('prac'), orgId: clubId, date, name: name.trim() || 'Practice', venue: venue.trim() || null, squads: [], rounds: [], entries: [], notes: {}, status: 'live', archivedAt: null, deletedAt: null };
      addShooters(p, memberIds, groupSize);
      state.practices.push(p);
      save();
      return p.id;
    },
    async loadPractice(pid): Promise<PracticeDetail> {
      const p = practice(pid);
      const { status, ...rest } = structuredClone(p);
      return { ...rest, locked: status === 'locked', archivedAt: p.archivedAt ?? null, deletedAt: p.deletedAt ?? null, scores: demoScoreMap(demoTaps()) };
    },
    async addShooters(pid, memberIds, groupSize) {
      const n = addShooters(practice(pid), memberIds, groupSize);
      save();
      return n;
    },
    async addRound(pid, layout: RoundLayout) {
      const p = practice(pid);
      if (layout.stations.length === 0) throw new PracticeError('A round needs at least one station.');
      const round: PracticeRound = {
        id: id('round'),
        no: Math.max(0, ...p.rounds.map((r) => r.no)) + 1,
        gameType: layout.gameType,
        turnOrder: layout.turnOrder,
        stations: layout.stations.map((s) => ({
          id: id('pst'),
          number: s.number,
          name: s.name,
          targetCount: s.targets.length,
          presentations: s.presentations,
          targets: s.targets,
        })),
      };
      p.rounds.push(round);
      const trap = layout.gameType.startsWith('trap_');
      for (const q of p.squads) {
        q.shooters.forEach((s, i) => p.entries.push({ courseId: round.id, shooterId: s.id, startPost: trap ? (i % 5) + 1 : null, yardage: null }));
      }
      save();
      return round.id;
    },
    async removeGroup(practiceId, squadId) {
      const p = practice(practiceId);
      p.squads = p.squads.filter((q) => q.id !== squadId).map((q, i) => ({ ...q, number: i + 1 }));
      save();
    },
    async deleteRound(courseId) {
      // Saved before clubs: everything belonged to the demo club.
  state.looks ??= {};
  for (const m of state.members) m.orgId ??= DEMO_CLUB;
  for (const p of state.practices) {
    p.orgId ??= DEMO_CLUB;
        p.rounds = p.rounds.filter((r) => r.id !== courseId);
        p.entries = p.entries.filter((e) => e.courseId !== courseId);
      }
      save();
    },
    async setEntry({ practiceId, courseId, shooterId, startPost, yardage }) {
      const p = practice(practiceId);
      if (startPost !== null && (startPost < 1 || startPost > 5)) throw new PracticeError('Start post must be 1 to 5.');
      if (yardage !== null && (yardage < 16 || yardage > 27)) throw new PracticeError('Yardage must be 16 to 27.');
      p.entries = p.entries.filter((e) => !(e.courseId === courseId && e.shooterId === shooterId));
      p.entries.push({ courseId, shooterId, startPost, yardage });
      save();
    },
    async saveNote(pid, memberId, note) {
      const p = practice(pid);
      if (note.trim()) p.notes[memberId] = note.trim();
      else delete p.notes[memberId];
      save();
    },
  };
}

export const resetDemoPractice = () => {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
};
