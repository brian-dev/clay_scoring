import type { Branding } from '@slayin/core';
import type { Transport } from './sync.ts';
import type { SideGamesApi } from '../side/sideApi.ts';
import type { EventPack } from './eventPack.ts';
import type { LineRoundsApi } from './lineApi.ts';
import { turnRanges, type Presentation, type RosterShooter, type StationInfo, type TurnOrder } from '../scorer/stationScoring.ts';

/** What the scoring screens need from the backend. Implemented for Supabase and for demo mode. */

export type StaffRole = 'admin' | 'referee' | 'scorer';

export interface StaffSession {
  eventId: string;
  eventName: string;
  staffId: string;
  role: StaffRole;
  displayName: string;
}

export interface SquadInfo {
  id: string;
  number: number;
  isPractice: boolean;
  shooters: RosterShooter[];
  /** The event's turn order, read fresh each time a squad card is scanned. */
  turnOrder?: TurnOrder;
  /** Goes up each time the organizer clears the scores. */
  scoreRound?: number;
}

export interface DisputeView {
  id: string;
  raisedAt: string;
  note: string | null;
  raisedBy: string;
  squadId: string;
  squadNumber: number;
  stationId: string;
  stationNumber: number;
  stationName: string;
  targetCount: number;
  shooterId: string;
  firstName: string;
  lastName: string;
  isMinor: boolean;
}

export interface TargetScore {
  targetNo: number;
  result: 'hit' | 'miss';
  /** The record a correction supersedes. */
  recordId: string;
}

export interface ScoringApi {
  readonly mode: 'supabase' | 'demo';
  join(joinCode: string, pin: string, displayName: string): Promise<StaffSession>;
  /** The event a volunteer sign-in sheet is for; null when the code was replaced or is wrong. Needs no sign-in. */
  eventForCode(code: string): Promise<{ id: string; name: string } | null>;
  /** Signs in as a scorer with the code on the volunteer sign-in sheet. */
  joinByCode(code: string, displayName: string): Promise<StaffSession>;
  /** The event's look (theme, title, logo) for the scorer and referee screens. */
  eventBranding(eventId: string): Promise<Branding>;
  startStation(stationToken: string, deviceId: string, appVersion: string): Promise<StationInfo>;
  squadByToken(squadToken: string): Promise<SquadInfo>;
  /** Stations, squads, shooters and 5-Stand games in one go, to keep on the phone for when there's no signal. */
  eventPack(eventId: string): Promise<EventPack>;
  /** Saved 5-Stand rounds (to list, and for referees to correct). */
  lineRounds: LineRoundsApi;
  transport: Transport;
  // Referee tools (referee or admin role)
  listDisputes(eventId: string): Promise<DisputeView[]>;
  stationScores(shooterId: string, stationId: string): Promise<TargetScore[]>;
  resolveDispute(disputeId: string, resolution: 'upheld' | 'changed', reason: string): Promise<void>;
  /** Side games, run under the volunteer's session (Supabase mode). */
  sideGames(): SideGamesApi;
}

/** Raised for problems the volunteer can fix (wrong PIN, unknown code). */
export class UserFacingError extends Error {
  override name = 'UserFacingError';
}

/** The server didn't answer: no signal, or it was too busy. */
export class NoSignalError extends UserFacingError {
  override name = 'NoSignalError';
  constructor(message = 'No signal. Try again in a moment.') {
    super(message);
  }
}

// Raw shapes returned by the database RPCs.
export interface RawStation {
  event_id: string;
  /** Older servers don't send it; that means one shooter at a time. */
  turn_order?: TurnOrder;
  game?: { id: string; name: string; game_type: string | null } | null;
  /** The station is a stand of a game one person scores as whole rounds (5-Stand): that game's id. */
  line_game?: string | null;
  station: {
    id: string; number: number; name: string; target_count: number; presentations: Presentation[];
    targets?: { label?: string }[];
    turn_order?: TurnOrder | null;
  };
}
export interface RawSquad {
  id: string;
  number: number;
  is_practice: boolean;
  turn_order?: TurnOrder;
  score_round?: number;
  shooters: { id: string; first_name: string; last_name: string; is_minor: boolean; shoot_order: number }[];
}

export const toStation = (raw: RawStation): StationInfo => ({
  id: raw.station.id,
  number: raw.station.number,
  name: raw.station.name,
  targetCount: raw.station.target_count,
  presentations: raw.station.presentations ?? [],
  turnOrder: raw.turn_order ?? 'one-at-a-time',
  ...(raw.station.turn_order === 'squad-rotation' ? { squadRotation: true } : {}),
  ...(raw.station.targets?.some((t) => t?.label) ? { targetLabels: raw.station.targets.map((t) => t?.label ?? '') } : {}),
  ...(raw.game?.name ? { gameName: raw.game.name } : {}),
  ...(raw.line_game ? { lineGameId: raw.line_game } : {}),
});

export const toSquad = (raw: RawSquad): SquadInfo => ({
  id: raw.id,
  number: raw.number,
  isPractice: raw.is_practice,
  ...(raw.turn_order ? { turnOrder: raw.turn_order } : {}),
  ...(raw.score_round ? { scoreRound: raw.score_round } : {}),
  shooters: [...raw.shooters]
    .sort((a, b) => a.shoot_order - b.shoot_order)
    .map((s) => ({ id: s.id, firstName: s.first_name, lastName: s.last_name, isMinor: s.is_minor })),
});

export interface RawPack {
  event_id: string;
  score_round: number;
  stations: { token: string; data: RawStation }[];
  squads: { token: string; data: RawSquad }[];
  shooters: { id: string; first_name: string; last_name: string; is_minor: boolean; squad: number | null }[];
  line_games: { id: string; name: string; pick: 'any' | 'squads'; order: 'turns' | 'stand'; reentry: boolean; stations: string[]; shot: Record<string, number> }[];
}

export function toPack(raw: RawPack, now = Date.now()): EventPack {
  const stations = raw.stations.map((s) => ({ token: s.token, info: toStation(s.data) }));
  const byId = new Map(stations.map((s) => [s.info.id, s.info]));
  return {
    eventId: raw.event_id,
    scoreRound: raw.score_round,
    savedAt: now,
    stations,
    squads: raw.squads.map((q) => ({ token: q.token, info: toSquad(q.data) })),
    shooters: raw.shooters.map((s) => ({ id: s.id, firstName: s.first_name, lastName: s.last_name, isMinor: s.is_minor, squadNumber: s.squad })),
    lineGames: raw.line_games.map((g) => ({
      id: g.id, name: g.name, pick: g.pick, order: g.order, reentry: g.reentry, shot: g.shot,
      stands: g.stations.map((id) => toStand(byId.get(id)!)),
    })),
  };
}

/** A 5-Stand stand: its menu as turns (a single, then pairs). */
export const toStand = (s: StationInfo) => ({ id: s.id, name: s.name, targetCount: s.targetCount, turns: turnRanges(s).map(([a, b]) => b - a + 1) });

export interface RawDispute {
  id: string;
  raised_at: string;
  note: string | null;
  raised_by: string;
  squad_id: string;
  squad_number: number;
  station_id: string;
  station_number: number;
  station_name: string;
  target_count: number;
  shooter_id: string;
  first_name: string;
  last_name: string;
  is_minor: boolean;
}

export const toDispute = (d: RawDispute): DisputeView => ({
  id: d.id,
  raisedAt: d.raised_at,
  note: d.note,
  raisedBy: d.raised_by,
  squadId: d.squad_id,
  squadNumber: d.squad_number,
  stationId: d.station_id,
  stationNumber: d.station_number,
  stationName: d.station_name,
  targetCount: d.target_count,
  shooterId: d.shooter_id,
  firstName: d.first_name,
  lastName: d.last_name,
  isMinor: d.is_minor,
});
