import type { StaffSession } from './api.ts';
import type { ScoringState, StationInfo } from '../scorer/stationScoring.ts';

/**
 * Small per-phone state kept in localStorage. Every access is wrapped because
 * storage can throw (private mode, full disk) and the app must keep working.
 */

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: state lives in memory for this visit */
  }
}

export function deviceId(): string {
  let id = read<string>('cs.deviceId');
  if (!id) {
    id = crypto.randomUUID();
    write('cs.deviceId', id);
  }
  return id;
}

export const loadSession = () => read<StaffSession>('cs.session');
export const saveSession = (s: StaffSession | null) => write('cs.session', s);

export const loadStation = () => read<StationInfo>('cs.station');
export const saveStation = (s: StationInfo | null) => write('cs.station', s);

/** The 5-Stand game this phone is running, if any. */
export const loadLineGame = () => read<string>('cs.lineGame');
export const saveLineGame = (id: string | null) => write('cs.lineGame', id);

const scoringKey = (stationId: string, squadId: string) => `cs.scoring.${stationId}.${squadId}`;
export const loadScoring = (stationId: string, squadId: string) => read<ScoringState>(scoringKey(stationId, squadId));
export const saveScoring = (s: ScoringState) => write(scoringKey(s.stationId, s.squadId), s);
export const clearScoring = (stationId: string, squadId: string) => write(scoringKey(stationId, squadId), null);

/**
 * After the organizer clears the scores, forget this phone's half-scored squads and
 * "already confirmed" lists from the earlier round, so the same squads can be scored again.
 */
export function adoptScoreRound(eventId: string, round: number | undefined) {
  if (!round) return;
  const key = `cs.round.${eventId}`;
  const known = read<number>(key);
  if (known !== null && known !== round) {
    try {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('cs.scoring.') || k.startsWith('cs.done.')) localStorage.removeItem(k);
      }
    } catch {
      /* storage unavailable */
    }
  }
  write(key, round);
}

/** Squads already confirmed at this station on this phone (to warn about re-scoring). */
export const loadDoneSquads = (stationId: string) => read<string[]>(`cs.done.${stationId}`) ?? [];
export const markSquadDone = (stationId: string, squadId: string) =>
  write(`cs.done.${stationId}`, [...new Set([...loadDoneSquads(stationId), squadId])]);
