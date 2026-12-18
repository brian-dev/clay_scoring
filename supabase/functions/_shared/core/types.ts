// GENERATED from packages/core/src by scripts/sync-core.mjs. Do not edit here.
import type { Branding } from './branding.ts';
/**
 * Shared domain types. These mirror the database tables (see supabase/migrations)
 * but use camelCase and only the fields the scoring logic needs.
 */

export type Result = 'hit' | 'miss';

/**
 * official — entered by a station scorer (or referee correction)
 * paper    — entered by an admin from a paper backup card
 * shadow   — unofficial squad-entered score, used only for comparison
 * practice — phone-check / training scores, never counted
 */
export type ScoreKind = 'official' | 'paper' | 'shadow' | 'practice';

export type TieBreakMethod = 'countback' | 'shoot-off';

export type AdultNameFormat = 'full' | 'initial-last';

export interface Station {
  id: string;
  /** Course order. Countback compares stations from the highest number down. */
  number: number;
  name: string;
  targetCount: number;
  /** The game (course) this station belongs to, when the event has several games. */
  gameId?: string;
}

/** One game in an event (trap, skeet, a sporting course...). */
export interface Game {
  id: string;
  name: string;
  gameType: string | null;
  sortOrder: number;
  /** False: the game has its own results only, and isn't part of High Overall, divisions or teams. */
  countsOverall?: boolean;
  /** Scored as whole rounds by one person (5-Stand): no stand-by-stand confirmations. */
  oneScorer?: boolean;
  /** Someone may shoot it again; their best round counts. */
  reentry?: boolean;
}

export interface Division {
  id: string;
  name: string;
  sortOrder: number;
  /** How many places receive awards (e.g. 3). */
  awardsDepth: number;
}

export interface Team {
  id: string;
  name: string;
}

export interface Shooter {
  id: string;
  firstName: string;
  lastName: string;
  /** Under 18 (kept for divisions and reports; names show in full like everyone else's). */
  isMinor: boolean;
  divisionId: string | null;
  teamId: string | null;
  squadId: string | null;
  /** Withdrawn: shown as WD with their scores, but never ranked (no awards, team or Lewis score). */
  withdrawn?: boolean;
  /** Not in a squad, but has shot a one-scorer game: listed in that game's results only. */
  gameOnly?: boolean;
}

export interface Squad {
  id: string;
  number: number;
  /** Shooter ids in shooting order. */
  shooterIds: string[];
  /** When each squad is a team: the team's name (shown as "Orange Crush · Squad 3"). */
  teamName?: string | null;
}

export interface ScoreRecord {
  /** Client-generated UUID; makes re-sent taps idempotent. */
  id: string;
  shooterId: string;
  stationId: string;
  targetNo: number;
  result: Result;
  kind: ScoreKind;
  /** ISO timestamp assigned by the server. */
  serverTs: string;
  /** Id of the record this one replaces (undo, re-tap or referee correction). */
  supersedesId: string | null;
}

export type ConfirmationStatus = 'confirmed' | 'disputed' | 'resolved';

export interface StationConfirmation {
  squadId: string;
  stationId: string;
  status: ConfirmationStatus;
}

export interface Dispute {
  id: string;
  shooterId: string;
  stationId: string;
  open: boolean;
}

export interface EventConfig {
  id: string;
  name: string;
  tieBreak: TieBreakMethod;
  /** Number of Lewis Class groups, or null when Lewis Class is not used. */
  lewisGroups: number | null;
  /** Team total counts only the best N member scores; null = all members. */
  teamBestN: number | null;
  adultNameFormat: AdultNameFormat;
  /** Look of the boards; defaults to Birdline with the event name as title. */
  branding?: Branding;
}
