import type { DistanceRule, SideEntryType, SideGameKind, SideGamePreset, SideGameRaw } from '@slayin/core';

/**
 * Side games (flurry, long bird, knockout, chips...) for organizers, coaches and the volunteers
 * running them. Money and tries come back only for organizers (coaches at practice).
 */

export interface SideTry {
  id: string;
  player: string;
  /** Count: targets broken. Distance: yards (null = lost). */
  score: number | null;
  at: string;
}

export type PayMethod = 'cash' | 'card' | 'other';
export const PAY_METHODS: { id: PayMethod; label: string }[] = [
  { id: 'cash', label: 'Cash' },
  { id: 'card', label: 'Card' },
  { id: 'other', label: 'Other' },
];

export interface SidePayment {
  id: string;
  player: string | null;
  amount: number;
  method: PayMethod;
  note: string | null;
  at: string;
}

export interface SideGameState extends SideGameRaw {
  /** Organizers only. */
  try_log?: SideTry[];
  /** Organizers only. */
  payments?: SidePayment[];
}

export interface SideState {
  /** Organizers (coaches at practice) see money and tries, and can set games up. */
  organizer: boolean;
  games: SideGameState[];
  /** Registered shooters to pick from. */
  roster: { id: string; name: string }[];
}

export interface SideGameInput {
  name: string;
  kind: SideGameKind;
  preset: SideGamePreset;
  entry_type?: SideEntryType;
  targets?: number | null;
  distance_rule?: DistanceRule;
  strikes?: number;
}

/** Who is entering: a registered shooter, a walk-up, or a group. */
export type SidePlayerInput =
  | { shooter_id: string }
  | { first_name: string; last_name: string }
  | { group_name: string; members: string[] };

export interface MemberSideStat {
  member: string;
  name: string;
  practice: string;
  date: string;
  game: string;
  played: number;
  won: number;
}

export interface SideGamesApi {
  state(eventId: string): Promise<SideState>;
  saveGame(eventId: string, gameId: string | null, input: SideGameInput): Promise<string>;
  setStatus(gameId: string, status: 'open' | 'closed'): Promise<void>;
  deleteGame(gameId: string): Promise<void>;
  /** Returns the player (the existing one if they're already in the game). */
  addPlayer(gameId: string, player: SidePlayerInput): Promise<string>;
  recordPayment(gameId: string, playerId: string | null, amount: number, method: PayMethod, note?: string): Promise<void>;
  recordTry(gameId: string, playerId: string, score: number | null): Promise<void>;
  startRound(gameId: string, playerIds: string[]): Promise<string>;
  markRound(roundId: string, playerId: string, action: 'strike' | 'undo'): Promise<void>;
  deleteRound(roundId: string): Promise<void>;
  deleteTry(tryId: string): Promise<void>;
  deletePayment(paymentId: string): Promise<void>;
  deletePlayer(playerId: string): Promise<void>;
  /** Practice: elimination rounds won and played per club member (coaches: everyone; parents: their own). */
  /** For one club, by its short name (organizations.slug). */
  memberStats(club: string): Promise<MemberSideStat[]>;
}

export class SideError extends Error {
  override name = 'SideError';
}

/** Money taken in one game, by method. */
export function moneyTotals(payments: readonly SidePayment[]) {
  const byMethod = new Map<PayMethod, number>();
  let total = 0;
  for (const p of payments) {
    total += Number(p.amount);
    byMethod.set(p.method, (byMethod.get(p.method) ?? 0) + Number(p.amount));
  }
  return { total, byMethod };
}

export const dollars = (n: number) => `$${n.toFixed(2).replace(/\.00$/, '')}`;

/** Season and per-practice rounds won, per member, best first. */
export function summarizeMemberStats(stats: readonly MemberSideStat[], practiceId?: string) {
  const by = new Map<string, { member: string; name: string; won: number; played: number }>();
  for (const s of stats) {
    if (practiceId && s.practice !== practiceId) continue;
    const t = by.get(s.member) ?? { member: s.member, name: s.name, won: 0, played: 0 };
    t.won += s.won;
    t.played += s.played;
    by.set(s.member, t);
  }
  return [...by.values()].sort((a, b) => b.won - a.won || a.played - b.played || a.name.localeCompare(b.name));
}
