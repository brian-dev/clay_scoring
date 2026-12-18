import {
  AdminError,
  canRunLine,
  type AdminApi,
  type AdminDivision,
  type AdminGame,
  type AdminStation,
  type EventSettings,
  type GameSettings,
  type EventSetup,
  type ImportResult,
} from './adminApi.ts';
import type { RoundLayout } from '@slayin/core';
import { DIVISION_PRESET } from './registration.ts';
import { createDemoLineApi, demoLineRounds } from '../lib/demoLine.ts';
import { clearDemoScoring, DEMO_VOLUNTEER_CODE, demoScored } from '../lib/demoApi.ts';
import { summarizeKinds } from './games.ts';
import { demoReport } from '../report/demoReport.ts';
import { localLifecycle } from '../lib/lifecycle.ts';
import { nextSquadTeamName } from './teamNames.ts';
import { demoBranding, DEMO_EVENT_NAME, DEMO_JOIN_CODE, saveDemoBranding } from '../lib/demoBranding.ts';

/**
 * Demo-mode admin backend: an in-browser copy of the event, saved in localStorage so
 * it survives reloads. Mirrors the database rules closely enough for training and UI work.
 */

interface DemoShooter {
  id: string;
  firstName: string;
  lastName: string;
  isMinor: boolean;
  divisionId: string | null;
  teamId: string | null;
  registrationRef?: string | null;
  withdrawn?: boolean;
  checkedIn?: boolean;
  email?: string | null;
  phone?: string | null;
}
interface DemoSquad {
  id: string;
  number: number;
  isPractice: boolean;
  qrToken: string;
  startStationId: string | null;
  members: { shooterId: string; shootOrder: number }[];
  changedAt?: string | null;
  teamId?: string | null;
}
interface DemoState {
  event: EventSettings;
  games?: AdminGame[];
  stations: AdminStation[];
  divisions: AdminDivision[];
  teams: { id: string; name: string }[];
  shooters: DemoShooter[];
  squads: DemoSquad[];
  seq: number;
  /** Goes up each time the scores are cleared. */
  scoreRound?: number;
  /** Set once the volunteer sign-in code has been replaced. */
  volunteerCode?: string;
  /** Shooters with scores that aren't in the demo scoring store (e.g. tests). */
  scoredShooters?: string[];
}

const KEY = 'cs.demo.admin';
const GAME_DEFAULTS: GameSettings = { countsOverall: true, oneScorer: false, linePick: 'any', lineOrder: 'turns', reentry: false };

function seed(): DemoState {
  const stations: AdminStation[] = ['Springing teal', 'Crossing pair', 'Rabbit', 'Incomer', 'Tower'].map((name, i) => ({
    id: `demo-st-${i + 1}`,
    number: i + 1,
    name,
    targetCount: 8,
    qrToken: `station-${i + 1}`,
    presentation: 'report_pair',
    gameId: 'demo-course',
    presentationSummary: '4 report pairs',
  }));
  const divisions: AdminDivision[] = DIVISION_PRESET.map((d, i) => ({ id: `dv${i + 1}`, name: d.name, sortOrder: d.sortOrder, awardsDepth: 3 }));
  const sh = (id: string, firstName: string, lastName: string, div: number | null, isMinor = false, teamId: string | null = null): DemoShooter => ({
    id, firstName, lastName, isMinor, divisionId: div ? `dv${div}` : null, teamId,
  });
  const shooters = [
    sh('d101', 'Ray', 'Delgado', 1, false, 'tm1'), sh('d102', 'Kaden', 'Whitfield', 3, true, 'tm1'), sh('d103', 'Tom', 'Barrera', 1, false, 'tm1'),
    sh('d104', 'Lisa', 'Strand', 2, false, 'tm1'), sh('d105', 'Jace', 'Castillo', 3, true, 'tm2'), sh('d106', 'Nora', 'Ortiz', 4, true, 'tm2'),
    sh('d107', 'Sara', 'Vance', 2, false, 'tm2'), sh('d108', 'Wyatt', 'Tate', 5, true, 'tm2'), sh('d109', 'Emma', 'Ruiz', 6, true),
    sh('d110', 'Gus', 'Holloway', 1), sh('d111', 'Practice', 'Shooter A', null), sh('d112', 'Practice', 'Shooter B', null),
  ];
  const squad = (n: number, ids: string[], start: number | null, practice = false): DemoSquad => ({
    id: practice ? 'demo-sq-99' : `demo-sq-${n}`,
    number: n,
    isPractice: practice,
    qrToken: practice ? 'squad-practice' : `squad-${n}`,
    startStationId: start ? `demo-st-${start}` : null,
    members: ids.map((shooterId, i) => ({ shooterId, shootOrder: i + 1 })),
  });
  return {
    event: {
      id: 'demo-event', name: DEMO_EVENT_NAME, eventDate: '2027-04-10', venue: 'Cedar Creek Sporting Grounds',
      joinCode: DEMO_JOIN_CODE, status: 'live', tieBreak: 'countback', lewisGroups: 3, teamBestN: null, adultNameFormat: 'full', turnOrder: 'one-at-a-time', branding: demoBranding(), publicSlug: 'cedar-creek-classic',
      archivedAt: null, deletedAt: null, squadSize: 4, cardsPrintedAt: null, teamMode: 'separate', publishResults: false,
    },
    games: [{ id: 'demo-course', name: 'Sporting clays', gameType: null, turnOrder: 'one-at-a-time', sortOrder: 0, ...GAME_DEFAULTS }],
    stations,
    divisions,
    teams: [{ id: 'tm1', name: 'Sponsor Team A' }, { id: 'tm2', name: 'Alumni Squad' }],
    shooters,
    squads: [
      squad(1, ['d101', 'd102', 'd103', 'd104'], 1),
      squad(2, ['d105', 'd106', 'd107', 'd108'], 3),
      squad(3, ['d109', 'd110'], 5),
      squad(99, ['d111', 'd112'], null, true),
    ],
    seq: 1000,
  };
}

export function createDemoAdminApi(): AdminApi {
  let state: DemoState;
  try {
    state = JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? seed();
    // Saved before turn order existed.
    state.event.turnOrder ??= 'one-at-a-time';
    // Saved before events could hold several games.
    state.games ??= [{ id: 'demo-course', name: 'Sporting clays', gameType: null, turnOrder: 'one-at-a-time', sortOrder: 0, ...GAME_DEFAULTS }];
    // Saved before 5-Stand rounds and per-game settings.
    state.games = state.games.map((g) => ({ ...GAME_DEFAULTS, ...g }));
    for (const st of state.stations) {
      st.gameId ??= 'demo-course';
      st.presentationSummary ??= '';
    }
    // Saved before branding existed, or under the old demo event name and code.
    if (state.event.joinCode !== DEMO_JOIN_CODE) state = seed();
    state.event.branding = demoBranding();
    state.event.publicSlug ??= 'cedar-creek-classic';
    state.event.archivedAt ??= null;
    state.event.deletedAt ??= null;
    state.event.squadSize ??= 4;
    state.event.cardsPrintedAt ??= null;
    state.event.teamMode ??= 'separate';
    state.event.publishResults ??= false;
  } catch {
    state = seed();
  }
  /** Each squad is a team: every real squad has a team, and its shooters are on it. */
  const syncTeams = () => {
    if (state.event.teamMode !== 'squads') return;
    for (const q of [...state.squads].sort((a, b) => a.number - b.number)) {
      if (q.isPractice) continue;
      if (!q.teamId || !state.teams.some((t) => t.id === q.teamId)) {
        const name = nextSquadTeamName(state.teams.map((t) => t.name), q.number);
        let t = state.teams.find((x) => x.name.toLowerCase() === name.toLowerCase());
        if (!t) state.teams.push((t = { id: `tm-${++state.seq}`, name }));
        q.teamId = t.id;
      }
      for (const m of q.members) {
        const sh = state.shooters.find((x) => x.id === m.shooterId);
        if (sh) sh.teamId = q.teamId;
      }
    }
  };
  const save = () => {
    syncTeams();
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* memory only */
    }
  };
  const id = (p: string) => `${p}-${++state.seq}`;
  const shooter = (sid: string) => {
    const sh = state.shooters.find((x) => x.id === sid);
    if (!sh) throw new AdminError('Shooter not found.');
    return sh;
  };
  const hasScores = (sid: string) => demoScored().shooters.has(sid) || (state.scoredShooters ?? []).includes(sid);
  const renumber = (q: DemoSquad) => {
    q.members = [...q.members].sort((a, b) => a.shootOrder - b.shootOrder).map((m, i) => ({ ...m, shootOrder: i + 1 }));
    q.changedAt = new Date().toISOString();
  };
  const touchSquadOf = (sid: string) => {
    for (const q of state.squads) if (q.members.some((m) => m.shooterId === sid)) q.changedAt = new Date().toISOString();
  };
  const addStations = (gameId: string, layout: RoundLayout) => {
    let next = Math.max(0, ...state.stations.map((x) => x.number)) + 1;
    for (const st of layout.stations) {
      const kinds = st.presentations.map((p) => p.kind);
      state.stations.push({
        id: id('st'), number: next++, name: st.name, targetCount: st.targets.length, qrToken: id('stn'),
        presentation: kinds[0] ?? 'single', gameId, presentationSummary: summarizeKinds(kinds),
      });
    }
  };
  let signedIn = true;

  return {
    mode: 'demo',
    lifecycle: localLifecycle(
      (id) => (id === state.event.id ? state.event : undefined),
      save,
      () => {
        throw new AdminError('The demo keeps its one event. Restore it from Trash instead.');
      },
      (m) => new AdminError(m),
    ),
    async currentUser() {
      return signedIn ? { email: 'organizer@demo' } : null;
    },
    async signIn() {
      signedIn = true;
    },
    async signUp() {
      signedIn = true;
    },
    async sendSignInLink() {
      signedIn = true;
    },
    async signInWithGoogle() {
      signedIn = true;
    },
    async signOut() {
      signedIn = false;
    },

    async listEvents() {
      const { id, name, eventDate, joinCode, status, archivedAt, deletedAt } = state.event;
      return [{ id, name, eventDate, joinCode, status, archivedAt, deletedAt, orgId: 'demo-org', orgName: 'Cedar Creek Gun Club' }];
    },
    async createEvent() {
      throw new AdminError('Demo mode has one event. Connect Supabase to create real events.');
    },

    async loadSetup(): Promise<EventSetup> {
      const divName = new Map(state.divisions.map((d) => [d.id, d.name]));
      const teamName = new Map(state.teams.map((t) => [t.id, t.name]));
      const stNum = new Map(state.stations.map((s) => [s.id, s.number]));
      const byId = new Map(state.shooters.map((s) => [s.id, s]));
      const scored = demoScored();
      for (const sid of state.scoredShooters ?? []) scored.shooters.add(sid);
      const squadOfShooter = new Map(state.squads.flatMap((q) => q.members.map((m) => [m.shooterId, q.id] as const)));
      for (const sid of state.scoredShooters ?? []) if (squadOfShooter.has(sid)) scored.squads.add(squadOfShooter.get(sid)!);
      const member = (s: DemoShooter) => ({
        shooterId: s.id, firstName: s.firstName, lastName: s.lastName, isMinor: s.isMinor,
        division: s.divisionId ? divName.get(s.divisionId) ?? null : null,
        team: s.teamId ? teamName.get(s.teamId) ?? null : null,
        divisionId: s.divisionId, teamId: s.teamId, registrationRef: s.registrationRef ?? null,
        withdrawn: !!s.withdrawn, checkedIn: !!s.checkedIn, hasScores: scored.shooters.has(s.id),
      });
      const squadded = new Set(state.squads.flatMap((q) => q.members.map((m) => m.shooterId)));
      return structuredClone({
        event: state.event,
        courseId: 'demo-course',
        games: [...(state.games ?? [])].sort((a, b) => a.sortOrder - b.sortOrder),
        stations: [...state.stations].sort((a, b) => a.number - b.number),
        divisions: [...state.divisions].sort((a, b) => a.sortOrder - b.sortOrder),
        teams: state.teams,
        squads: [...state.squads].sort((a, b) => a.number - b.number).map((q) => ({
          id: q.id, number: q.number, isPractice: q.isPractice, qrToken: q.qrToken,
          startStationNumber: q.startStationId ? stNum.get(q.startStationId) ?? null : null,
          changedAt: q.changedAt ?? null,
          hasScores: scored.squads.has(q.id),
          teamId: q.teamId ?? null,
          teamName: q.teamId ? teamName.get(q.teamId) ?? null : null,
          members: [...q.members].sort((a, b) => a.shootOrder - b.shootOrder).map((m) => ({ ...member(byId.get(m.shooterId)!), shootOrder: m.shootOrder })),
        })),
        unsquadded: state.shooters.filter((s) => !squadded.has(s.id)).map(member),
        shooterCount: state.shooters.length,
      });
    },

    async updateEvent(_eventId, patch) {
      state.event = { ...state.event, ...patch };
      if (patch.branding) {
        saveDemoBranding(patch.branding);
        state.event.branding = demoBranding();
    state.event.publicSlug ??= 'cedar-creek-classic';
      }
      save();
    },
    async uploadLogo(_eventId, file) {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new AdminError('Use a PNG, JPEG or WebP image.');
      if (file.size > 256 * 1024) throw new AdminError('In the demo, logos must be 256 KB or smaller.');
      return await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new AdminError('Could not read that file.'));
        r.readAsDataURL(file);
      });
    },
    async loadReport(eventId) {
      const { getStaffSideApi } = await import('../lib/env.ts');
      return demoReport(await this.loadSetup(eventId), await getStaffSideApi().state(eventId));
    },
    async setPins(_e, scorer, referee) {
      if (!/^\d{4,8}$/.test(scorer) || !/^\d{4,8}$/.test(referee)) throw new AdminError('PINs must be 4 to 8 digits.');
      if (scorer === referee) throw new AdminError('The scorer and referee PINs must differ.');
    },

    async volunteerCode() {
      return state.volunteerCode ?? DEMO_VOLUNTEER_CODE;
    },
    async replaceVolunteerCode() {
      state.volunteerCode = id('volunteer');
      save();
      return state.volunteerCode;
    },

    async clearScores(_eventId, confirmCode) {
      if (state.event.status === 'locked') throw new AdminError('Results are locked. Change the event status before clearing scores.');
      if (confirmCode.trim().toUpperCase() !== state.event.joinCode) throw new AdminError('Type the event code to confirm.');
      const cleared = clearDemoScoring();
      state.scoreRound = (state.scoreRound ?? 1) + 1;
      save();
      return cleared;
    },

    async saveStation(_e, courseId, s) {
      if (state.stations.some((x) => x.number === s.number && x.id !== s.id)) throw new AdminError(`Station ${s.number} already exists.`);
      if (s.id) state.stations = state.stations.map((x) => (x.id === s.id ? { ...x, ...s, id: x.id } : x));
      else state.stations.push({ ...s, id: id('st'), qrToken: id('stn'), gameId: courseId, presentationSummary: '' });
      save();
    },
    async deleteStation(stationId) {
      state.stations = state.stations.filter((s) => s.id !== stationId);
      save();
    },
    async addGame(_e, name, layout) {
      if (!name.trim()) throw new AdminError('Give the game a name.');
      const gameId = id('game');
      const games = (state.games ??= []);
      games.push({ id: gameId, name: name.trim(), gameType: layout.gameType, turnOrder: layout.turnOrder, sortOrder: Math.max(0, ...games.map((g) => g.sortOrder)) + 1, ...GAME_DEFAULTS, oneScorer: canRunLine(layout) });
      addStations(gameId, layout);
      save();
    },
    async setGame(gameId, name, layout) {
      if (!name.trim()) throw new AdminError('Give the game a name.');
      const own = new Set(state.stations.filter((x) => x.gameId === gameId).map((x) => x.id));
      if (demoLineRounds(gameId).length || demoScored().stations.size > 0 && [...own].some((x) => demoScored().stations.has(x))) {
        throw new AdminError('This game already has scores. Clear the scores first (Event tab), then change it.');
      }
      state.games = (state.games ?? []).map((g) => (g.id === gameId
        ? { ...g, name: name.trim(), gameType: layout?.gameType ?? null, turnOrder: layout?.turnOrder ?? 'one-at-a-time', oneScorer: !!layout && canRunLine(layout) }
        : g));
      if (layout) {
        state.stations = state.stations.filter((x) => x.gameId !== gameId);
        for (const q of state.squads) if (q.startStationId && own.has(q.startStationId)) q.startStationId = null;
        addStations(gameId, layout);
        // 1, 2, 3... across the event, in game order.
        const order = new Map(state.games.map((g) => [g.id, g.sortOrder]));
        state.stations = [...state.stations]
          .sort((a, b) => (order.get(a.gameId) ?? 0) - (order.get(b.gameId) ?? 0) || a.number - b.number)
          .map((x, i) => ({ ...x, number: i + 1 }));
      }
      save();
    },
    async renameGame(gameId, name) {
      if (!name.trim()) throw new AdminError('Give the game a name.');
      state.games = (state.games ?? []).map((g) => (g.id === gameId ? { ...g, name: name.trim() } : g));
      save();
    },
    async updateGame(gameId, patch) {
      state.games = (state.games ?? []).map((g) => (g.id === gameId ? { ...g, ...patch } : g));
      save();
    },
    lineRounds: createDemoLineApi(() => ({ canFix: true, scoreRound: state.scoreRound ?? 1, scorer: null })),
    async deleteGame(gameId) {
      if (demoLineRounds(gameId).length) throw new AdminError('This game already has scores. Clear the scores first (Event tab), then remove it.');
      if ((state.games ?? []).length <= 1) throw new AdminError('An event needs at least one game.');
      state.games = (state.games ?? []).filter((g) => g.id !== gameId);
      state.stations = state.stations.filter((s) => s.gameId !== gameId);
      save();
    },

    async addDivisions(_e, divisions) {
      for (const d of divisions) {
        if (!state.divisions.some((x) => x.name.toLowerCase() === d.name.toLowerCase())) {
          state.divisions.push({ id: id('dv'), name: d.name, sortOrder: d.sortOrder, awardsDepth: 3 });
        }
      }
      save();
    },
    async updateDivision(divId, patch) {
      state.divisions = state.divisions.map((d) => (d.id === divId ? { ...d, ...patch } : d));
      save();
    },
    async deleteDivision(divId) {
      state.divisions = state.divisions.filter((d) => d.id !== divId);
      state.shooters = state.shooters.map((s) => (s.divisionId === divId ? { ...s, divisionId: null } : s));
      save();
    },

    async importRegistrations(_e, rows): Promise<ImportResult> {
      const errors: { row: number; message: string }[] = [];
      const divByLower = new Map(state.divisions.map((d) => [d.name.toLowerCase(), d.id]));
      const seen = new Set<string>();
      rows.forEach((r, i) => {
        if (!r.first_name.trim()) errors.push({ row: i + 1, message: 'First name is missing.' });
        if (r.division && !divByLower.has(r.division.toLowerCase())) errors.push({ row: i + 1, message: `Unknown division "${r.division}".` });
        if (r.squad && !/^\d{1,4}$/.test(r.squad)) errors.push({ row: i + 1, message: `Squad "${r.squad}" must be a number.` });
        if (r.squad && r.shoot_order) {
          const k = `${r.squad}:${r.shoot_order}`;
          if (seen.has(k)) errors.push({ row: i + 1, message: `Squad ${r.squad} already has a shooter in position ${r.shoot_order}.` });
          seen.add(k);
        }
      });
      if (state.event.teamMode === 'squads') {
        const teamOfSquad = new Map<string, string>();
        rows.forEach((r, i) => {
          const team = r.team.trim();
          if (!r.squad || !team) return;
          const first = teamOfSquad.get(r.squad);
          if (!first) teamOfSquad.set(r.squad, team);
          else if (first.toLowerCase() !== team.toLowerCase()) {
            errors.push({ row: i + 1, message: `Squad ${r.squad} is listed with two teams ("${first}" and "${team}"); each squad is one team.` });
          }
        });
      }
      if (errors.length) return { ok: false, errors };

      const teamsBefore = state.teams.length;
      const squadsBefore = state.squads.length;
      const norm = (v: string) => v.trim().replace(/\s+/g, ' ').toLowerCase();
      let added = 0;
      let skipped = 0;
      for (const r of rows) {
        const ref = r.registration_ref?.trim() || null;
        const exists = state.shooters.some((x) =>
          ref ? x.registrationRef === ref : norm(x.firstName) === norm(r.first_name) && norm(x.lastName) === norm(r.last_name),
        );
        if (exists) {
          skipped++;
          continue;
        }
        added++;
        let teamId: string | null = null;
        let teamSquad: DemoSquad | null = null;
        if (state.event.teamMode === 'squads' && r.team.trim()) {
          // The team decides the squad: its squad, the squad number given (if free), or the next number.
          const name = r.team.trim();
          let t = state.teams.find((x) => x.name.toLowerCase() === name.toLowerCase());
          teamSquad = (t && state.squads.find((q) => q.teamId === t!.id)) || null;
          if (!teamSquad) {
            if (!t) state.teams.push((t = { id: id('tm'), name }));
            const wanted = r.squad ? Number(r.squad) : null;
            const existing = wanted !== null ? state.squads.find((q) => q.number === wanted) : undefined;
            if (existing && existing.members.length === 0) {
              existing.teamId = t.id;
              teamSquad = existing;
            } else {
              const n = wanted !== null && !existing ? wanted : Math.max(0, ...state.squads.filter((q) => !q.isPractice).map((q) => q.number)) + 1;
              state.squads.push((teamSquad = { id: id('sq'), number: n, isPractice: false, qrToken: `squad-${id('qr')}`, startStationId: null, members: [], teamId: t.id }));
            }
          }
        } else if (state.event.teamMode === 'separate' && r.team.trim()) {
          let t = state.teams.find((x) => x.name === r.team.trim());
          if (!t) state.teams.push((t = { id: id('tm'), name: r.team.trim() }));
          teamId = t.id;
        }
        const shooter: DemoShooter = {
          id: id('sh'), firstName: r.first_name.trim(), lastName: r.last_name.trim(), isMinor: r.is_minor,
          divisionId: r.division ? divByLower.get(r.division.toLowerCase()) ?? null : null, teamId,
          registrationRef: ref, email: r.email?.trim() || null, phone: r.phone?.trim() || null,
        };
        state.shooters.push(shooter);
        if (teamSquad || r.squad) {
          const n = Number(r.squad);
          let q = teamSquad ?? state.squads.find((x) => x.number === n);
          if (!q) state.squads.push((q = { id: id('sq'), number: n, isPractice: false, qrToken: `squad-${n}`, startStationId: null, members: [] }));
          const wanted = r.shoot_order ? Number(r.shoot_order) : null;
          const order = wanted && !q.members.some((m) => m.shootOrder === wanted) ? wanted : Math.max(0, ...q.members.map((m) => m.shootOrder)) + 1;
          q.members.push({ shooterId: shooter.id, shootOrder: order });
          q.changedAt = new Date().toISOString();
        }
      }
      save();
      const oversized = state.squads
        .filter((q) => !q.isPractice)
        .map((q) => ({ q, count: q.members.filter((m) => !state.shooters.find((x) => x.id === m.shooterId)?.withdrawn).length }))
        .filter((x) => x.count > state.event.squadSize)
        .sort((a, b) => a.q.number - b.q.number)
        .map(({ q, count }) => ({ number: q.number, team: state.teams.find((t) => t.id === q.teamId)?.name ?? null, count }));
      return { ok: true, shooters: added, skipped, teamsCreated: state.teams.length - teamsBefore, squadsCreated: state.squads.length - squadsBefore, oversized };
    },

    async setSquadStart(squadId, stationId) {
      state.squads = state.squads.map((q) => (q.id === squadId ? { ...q, startStationId: stationId } : q));
      save();
    },
    async ensurePracticeSquad() {
      if (state.squads.some((q) => q.isPractice)) return;
      state.shooters.push(
        { id: 'd111', firstName: 'Practice', lastName: 'Shooter A', isMinor: false, divisionId: null, teamId: null },
        { id: 'd112', firstName: 'Practice', lastName: 'Shooter B', isMinor: false, divisionId: null, teamId: null },
      );
      state.squads.push({ id: 'demo-sq-99', number: 99, isPractice: true, qrToken: 'squad-practice', startStationId: null,
        members: [{ shooterId: 'd111', shootOrder: 1 }, { shooterId: 'd112', shootOrder: 2 }] });
      save();
    },
    async removePracticeSquad() {
      const practice = state.squads.find((q) => q.isPractice);
      if (!practice) return;
      const ids = new Set(practice.members.map((m) => m.shooterId));
      state.squads = state.squads.filter((q) => !q.isPractice);
      state.shooters = state.shooters.filter((s) => !ids.has(s.id));
      save();
    },
    async saveShooter(_eventId, shooterId, input) {
      if (!input.firstName.trim()) throw new AdminError('First name is missing.');
      if (input.divisionId && !state.divisions.some((d) => d.id === input.divisionId)) throw new AdminError("That division isn't part of this event.");
      let teamId: string | null = null;
      if (input.team.trim()) {
        let t = state.teams.find((x) => x.name === input.team.trim());
        if (!t) state.teams.push((t = { id: id('tm'), name: input.team.trim() }));
        teamId = t.id;
      }
      const fields = {
        firstName: input.firstName.trim(), lastName: input.lastName.trim(), isMinor: input.isMinor, divisionId: input.divisionId, teamId,
        registrationRef: input.registrationRef.trim() || null, email: input.email.trim() || null, phone: input.phone.trim() || null,
      };
      if (!shooterId) {
        const sh: DemoShooter = { id: id('sh'), ...fields };
        state.shooters.push(sh);
        save();
        return sh.id;
      }
      const sh = shooter(shooterId);
      const printed = [sh.firstName, sh.lastName, sh.isMinor, sh.divisionId, sh.teamId].join('|');
      Object.assign(sh, fields);
      if (printed !== [sh.firstName, sh.lastName, sh.isMinor, sh.divisionId, sh.teamId].join('|')) touchSquadOf(shooterId);
      save();
      return shooterId;
    },
    async shooterContact(shooterId) {
      const sh = shooter(shooterId);
      return { email: sh.email ?? null, phone: sh.phone ?? null };
    },
    async placeShooter(shooterId, squadId, position) {
      const sh = shooter(shooterId);
      const from = state.squads.find((q) => q.members.some((m) => m.shooterId === shooterId)) ?? null;
      const to = squadId ? state.squads.find((q) => q.id === squadId) : null;
      if (squadId && !to) throw new AdminError("That squad isn't part of this event.");
      if (to?.isPractice) throw new AdminError('The practice squad is only for phone checks.');
      if (from && from.id !== squadId && hasScores(shooterId)) {
        throw new AdminError(`${sh.firstName} ${sh.lastName} already has scores in squad ${from.number}, so they can't move to another squad.`);
      }
      if (from) {
        from.members = from.members.filter((m) => m.shooterId !== shooterId);
        renumber(from);
        if (!to && state.event.teamMode === 'squads') sh.teamId = null;
      }
      if (to) {
        const ids = [...to.members].sort((a, b) => a.shootOrder - b.shootOrder).map((m) => m.shooterId);
        const at = Math.min(Math.max(position ?? ids.length + 1, 1), ids.length + 1);
        ids.splice(at - 1, 0, shooterId);
        to.members = ids.map((sid, i) => ({ shooterId: sid, shootOrder: i + 1 }));
        to.changedAt = new Date().toISOString();
      }
      save();
    },
    async setSquadOrder(squadId, shooterIds) {
      const q = state.squads.find((x) => x.id === squadId);
      if (!q) throw new AdminError('Squad not found.');
      if ([...q.members.map((m) => m.shooterId)].sort().join() !== [...shooterIds].sort().join()) {
        throw new AdminError('The squad changed while you were editing. Reload and try again.');
      }
      q.members = shooterIds.map((sid, i) => ({ shooterId: sid, shootOrder: i + 1 }));
      q.changedAt = new Date().toISOString();
      save();
    },
    async setWithdrawn(shooterId, withdrawn) {
      shooter(shooterId).withdrawn = withdrawn;
      touchSquadOf(shooterId);
      save();
    },
    async deleteShooter(shooterId) {
      const sh = shooter(shooterId);
      if (hasScores(shooterId)) throw new AdminError(`${sh.firstName} ${sh.lastName} already has scores. Withdraw them instead.`);
      for (const q of state.squads) {
        if (q.members.some((m) => m.shooterId === shooterId)) {
          q.members = q.members.filter((m) => m.shooterId !== shooterId);
          renumber(q);
        }
      }
      state.shooters = state.shooters.filter((x) => x.id !== shooterId);
      save();
    },
    async setCheckedIn(shooterId, checkedIn) {
      shooter(shooterId).checkedIn = checkedIn;
      save();
    },
    async addSquad(_eventId, number) {
      let n = number;
      if (n === null) {
        n = Math.max(0, ...state.squads.filter((q) => !q.isPractice).map((q) => q.number)) + 1;
        while (state.squads.some((q) => q.number === n)) n++;
      } else if (n < 1 || n > 9999) {
        throw new AdminError('Squad numbers go from 1 to 9999.');
      } else if (state.squads.some((q) => q.number === n)) {
        throw new AdminError(`There's already a squad ${n}.`);
      }
      state.squads.push({ id: id('sq'), number: n, isPractice: false, qrToken: `squad-${id('qr')}`, startStationId: null, members: [], changedAt: new Date().toISOString() });
      save();
      return n;
    },
    async renumberSquad(squadId, number) {
      const q = state.squads.find((x) => x.id === squadId);
      if (!q) throw new AdminError('Squad not found.');
      if (q.isPractice) throw new AdminError('The practice squad keeps its number.');
      if (!Number.isInteger(number) || number < 1 || number > 9999) throw new AdminError('Squad numbers go from 1 to 9999.');
      if (state.squads.some((x) => x.number === number && x.id !== squadId)) throw new AdminError(`There's already a squad ${number}.`);
      q.number = number;
      q.changedAt = new Date().toISOString();
      save();
    },
    async deleteSquad(squadId) {
      const q = state.squads.find((x) => x.id === squadId);
      if (!q) throw new AdminError('Squad not found.');
      if (q.isPractice) throw new AdminError('Use "Remove the practice squad" for the practice squad.');
      if (q.members.some((m) => hasScores(m.shooterId)) || demoScored().squads.has(q.id)) throw new AdminError(`Squad ${q.number} already has scores, so it can't be deleted.`);
      state.squads = state.squads.filter((x) => x.id !== squadId);
      if (state.event.teamMode === 'squads') {
        for (const m of q.members) shooter(m.shooterId).teamId = null;
        if (q.teamId && !state.shooters.some((x) => x.teamId === q.teamId)) state.teams = state.teams.filter((t) => t.id !== q.teamId);
      }
      save();
      return q.members.length;
    },
    async applySquadPlan(_eventId, plan) {
      const before = state.squads.length;
      for (const p of plan) {
        const sh = shooter(p.shooterId);
        if (state.squads.some((q) => q.members.some((m) => m.shooterId === p.shooterId))) {
          throw new AdminError(`${sh.firstName} ${sh.lastName} is already in a squad. Reload and try again.`);
        }
        let q = state.squads.find((x) => x.number === p.squadNumber);
        if (!q) state.squads.push((q = { id: id('sq'), number: p.squadNumber, isPractice: false, qrToken: `squad-${id('qr')}`, startStationId: null, members: [] }));
        if (q.isPractice) throw new AdminError(`Squad ${q.number} is the practice squad.`);
        q.members.push({ shooterId: p.shooterId, shootOrder: Math.max(0, ...q.members.map((m) => m.shootOrder)) + 1 });
        q.changedAt = new Date().toISOString();
      }
      save();
      return { placed: plan.length, squadsCreated: state.squads.length - before };
    },
    async markCardsPrinted() {
      state.event.cardsPrintedAt = new Date().toISOString();
      save();
    },
    async setTeamMode(_eventId, mode) {
      if (state.event.teamMode === mode) return;
      if (state.shooters.some((x) => hasScores(x.id))) throw new AdminError("Scoring has started, so how teams work can't change any more.");
      state.event.teamMode = mode;
      if (mode === 'squads') {
        const taken = new Set<string>();
        for (const q of [...state.squads].sort((a, b) => a.number - b.number)) {
          if (q.isPractice) continue;
          // The team most of its shooters were on, if no earlier squad took it.
          const counts = new Map<string, number>();
          for (const m of q.members) {
            const t = shooter(m.shooterId).teamId;
            if (t && !taken.has(t)) counts.set(t, (counts.get(t) ?? 0) + 1);
          }
          const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || (state.teams.find((t) => t.id === a[0])?.name ?? '').localeCompare(state.teams.find((t) => t.id === b[0])?.name ?? ''))[0];
          q.teamId = best ? best[0] : null;
          if (q.teamId) taken.add(q.teamId);
        }
      } else {
        for (const q of state.squads) q.teamId = null;
      }
      save();
    },
    async renameSquadTeam(squadId, name) {
      const q = state.squads.find((x) => x.id === squadId);
      if (!q) throw new AdminError('Squad not found.');
      const clean = name.trim().replace(/\s+/g, ' ');
      if (!clean) throw new AdminError('Give the team a name.');
      if (clean.length > 40) throw new AdminError('Team names can be up to 40 characters.');
      if (state.teams.some((t) => t.name.toLowerCase() === clean.toLowerCase() && t.id !== q.teamId)) throw new AdminError(`Another team is already called ${clean}.`);
      const t = state.teams.find((x) => x.id === q.teamId);
      if (t) t.name = clean;
      else {
        const nt = { id: id('tm'), name: clean };
        state.teams.push(nt);
        q.teamId = nt.id;
      }
      q.changedAt = new Date().toISOString();
      save();
    },
  };
}

/** Clears demo admin data back to the seed (used by tests and the "reset demo" button). */
export const resetDemoAdmin = () => {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
};
