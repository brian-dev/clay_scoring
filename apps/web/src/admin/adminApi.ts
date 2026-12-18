import type { Branding, GameType, LineOrder, LinePick, RoundLayout } from '@slayin/core';
import type { Lifecycle, LifecycleApi } from '../lib/lifecycle.ts';
import type { TeamMode } from './teamNames.ts';
import type { LineRoundsApi } from '../lib/lineApi.ts';
import type { ImportRow } from './registration.ts';
import type { ReportSource } from '../report/report.ts';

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
  /** The organization the event belongs to. */
  orgId?: string | null;
  orgName?: string | null;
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
  /** Squad size the organizer aims for (default 4); bigger squads get a warning, not a block. */
  squadSize: number;
  /** When squad cards were last printed (null = never); squads changed since need reprinting. */
  cardsPrintedAt: string | null;
  /** How teams work: each squad is a team, teams separate from squads, or no team scoring. */
  teamMode: TeamMode;
  /** Winners go in the club's results feed (for its website) once the event is locked. */
  publishResults: boolean;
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
  /** Its targets count toward High Overall, divisions and teams; otherwise it has its own results only. */
  countsOverall: boolean;
  /** 5-Stand and Compak: one person scores whole rounds, the line moving over after each rotation. */
  oneScorer: boolean;
  linePick: LinePick;
  lineOrder: LineOrder;
  /** Shooters may shoot it again; their best round counts. */
  reentry: boolean;
}

export type GameSettings = Pick<AdminGame, 'countsOverall' | 'oneScorer' | 'linePick' | 'lineOrder' | 'reentry'>;
/** Games one person can score for the whole line. */
export const canRunLine = (g: Pick<AdminGame, 'gameType'>) => g.gameType === 'five_stand' || g.gameType === 'compak';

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
  divisionId: string | null;
  teamId: string | null;
  registrationRef: string | null;
  /** Withdrawn: keeps their scores, shown as WD, never ranked. */
  withdrawn: boolean;
  checkedIn: boolean;
  /** Has at least one score: can't move to another squad or be deleted (only withdrawn). */
  hasScores: boolean;
}

export interface AdminSquad {
  id: string;
  number: number;
  isPractice: boolean;
  qrToken: string;
  startStationNumber: number | null;
  members: AdminMember[];
  /** Last time this squad's card would print differently. */
  changedAt: string | null;
  /** Someone in it has been scored: it can't be deleted. */
  hasScores: boolean;
  /** When each squad is a team: the squad's team. */
  teamId: string | null;
  teamName: string | null;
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
  | { ok: true; shooters: number; skipped: number; teamsCreated: number; squadsCreated: number; oversized: OversizedSquad[] }
  | { ok: false; errors: { row: number; message: string }[] };

/** A shooter as entered on the Shooters tab. Team is a name: a new one is created. */
/** A squad over the squad size after an import (flagged for correction, not blocked). */
export interface OversizedSquad {
  number: number;
  team: string | null;
  count: number;
}

export interface ShooterInput {
  firstName: string;
  lastName: string;
  isMinor: boolean;
  divisionId: string | null;
  team: string;
  registrationRef: string;
  email: string;
  phone: string;
}

export interface ShooterContact {
  email: string | null;
  phone: string | null;
}

export interface SquadPlacement {
  shooterId: string;
  squadNumber: number;
}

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
  createEvent(input: { name: string; joinCode: string; scorerPin: string; refereePin: string; displayName: string; orgId?: string | null }): Promise<string>;
  loadSetup(eventId: string): Promise<EventSetup>;
  /** Everything recorded at the event, for its report. Organizers only. */
  loadReport(eventId: string): Promise<ReportSource>;
  updateEvent(eventId: string, patch: Partial<Omit<EventSettings, 'id' | 'joinCode'>>): Promise<void>;
  setPins(eventId: string, scorerPin: string, refereePin: string): Promise<void>;
  /** The code in the QR on the volunteer sign-in sheet (signs people in as scorers). */
  volunteerCode(eventId: string): Promise<string>;
  /** Makes a new code: printed sheets with the old one stop working; people already signed in stay signed in. */
  replaceVolunteerCode(eventId: string): Promise<string>;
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
  /**
   * Picks or changes a game's type, the event's first game included: its stations are replaced by the
   * layout's. With no layout it becomes your own stations, keeping the ones it has. Refused once it has scores.
   */
  setGame(gameId: string, name: string, layout: RoundLayout | null): Promise<void>;
  updateGame(gameId: string, patch: Partial<GameSettings>): Promise<void>;
  /** 5-Stand rounds: list them, or correct one. */
  lineRounds: LineRoundsApi;
  /** Refused once the game has scores. */
  deleteGame(gameId: string): Promise<void>;

  addDivisions(eventId: string, divisions: { name: string; sortOrder: number }[]): Promise<void>;
  updateDivision(divisionId: string, patch: { awardsDepth?: number; sortOrder?: number }): Promise<void>;
  deleteDivision(divisionId: string): Promise<void>;

  importRegistrations(eventId: string, rows: ImportRow[]): Promise<ImportResult>;
  setSquadStart(squadId: string, stationId: string | null): Promise<void>;
  /** Squad 99 with two practice shooters, for the volunteer phone check. */
  ensurePracticeSquad(eventId: string): Promise<void>;

  // Shooters and squads after the import
  /** Adds (shooterId null) or edits a shooter; returns its id. */
  saveShooter(eventId: string, shooterId: string | null, input: ShooterInput): Promise<string>;
  shooterContact(shooterId: string): Promise<ShooterContact>;
  /** Puts a shooter in a squad at a position (null = last), or out of any squad (squadId null). Refused once they have scores. */
  placeShooter(shooterId: string, squadId: string | null, position: number | null): Promise<void>;
  /** Saves a squad's shooting order: every member, in order. */
  setSquadOrder(squadId: string, shooterIds: string[]): Promise<void>;
  setWithdrawn(shooterId: string, withdrawn: boolean): Promise<void>;
  /** Only for shooters with no scores. */
  deleteShooter(shooterId: string): Promise<void>;
  setCheckedIn(shooterId: string, checkedIn: boolean): Promise<void>;
  /** Adds an empty squad (number null = next); returns its number. */
  addSquad(eventId: string, number: number | null): Promise<number>;
  renumberSquad(squadId: string, number: number): Promise<void>;
  /** Only squads nobody has been scored in; returns how many shooters became unsquadded. */
  deleteSquad(squadId: string): Promise<number>;
  applySquadPlan(eventId: string, plan: SquadPlacement[]): Promise<{ placed: number; squadsCreated: number }>;
  markCardsPrinted(eventId: string): Promise<void>;
  /** How teams work; refused once anyone in the event has a score. */
  setTeamMode(eventId: string, mode: TeamMode): Promise<void>;
  /** Each squad is a team: renames a squad's team. */
  renameSquadTeam(squadId: string, name: string): Promise<void>;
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
