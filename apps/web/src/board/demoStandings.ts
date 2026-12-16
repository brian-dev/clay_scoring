import {
  buildStandings,
  type Division,
  type EventConfig,
  type ScoreRecord,
  type Shooter,
  type Squad,
  type Station,
  type StationConfirmation,
  type StandingsOutput,
} from '@slayin/core';
import { demoBranding, DEMO_EVENT_NAME } from '../lib/demoBranding.ts';

/**
 * A simulated shoot for demo mode: 32 made-up shooters in 8 squads on a 100-target,
 * 10-station course.
 *
 * It runs on the real clock: about every 3 seconds two squads finish a station, quick
 * enough to stay lively but slow enough to follow each change. A full shoot takes
 * about 2 minutes, holds the final results for 30 seconds, then starts again.
 * Every screen shows the same moment of the shoot.
 *
 * Squads mix divisions and teams, so every confirmation moves several divisions and
 * teams at once, and shooters have station-to-station form so leads change hands.
 */

/** Seconds between board changes. */
export const DEMO_SECONDS_PER_STEP = 3;
/** Squads that finish a station at each change. */
export const DEMO_CONFIRMATIONS_PER_STEP = 2;
export const DEMO_FINAL_HOLD_SECONDS = 30;

const DIVISIONS: Division[] = [
  ['Adult Male', 1], ['Adult Female', 2], ['Intermediate Male', 3], ['Intermediate Female', 4], ['Junior Male', 5], ['Junior Female', 6],
].map(([name, sortOrder]) => ({ id: `dv${sortOrder}`, name: name as string, sortOrder: sortOrder as number, awardsDepth: 3 }));

// [first, last, division, minor] — grouped by division here; squads interleave them below.
const NAMES: [string, string, number, boolean][] = [
  ['Ray', 'Delgado', 1, false], ['Tom', 'Barrera', 1, false], ['Marcus', 'Okafor', 1, false], ['Gus', 'Holloway', 1, false],
  ['Dale', 'Hale', 1, false], ['Neil', 'Ortega', 1, false],
  ['Lisa', 'Strand', 2, false], ['Sara', 'Vance', 2, false], ['June', 'Pruett', 2, false], ['Amy', 'Calder', 2, false],
  ['Sam', 'Ivers', 2, false],
  ['Kaden', 'Whitfield', 3, true], ['Jace', 'Castillo', 3, true], ['Avery', 'Pruitt', 3, true], ['Ben', 'Nguyen', 3, true],
  ['Cole', 'Reyes', 3, true], ['Eli', 'Larkin', 3, true],
  ['Nora', 'Ortiz', 4, true], ['Paige', 'Moreno', 4, true], ['Lily', 'Sutton', 4, true], ['Rosa', 'Navarro', 4, true],
  ['Wyatt', 'Tate', 5, true], ['Hank', 'Cole', 5, true], ['Owen', 'Price', 5, true], ['Luke', 'Bishop', 5, true],
  ['Bo', 'Kessler', 5, true],
  ['Emma', 'Ruiz', 6, true], ['Mia', 'Price', 6, true], ['Ella', 'Dunn', 6, true], ['Ava', 'Kirby', 6, true],
  ['Clint', 'Rowe', 1, false], ['Pat', 'Greer', 2, false],
];

const SQUAD_COUNT = 8;

const event: EventConfig = {
  id: 'demo-event',
  name: DEMO_EVENT_NAME,
  tieBreak: 'countback',
  lewisGroups: 3,
  teamBestN: null,
  adultNameFormat: 'full',
};

const stationNames = ['Springing teal', 'Crossing pair', 'Rabbit', 'Incomer', 'Tower', 'Quartering', 'Chandelle', 'Battue', 'Rising pair', 'Long crosser'];
const stations: Station[] = stationNames.map((name, i) => ({ id: `st${i + 1}`, number: i + 1, name, targetCount: 10 }));

const teams = ['Sponsor Team A', 'Alumni Squad', 'Sponsor Team B', 'Brush Country', 'Ranch Hands', 'Booster Parents'].map((name, i) => ({
  id: `tm${i + 1}`,
  name,
}));

// Spread shooters across squads (i % 8) and teams (i % 6), so each squad and each team mixes divisions.
const shooters: Shooter[] = NAMES.map(([first, last, div, minor], i) => ({
  id: `sh${i + 1}`,
  firstName: first,
  lastName: last,
  isMinor: minor,
  divisionId: `dv${div}`,
  teamId: i < 24 ? teams[i % teams.length]!.id : null,
  squadId: `sq${(i % SQUAD_COUNT) + 1}`,
}));

const squads: Squad[] = Array.from({ length: SQUAD_COUNT }, (_, q) => ({
  id: `sq${q + 1}`,
  number: q + 1,
  shooterIds: shooters.filter((s) => s.squadId === `sq${q + 1}`).map((s) => s.id),
}));

export const DEMO_TOTAL_CONFIRMATIONS = SQUAD_COUNT * stations.length;

/** Deterministic pseudo-random number in [0, 1). */
function rand(seed: number): number {
  const x = Math.sin(seed * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

/**
 * The order squads confirm stations: in each round every squad finishes one station,
 * in a shuffled order so the boards don't tick through squads 1, 2, 3...
 * Squads start on different stations (shotgun start).
 */
const ORDER: { squad: number; station: number }[] = (() => {
  const out: { squad: number; station: number }[] = [];
  for (let round = 0; round < stations.length; round++) {
    const order = Array.from({ length: SQUAD_COUNT }, (_, q) => q).sort((a, b) => rand(round * 31 + a) - rand(round * 31 + b));
    for (const q of order) out.push({ squad: q, station: (q + round) % stations.length });
  }
  return out;
})();

/** How many station confirmations the simulated shoot has reached at this moment. */
export const DEMO_STEPS = Math.ceil(DEMO_TOTAL_CONFIRMATIONS / DEMO_CONFIRMATIONS_PER_STEP);
/** Length of one full shoot, final hold included, in seconds. */
export const DEMO_CYCLE_SECONDS = DEMO_STEPS * DEMO_SECONDS_PER_STEP + DEMO_FINAL_HOLD_SECONDS;

export function demoProgress(nowMs: number, speed = 1): number {
  const t = ((nowMs / 1000) * Math.max(speed, 0.01)) % DEMO_CYCLE_SECONDS;
  const step = Math.floor(t / DEMO_SECONDS_PER_STEP);
  return Math.min(DEMO_TOTAL_CONFIRMATIONS, step * DEMO_CONFIRMATIONS_PER_STEP);
}

/** Standings after the first `done` confirmations. */
export function demoStandingsAfter(done: number, now = new Date()): StandingsOutput {
  const scores: ScoreRecord[] = [];
  const confirmations: StationConfirmation[] = [];
  for (const { squad, station } of ORDER.slice(0, done)) {
    const sq = squads[squad]!;
    const st = stations[station]!;
    confirmations.push({ squadId: sq.id, stationId: st.id, status: 'confirmed' });
    for (const sid of sq.shooterIds) {
      const n = Number(sid.slice(2));
      // Base skill plus station-to-station form, so leads change hands during the shoot.
      const skill = 0.62 + 0.2 * rand(n) + 0.36 * (rand(n * 77 + st.number * 13) - 0.5);
      for (let t = 1; t <= st.targetCount; t++) {
        scores.push({
          id: `${sid}-${st.id}-${t}`,
          shooterId: sid,
          stationId: st.id,
          targetNo: t,
          result: rand(n * 1000 + st.number * 37 + t) < skill ? 'hit' : 'miss',
          kind: 'official',
          serverTs: now.toISOString(),
          supersedesId: null,
        });
      }
    }
  }
  // A dispute stays open for a while mid-shoot, to show "under review".
  const disputes = done >= 20 && done < 26 ? [{ id: 'dp1', shooterId: 'sh7', stationId: 'st2', open: true }] : [];
  return buildStandings({ event: { ...event, branding: demoBranding() }, stations, divisions: DIVISIONS, teams, shooters, squads, scores, confirmations, disputes, now });
}

/** Standings at a moment on the real clock. `speed` > 1 runs the shoot faster (previews only). */
export function demoStandings(nowMs = Date.now(), speed = 1): StandingsOutput {
  return demoStandingsAfter(demoProgress(nowMs, speed), new Date(nowMs));
}

/** Demo squad tokens map to squad ids (squad-1 .. squad-8). */
export const demoSquadIdForToken = (token: string): string | null => {
  const m = token.match(/^squad-(\d+)$/);
  return m && Number(m[1]) >= 1 && Number(m[1]) <= SQUAD_COUNT ? `sq${m[1]}` : null;
};
