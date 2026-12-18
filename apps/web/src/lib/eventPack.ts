import type { LinePick, LineOrder, LineStand } from '@slayin/core';
import type { RosterShooter, StationInfo } from '../scorer/stationScoring.ts';
import { NoSignalError, type SquadInfo } from './api.ts';

/**
 * Everything a scorer's phone needs to keep going with no signal: the event's stations, squads,
 * shooters and 5-Stand games. Loaded when the volunteer signs in, refreshed while there's signal,
 * and kept on the phone. Scanning a sign or a squad card asks the server first (so late changes
 * show) and falls back to this copy when there's no answer.
 */
export interface LineGame {
  id: string;
  name: string;
  pick: LinePick;
  order: LineOrder;
  /** Someone may shoot it again; their best round counts. */
  reentry: boolean;
  stands: LineStand[];
  /** Rounds shot so far, by shooter id. */
  shot: Record<string, number>;
}

export interface PackShooter extends RosterShooter {
  squadNumber: number | null;
}

export interface EventPack {
  eventId: string;
  scoreRound: number;
  savedAt: number;
  stations: { token: string; info: StationInfo }[];
  squads: { token: string; info: SquadInfo }[];
  shooters: PackShooter[];
  lineGames: LineGame[];
}

const KEY = 'cs.pack';

export function loadPack(eventId: string | null | undefined): EventPack | null {
  if (!eventId) return null;
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as EventPack | null;
    return p?.eventId === eventId ? p : null;
  } catch {
    return null;
  }
}

export function savePack(p: EventPack | null) {
  try {
    if (p) localStorage.setItem(KEY, JSON.stringify(p));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage full or blocked: scanning still works with signal */
  }
}

export const stationFrom = (p: EventPack | null, token: string): StationInfo | null => p?.stations.find((s) => s.token === token)?.info ?? null;
export const squadFrom = (p: EventPack | null, token: string): SquadInfo | null => p?.squads.find((s) => s.token === token)?.info ?? null;

/** How long to wait on a weak signal before using the copy on the phone. */
export const WAIT_MS = 3_000;

/**
 * Asks the server; when there's no signal, or no answer in time, uses what's on the phone.
 * A refusal from the server ("Unknown squad card") is passed on as it is.
 */
export async function liveOrSaved<T>(live: () => Promise<T>, saved: T | null, opts: { waitMs?: number; online?: boolean } = {}): Promise<{ value: T; fromPhone: boolean }> {
  const online = opts.online ?? (typeof navigator === 'undefined' || navigator.onLine !== false);
  if (!online && saved !== null) return { value: saved, fromPhone: true };
  const asked = live().then((value) => ({ value, fromPhone: false }));
  if (saved === null) return asked;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ value: T; fromPhone: boolean }>((resolve) => {
    timer = setTimeout(() => resolve({ value: saved, fromPhone: true }), opts.waitMs ?? WAIT_MS);
  });
  try {
    return await Promise.race([asked, late]);
  } catch (e) {
    if (e instanceof NoSignalError) return { value: saved, fromPhone: true };
    throw e;
  } finally {
    clearTimeout(timer);
    asked.catch(() => {}); // an answer (or failure) that comes too late is ignored
  }
}
