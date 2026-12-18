import type { Branding, GameType, RoundLayout, TargetMeta } from '@slayin/core';
import type { MissTag, Result } from '../lib/outbox.ts';
import type { Transport } from '../lib/sync.ts';
import type { Lifecycle, LifecycleApi } from '../lib/lifecycle.ts';
import type { Presentation, RosterShooter, TurnOrder } from '../scorer/stationScoring.ts';

/** Team practices: roster, practices, rounds and coach access. Implemented for Supabase and demo mode. */

export type ClubRole = 'coach' | 'board';

export interface ClubAccess {
  /** False until the account confirms it's 18 or older; nothing is linked before that. */
  adult?: boolean;
  email: string | null;
  roles: ClubRole[];
}

export interface RosterMember {
  id: string;
  firstName: string;
  lastName: string;
  isMinor: boolean;
  division: string | null;
  active: boolean;
  /** Parent emails; parents see only their own shooters on the team site. */
  guardians: string[];
}

export type MemberInput = Omit<RosterMember, 'id' | 'guardians'> & { id?: string };

export interface PracticeSummary extends Lifecycle {
  id: string;
  date: string;
  name: string;
  venue: string | null;
  rounds: number;
  shooters: number;
}

export interface PracticeStation {
  id: string;
  number: number;
  name: string;
  targetCount: number;
  presentations: Presentation[];
  targets: TargetMeta[];
}

export interface PracticeRound {
  id: string;
  no: number;
  gameType: GameType;
  turnOrder: Extract<TurnOrder, 'one-at-a-time' | 'squad-rotation'>;
  stations: PracticeStation[];
}

export interface PracticeSquad {
  id: string;
  number: number;
  shooters: (RosterShooter & { memberId: string | null })[];
}

export interface RoundEntry {
  courseId: string;
  shooterId: string;
  startPost: number | null;
  yardage: number | null;
}

/** Latest score per target, from the server: `${shooterId}|${stationId}|${targetNo}`. */
export type ScoreMap = Map<string, { result: Result; tag: MissTag | null; recordId: string }>;

export interface PracticeDetail extends Lifecycle {
  id: string;
  /** Locked: scores can't change (archiving locks a practice). */
  locked: boolean;
  date: string;
  name: string;
  venue: string | null;
  squads: PracticeSquad[];
  rounds: PracticeRound[];
  entries: RoundEntry[];
  /** Coach notes by roster member id. */
  notes: Record<string, string>;
  scores: ScoreMap;
}

export interface PracticeApi {
  readonly mode: 'supabase' | 'demo';
  /** Claims any coach/board invite for the signed-in email, and says what this person can do. */
  access(): Promise<ClubAccess>;
  /** The club's own look for the practice tracker (public; shown on the sign-in page too). */
  clubBranding(): Promise<Branding>;

  listRoster(): Promise<RosterMember[]>;
  saveMember(m: MemberInput): Promise<string>;
  setGuardians(memberId: string, emails: string[]): Promise<void>;

  /** Board only: who has coach and board access. */
  listInvites(): Promise<{ email: string; role: ClubRole }[]>;
  setInvite(email: string, role: ClubRole, on: boolean): Promise<void>;

  /** Every practice, including archived ones and those in Trash. */
  listPractices(): Promise<PracticeSummary[]>;
  /** Archive, Trash, restore and delete forever. */
  readonly lifecycle: LifecycleApi;
  /** Reopens a locked practice so scores can change again. */
  unlock(practiceId: string): Promise<void>;
  createPractice(input: { date: string; name: string; venue: string; memberIds: string[]; groupSize: number }): Promise<string>;
  loadPractice(id: string): Promise<PracticeDetail>;
  addShooters(practiceId: string, memberIds: string[], groupSize: number): Promise<number>;
  addRound(practiceId: string, layout: RoundLayout): Promise<string>;
  deleteRound(courseId: string): Promise<void>;
  /** Removes a group and its shooters' scores from a practice (club members stay on the roster). */
  removeGroup(practiceId: string, squadId: string): Promise<void>;
  setEntry(entry: RoundEntry & { practiceId: string }): Promise<void>;
  saveNote(practiceId: string, memberId: string, note: string): Promise<void>;

  transport: Transport;
}

export class PracticeError extends Error {
  override name = 'PracticeError';
}

export const scoreKey = (shooterId: string, stationId: string, targetNo: number) => `${shooterId}|${stationId}|${targetNo}`;

export const normalizeEmail = (e: string) => e.trim().toLowerCase();
export const isEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizeEmail(e));

/** Hits and targets scored for one shooter in one round. */
export function roundTally(round: PracticeRound, shooterId: string, scores: ScoreMap) {
  let hits = 0;
  let scored = 0;
  let total = 0;
  for (const st of round.stations) {
    for (let t = 1; t <= st.targetCount; t++) {
      total++;
      const s = scores.get(scoreKey(shooterId, st.id, t));
      if (s) {
        scored++;
        if (s.result === 'hit') hits++;
      }
    }
  }
  return { hits, scored, total };
}
