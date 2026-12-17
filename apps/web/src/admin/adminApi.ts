import type { Branding, GameType, RoundLayout } from '@slayin/core';
import type { Lifecycle, LifecycleApi } from '../lib/lifecycle.ts';
import type { ImportRow } from './registration.ts';

/** Organizer-side operations. Implemented for Supabase and for demo mode. */

export type TieBreak = 'countback' | 'shoot-off';
export type AdultNameFormat = 'full' | 'initial-last';
/** How shooters take turns at each station. */
export type TurnOrder = 'one-at-a-time' | 'alternating-pairs';
export type PresentationKind = 'single' | 'report_pair' | 'true_pair' | 'following_pair';

export interface EventSummary extends Lifecycle {
  id: string;
  name: string;
  eventDate: string | null;
  joinCode: string;
  status: 'setup' | 'live' | 'locked';
}

export interface EventSettings extends EventSummary {
  venue: string | null;
  tieBreak: TieBreak;
  lewisGroups: number | null;
  teamBestN: number | null;
  adultNameFormat: AdultNameFormat;
  turnOrder: TurnOrder;
  /** Theme, title, tagline, accent, mark or logo, sponsors (validated). */
  branding: Branding;
  /** Public address name for the boards (/e/<publicSlug>/board), e.g. "slayin-2027". */
  publicSlug: string | null;
}

export interface AdminStation {
  id: string;
  number: number;
  name: string;
  targetCount: number;
  qrToken: string;
  /** How targets are presented; applied to the whole station. */
  presentation: PresentationKind;
  /** The game (course) this station belongs to. */
  gameId: string;
  /** Number of presentations of each kind, for stations built from a game template (e.g. "5 true pairs"). */
  presentationSummary: string;
}

/** A game in the event: the custom sporting course, or one added from a template (trap, skeet, Whizbang...). */
export interface AdminGame {
  id: string;
  name: string;
  /** null = the event's own custom course (stations edited one by one). */
  gameType: GameType | null;
  turnOrder: 'one-at-a-time' | 'squad-rotation';
  sortOrder: number;
}

export interface AdminDivision {
  id: string;
  name: string;
  sortOrder: number;
  awardsDepth: number;
}

export interface AdminMember {
  shooterId: string;
  firstName: string;
  lastName: string;
  isMinor: boolean;
  division: string | null;
  team: string | null;
  shootOrder: number;
}

export interface AdminSquad {
  id: string;
  number: number;
  isPractice: boolean;
  qrToken: string;
  startStationNumber: number | null;
  members: AdminMember[];
}

export interface EventSetup {
  event: EventSettings;
  /** The event's custom course (the first game). */
  courseId: string;
  games: AdminGame[];
  stations: AdminStation[];
  divisions: AdminDivision[];
  teams: { id: string; name: string }[];
  squads: AdminSquad[];
  /** Registered shooters not yet in a squad. */
  unsquadded: Omit<AdminMember, 'shootOrder'>[];
  shooterCount: number;
}

export interface ClearedScores {
  scores: number;
  confirmations: number;
  disputes: number;
}

export interface StationInput {
  id?: string;
  number: number;
  name: string;
  targetCount: number;
  presentation: PresentationKind;
}

export type ImportResult =
  | { ok: true; shooters: number; teamsCreated: number; squadsCreated: number }
  | { ok: false; errors: { row: number; message: string }[] };

export interface AdminApi {
  readonly mode: 'supabase' | 'demo';
  currentUser(): Promise<{ email: string } | null>;
  signIn(email: string, password: string): Promise<void>;
  /** Email a one-time sign-in link (coaches and organizers without a password). */
  sendSignInLink(email: string): Promise<void>;
  /** Leaves the page for Google, then comes back signed in. */
  signInWithGoogle(): Promise<void>;
  signUp(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;

  /** Every event you organize, including archived ones and those in Trash. */
  listEvents(): Promise<EventSummary[]>;
  /** Archive, Trash, restore and delete forever. */
  readonly lifecycle: LifecycleApi;
  createEvent(input: { name: string; joinCode: string; scorerPin: string; refereePin: string; displayName: string }): Promise<string>;
  loadSetup(eventId: string): Promise<EventSetup>;
  updateEvent(eventId: string, patch: Partial<Omit<EventSettings, 'id' | 'joinCode'>>): Promise<void>;
  setPins(eventId: string, scorerPin: string, refereePin: string): Promise<void>;
  /** Upload a logo image (PNG, JPEG or WebP, up to 512 KB) and return its public URL. */
  uploadLogo(eventId: string, file: File): Promise<string>;
  /**
   * Remove every score, station confirmation and dispute for the event, keeping its setup and
   * registrations. `confirmCode` must be the event code. Refused while results are locked.
   */
  clearScores(eventId: string, confirmCode: string): Promise<ClearedScores>;

  saveStation(eventId: string, courseId: string, station: StationInput): Promise<void>;
  deleteStation(stationId: string): Promise<void>;
  /** Adds a game from a layout (a standard one, or edited); its stations get the next numbers. */
  addGame(eventId: string, name: string, layout: RoundLayout): Promise<void>;
  renameGame(gameId: string, name: string): Promise<void>;
  /** Refused once the game has scores. */
  deleteGame(gameId: string): Promise<void>;

  addDivisions(eventId: string, divisions: { name: string; sortOrder: number }[]): Promise<void>;
  updateDivision(divisionId: string, patch: { awardsDepth?: number; sortOrder?: number }): Promise<void>;
  deleteDivision(divisionId: string): Promise<void>;

  importRegistrations(eventId: string, rows: ImportRow[]): Promise<ImportResult>;
  setSquadStart(squadId: string, stationId: string | null): Promise<void>;
  /** Squad 99 with two practice shooters, for the volunteer phone check. */
  ensurePracticeSquad(eventId: string): Promise<void>;
  /** Removes the practice squad, its two practice shooters and any practice taps. Real squads are untouched. */
  removePracticeSquad(eventId: string): Promise<void>;
}

/** Problems the organizer can fix (wrong password, duplicate code...). */
export class AdminError extends Error {
  override name = 'AdminError';
}

/** Presentation rows for a station: pairs need an even target count, otherwise singles. */
export function presentationRows(targetCount: number, kind: PresentationKind) {
  const pairs = kind !== 'single' && targetCount % 2 === 0;
  const per = pairs ? 2 : 1;
  return Array.from({ length: targetCount / per }, (_, i) => ({ ord: i + 1, kind: pairs ? kind : ('single' as const), target_count: per }));
}
