import { createSupabaseLineApi } from '../lib/lineApi.ts';
import { normalizeBranding, type GameType, type RoundLayout, type StandingsFile } from '@slayin/core';
import type { ReportRaw } from '../report/report.ts';
import { summarizeKinds } from './games.ts';
import { getStaffClient } from '../lib/staffClient.ts';
import { rememberSignInReturn } from '../lib/signInReturn.ts';
import { supabaseLifecycle } from '../lib/lifecycle.ts';
import type { TeamMode } from './teamNames.ts';
import {
  AdminError,
  presentationRows,
  type AdminApi,
  type AdminSquad,
  type EventSettings,
  type EventSetup,
  type ImportResult,
  type PresentationKind,
} from './adminApi.ts';

type Row = Record<string, any>; // eslint-ish: rows come straight from PostgREST

const rawLayout = (layout: RoundLayout) => ({
  turn_order: layout.turnOrder,
  stations: layout.stations.map((st) => ({ name: st.name, presentations: st.presentations, targets: st.targets })),
});

export function createSupabaseAdminApi(url: string, anonKey: string): AdminApi {
  // Separate session from the volunteer app, so a phone can be both.
  const db = getStaffClient(url, anonKey);

  const must = <T>(res: { data: T | null; error: { message: string } | null }): T => {
    if (res.error) throw new AdminError(res.error.message);
    return res.data as T;
  };

  return {
    mode: 'supabase',
    lifecycle: supabaseLifecycle((fn, args) => db.rpc(fn, args), (m) => new AdminError(m)),

    async currentUser() {
      const { data } = await db.auth.getUser();
      return data.user && !data.user.is_anonymous ? { email: data.user.email ?? '' } : null;
    },
    async signIn(email, password) {
      const { error } = await db.auth.signInWithPassword({ email, password });
      if (error) throw new AdminError(error.message);
    },
    async sendSignInLink(email) {
      rememberSignInReturn();
      const { error } = await db.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href, shouldCreateUser: true } });
      if (error) throw new AdminError(error.message);
    },
    async signInWithGoogle() {
      rememberSignInReturn();
      const { error } = await db.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.href } });
      if (error) throw new AdminError(error.message);
    },
    async signUp(email, password) {
      const { data, error } = await db.auth.signUp({ email, password });
      if (error) throw new AdminError(error.message);
      if (!data.session) throw new AdminError('Check your email to confirm your account, then sign in.');
    },
    async signOut() {
      await db.auth.signOut();
    },

    async listEvents() {
      const { data: user } = await db.auth.getUser();
      if (!user.user) return [];
      // Every event of the organizations I run, plus any I'm admin staff on.
      const events = (must(await db.rpc('my_events')) as Row[] | null) ?? [];
      return events.map((e) => ({
        id: e.id, name: e.name, eventDate: e.event_date, joinCode: e.join_code, status: e.status,
        archivedAt: e.archived_at ?? null, deletedAt: e.deleted_at ?? null, orgId: e.org_id ?? null, orgName: e.org_name ?? null,
      }));
    },

    async createEvent({ name, joinCode, scorerPin, refereePin, displayName, orgId }) {
      return must(
        await db.rpc('create_event', { p_name: name, p_join_code: joinCode, p_scorer_pin: scorerPin, p_referee_pin: refereePin, p_display_name: displayName, p_org: orgId ?? null }),
      ) as string;
    },

    async loadSetup(eventId): Promise<EventSetup> {
      const [ev, courses, stations, presentations, divisions, teams, shooters, squads, flags] = await Promise.all([
        db.from('events').select('id, name, event_date, venue, join_code, tie_break, lewis_groups, team_best_n, adult_name_format, turn_order, status, branding, public_slug, archived_at, deleted_at, squad_size, cards_printed_at, team_mode, publish_results').eq('id', eventId).single(),
        db.from('courses').select('id, name, game_type, turn_order, sort_order, counts_overall, one_scorer, line_pick, line_order, reentry').eq('event_id', eventId).order('sort_order').order('id'),
        db.from('stations').select('id, number, name, target_count, qr_token, course_id').eq('event_id', eventId).order('number'),
        db.from('presentations').select('station_id, kind').order('ord'),
        db.from('divisions').select('id, name, sort_order, awards_depth').eq('event_id', eventId).order('sort_order'),
        db.from('teams').select('id, name').eq('event_id', eventId).order('name'),
        db.from('shooters').select('id, first_name, last_name, is_minor, division_id, team_id, registration_ref, withdrawn_at, checked_in_at').eq('event_id', eventId).order('last_name').limit(5000),
        db.from('squads').select('id, number, is_practice, qr_token, start_station_id, changed_at, team_id, squad_members(shooter_id, shoot_order)').eq('event_id', eventId).order('number'),
        db.rpc('roster_score_flags', { p_event: eventId }),
      ]);
      const e = must(ev) as Row;
      const st = must(stations) as Row[];
      const pres = must(presentations) as Row[];
      const divs = must(divisions) as Row[];
      const tms = must(teams) as Row[];
      const shs = must(shooters) as Row[];
      const sqs = must(squads) as Row[];
      const crs = must(courses) as Row[];
      const flagRow = must(flags) as { shooters: string[]; squads: string[] };
      const scoredShooters = new Set(flagRow.shooters);
      const scoredSquads = new Set(flagRow.squads);
      const courseId = (crs.find((c) => !c.game_type)?.id ?? crs[0]?.id ?? '') as string;

      const divName = new Map(divs.map((d) => [d.id, d.name as string]));
      const teamName = new Map(tms.map((t) => [t.id, t.name as string]));
      const stationNumber = new Map(st.map((s) => [s.id, s.number as number]));
      const shooterById = new Map(shs.map((s) => [s.id, s]));
      const member = (s: Row) => ({
        shooterId: s.id as string,
        firstName: s.first_name as string,
        lastName: s.last_name as string,
        isMinor: s.is_minor as boolean,
        division: s.division_id ? divName.get(s.division_id) ?? null : null,
        team: s.team_id ? teamName.get(s.team_id) ?? null : null,
        divisionId: (s.division_id as string | null) ?? null,
        teamId: (s.team_id as string | null) ?? null,
        registrationRef: (s.registration_ref as string | null) ?? null,
        withdrawn: s.withdrawn_at != null,
        checkedIn: s.checked_in_at != null,
        hasScores: scoredShooters.has(s.id as string),
      });
      const squadded = new Set<string>();
      const squadList: AdminSquad[] = sqs.map((q) => ({
        id: q.id,
        number: q.number,
        isPractice: q.is_practice,
        qrToken: q.qr_token,
        startStationNumber: q.start_station_id ? stationNumber.get(q.start_station_id) ?? null : null,
        changedAt: (q.changed_at as string | null) ?? null,
        hasScores: scoredSquads.has(q.id as string),
        teamId: (q.team_id as string | null) ?? null,
        teamName: q.team_id ? teamName.get(q.team_id) ?? null : null,
        members: (q.squad_members as Row[])
          .sort((a, b) => a.shoot_order - b.shoot_order)
          .map((m) => {
            squadded.add(m.shooter_id);
            const s = shooterById.get(m.shooter_id);
            return s ? { ...member(s), shootOrder: m.shoot_order as number } : null;
          })
          .filter((m): m is NonNullable<typeof m> => m !== null),
      }));
      const firstKind = new Map<string, PresentationKind>();
      const kindsOf = new Map<string, PresentationKind[]>();
      for (const p of pres) {
        if (!firstKind.has(p.station_id)) firstKind.set(p.station_id, p.kind);
        kindsOf.set(p.station_id, [...(kindsOf.get(p.station_id) ?? []), p.kind]);
      }

      const event: EventSettings = {
        id: e.id,
        name: e.name,
        eventDate: e.event_date,
        venue: e.venue,
        joinCode: e.join_code,
        status: e.status,
        tieBreak: e.tie_break,
        lewisGroups: e.lewis_groups,
        teamBestN: e.team_best_n,
        adultNameFormat: e.adult_name_format,
        turnOrder: e.turn_order ?? 'one-at-a-time',
        branding: normalizeBranding(e.branding, e.name as string),
        publicSlug: (e.public_slug as string | null) ?? null,
        archivedAt: (e.archived_at as string | null) ?? null,
        deletedAt: (e.deleted_at as string | null) ?? null,
        squadSize: (e.squad_size as number | null) ?? 4,
        cardsPrintedAt: (e.cards_printed_at as string | null) ?? null,
        teamMode: ((e.team_mode as TeamMode | null) ?? 'separate'),
        publishResults: e.publish_results === true,
      };
      return {
        event,
        courseId,
        stations: st.map((s) => ({
          id: s.id,
          number: s.number,
          name: s.name,
          targetCount: s.target_count,
          qrToken: s.qr_token,
          presentation: firstKind.get(s.id) ?? 'single',
          gameId: s.course_id as string,
          presentationSummary: summarizeKinds(kindsOf.get(s.id) ?? []),
        })),
        games: crs.map((c) => ({
          id: c.id as string,
          name: c.name as string,
          gameType: (c.game_type as GameType | null) ?? null,
          turnOrder: c.turn_order === 'squad-rotation' ? 'squad-rotation' : 'one-at-a-time',
          sortOrder: c.sort_order as number,
          countsOverall: c.counts_overall !== false,
          oneScorer: c.one_scorer === true,
          linePick: c.line_pick === 'squads' ? 'squads' : 'any',
          lineOrder: c.line_order === 'stand' ? 'stand' : 'turns',
          reentry: c.reentry === true,
        })),
        divisions: divs.map((d) => ({ id: d.id, name: d.name, sortOrder: d.sort_order, awardsDepth: d.awards_depth })),
        teams: tms.map((t) => ({ id: t.id, name: t.name })),
        squads: squadList,
        unsquadded: shs.filter((s) => !squadded.has(s.id)).map(member),
        shooterCount: shs.length,
      };
    },

    async updateEvent(eventId, patch) {
      const row: Row = {};
      if (patch.name !== undefined) row.name = patch.name;
      if (patch.eventDate !== undefined) row.event_date = patch.eventDate || null;
      if (patch.venue !== undefined) row.venue = patch.venue || null;
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.tieBreak !== undefined) row.tie_break = patch.tieBreak;
      if (patch.lewisGroups !== undefined) row.lewis_groups = patch.lewisGroups;
      if (patch.teamBestN !== undefined) row.team_best_n = patch.teamBestN;
      if (patch.adultNameFormat !== undefined) row.adult_name_format = patch.adultNameFormat;
      if (patch.turnOrder !== undefined) row.turn_order = patch.turnOrder;
      if (patch.branding !== undefined) row.branding = patch.branding;
      if (patch.publicSlug !== undefined) row.public_slug = patch.publicSlug || null;
      if (patch.squadSize !== undefined) row.squad_size = patch.squadSize;
      if (patch.publishResults !== undefined) row.publish_results = patch.publishResults;
      const res = await db.from('events').update(row).eq('id', eventId);
      if (res.error?.message.includes('events_public_slug_key')) throw new AdminError('Another event already uses that public address. Pick a different one.');
      if (res.error?.message.includes('events_public_slug_shape')) throw new AdminError('Public address: 3 to 40 lowercase letters, numbers and single dashes, like slayin-2027.');
      must(res);
    },

    async uploadLogo(eventId, file) {
      const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as Record<string, string>)[file.type];
      if (!ext) throw new AdminError('Use a PNG, JPEG or WebP image.');
      if (file.size > 512 * 1024) throw new AdminError('The logo must be 512 KB or smaller.');
      const path = `${eventId}/logo-${Date.now()}.${ext}`;
      const { error } = await db.storage.from('branding').upload(path, file, { contentType: file.type, cacheControl: '31536000', upsert: false });
      if (error) throw new AdminError(error.message);
      return db.storage.from('branding').getPublicUrl(path).data.publicUrl;
    },

    async loadReport(eventId) {
      const raw = must(await db.rpc('event_report', { p_event: eventId })) as ReportRaw;
      // Earlier shoots: their public standings files. One that's missing is left out of the averages.
      const files = await Promise.all(raw.past.map(async (p) => {
        try {
          const res = await fetch(`${url}/storage/v1/object/public/standings/${p.id}/standings.json`);
          return res.ok ? ([p.id, (await res.json()) as StandingsFile] as const) : null;
        } catch {
          return null;
        }
      }));
      return { raw, pastStandings: new Map(files.filter((f) => f !== null)) };
    },
    async setPins(eventId, scorerPin, refereePin) {
      must(await db.rpc('set_event_pins', { p_event: eventId, p_scorer_pin: scorerPin, p_referee_pin: refereePin }));
    },

    async volunteerCode(eventId) {
      return must(await db.rpc('volunteer_code', { p_event: eventId })) as string;
    },
    async replaceVolunteerCode(eventId) {
      return must(await db.rpc('replace_volunteer_code', { p_event: eventId })) as string;
    },

    async clearScores(eventId, confirmCode) {
      const r = must(await db.rpc('clear_event_scores', { p_event_id: eventId, p_confirm_code: confirmCode })) as Row;
      return { scores: Number(r.scores), confirmations: Number(r.confirmations), disputes: Number(r.disputes) };
    },

    async saveStation(eventId, courseId, s) {
      const row = { event_id: eventId, course_id: courseId, number: s.number, name: s.name, target_count: s.targetCount };
      const saved = s.id
        ? (must(await db.from('stations').update(row).eq('id', s.id).select('id').single()) as Row)
        : (must(await db.from('stations').insert(row).select('id').single()) as Row);
      must(await db.from('presentations').delete().eq('station_id', saved.id));
      must(await db.from('presentations').insert(presentationRows(s.targetCount, s.presentation).map((p) => ({ ...p, station_id: saved.id }))));
    },

    async deleteStation(stationId) {
      must(await db.from('stations').delete().eq('id', stationId));
    },

    async addGame(eventId, name, layout) {
      must(await db.rpc('add_event_game', {
        p_event: eventId,
        p_name: name,
        p_game_type: layout.gameType,
        p_layout: rawLayout(layout),
      }));
    },
    async setGame(gameId, name, layout) {
      must(await db.rpc('set_event_game', { p_course: gameId, p_name: name, p_game_type: layout?.gameType ?? null, p_layout: layout && rawLayout(layout) }));
    },
    async renameGame(gameId, name) {
      must(await db.rpc('rename_event_game', { p_course: gameId, p_name: name }));
    },
    async updateGame(gameId, patch) {
      const row: Row = {};
      if (patch.countsOverall !== undefined) row.counts_overall = patch.countsOverall;
      if (patch.oneScorer !== undefined) row.one_scorer = patch.oneScorer;
      if (patch.linePick !== undefined) row.line_pick = patch.linePick;
      if (patch.lineOrder !== undefined) row.line_order = patch.lineOrder;
      if (patch.reentry !== undefined) row.reentry = patch.reentry;
      must(await db.from('courses').update(row).eq('id', gameId));
    },
    lineRounds: createSupabaseLineApi(db, (message) => new AdminError(message)),
    async deleteGame(gameId) {
      must(await db.rpc('delete_event_game', { p_course: gameId }));
    },

    async addDivisions(eventId, divisions) {
      if (divisions.length === 0) return;
      must(await db.from('divisions').upsert(divisions.map((d) => ({ event_id: eventId, name: d.name, sort_order: d.sortOrder })), { onConflict: 'event_id,name', ignoreDuplicates: true }));
    },
    async updateDivision(id, patch) {
      const row: Row = {};
      if (patch.awardsDepth !== undefined) row.awards_depth = patch.awardsDepth;
      if (patch.sortOrder !== undefined) row.sort_order = patch.sortOrder;
      must(await db.from('divisions').update(row).eq('id', id));
    },
    async deleteDivision(id) {
      must(await db.from('divisions').delete().eq('id', id));
    },

    async importRegistrations(eventId, rows): Promise<ImportResult> {
      const res = must(await db.rpc('import_registrations', { p_event: eventId, p_rows: rows })) as Row;
      return res.ok
        ? { ok: true, shooters: res.shooters, skipped: res.skipped ?? 0, teamsCreated: res.teams_created, squadsCreated: res.squads_created, oversized: res.oversized ?? [] }
        : { ok: false, errors: res.errors };
    },

    async setSquadStart(squadId, stationId) {
      must(await db.from('squads').update({ start_station_id: stationId }).eq('id', squadId));
    },

    async ensurePracticeSquad(eventId) {
      const existing = must(await db.from('squads').select('id').eq('event_id', eventId).eq('is_practice', true).limit(1)) as Row[];
      if (existing.length) return;
      const squad = must(await db.from('squads').insert({ event_id: eventId, number: 99, is_practice: true }).select('id').single()) as Row;
      const shooters = must(
        await db.from('shooters').insert([
          { event_id: eventId, first_name: 'Practice', last_name: 'Shooter A' },
          { event_id: eventId, first_name: 'Practice', last_name: 'Shooter B' },
        ]).select('id'),
      ) as Row[];
      must(await db.from('squad_members').insert(shooters.map((s, i) => ({ squad_id: squad.id, shooter_id: s.id, shoot_order: i + 1 }))));
    },

    async removePracticeSquad(eventId) {
      const squads = must(await db.from('squads').select('id, squad_members(shooter_id)').eq('event_id', eventId).eq('is_practice', true)) as Row[];
      for (const sq of squads) {
        const ids = ((sq.squad_members as Row[] | null) ?? []).map((m) => m.shooter_id as string);
        // Practice shooters only exist for the phone check; removing them also removes their practice taps.
        if (ids.length) must(await db.from('shooters').delete().in('id', ids).eq('event_id', eventId));
        must(await db.from('squads').delete().eq('id', sq.id as string).eq('is_practice', true));
      }
    },
    async saveShooter(eventId, shooterId, input) {
      return must(
        await db.rpc('save_shooter', {
          p_event: eventId,
          p_shooter: shooterId,
          p: {
            first_name: input.firstName,
            last_name: input.lastName,
            is_minor: input.isMinor,
            division_id: input.divisionId ?? '',
            team: input.team,
            registration_ref: input.registrationRef,
            email: input.email,
            phone: input.phone,
          },
        }),
      ) as string;
    },
    async shooterContact(shooterId) {
      const c = must(await db.rpc('shooter_contact', { p_shooter: shooterId })) as Row;
      return { email: c.email ?? null, phone: c.phone ?? null };
    },
    async placeShooter(shooterId, squadId, position) {
      must(await db.rpc('place_shooter', { p_shooter: shooterId, p_squad: squadId, p_position: position }));
    },
    async setSquadOrder(squadId, shooterIds) {
      must(await db.rpc('set_squad_order', { p_squad: squadId, p_shooters: shooterIds }));
    },
    async setWithdrawn(shooterId, withdrawn) {
      must(await db.rpc('set_shooter_withdrawn', { p_shooter: shooterId, p_withdrawn: withdrawn }));
    },
    async deleteShooter(shooterId) {
      must(await db.rpc('delete_shooter', { p_shooter: shooterId }));
    },
    async setCheckedIn(shooterId, checkedIn) {
      must(await db.rpc('set_checked_in', { p_shooter: shooterId, p_in: checkedIn }));
    },
    async addSquad(eventId, number) {
      return must(await db.rpc('add_squad', { p_event: eventId, p_number: number })) as number;
    },
    async renumberSquad(squadId, number) {
      must(await db.rpc('renumber_squad', { p_squad: squadId, p_number: number }));
    },
    async deleteSquad(squadId) {
      return must(await db.rpc('delete_squad', { p_squad: squadId })) as number;
    },
    async applySquadPlan(eventId, plan) {
      const res = must(
        await db.rpc('apply_squad_plan', { p_event: eventId, p_plan: plan.map((p) => ({ shooter_id: p.shooterId, squad_number: p.squadNumber })) }),
      ) as Row;
      return { placed: res.placed, squadsCreated: res.squads_created };
    },
    async markCardsPrinted(eventId) {
      must(await db.rpc('mark_cards_printed', { p_event: eventId }));
    },
    async setTeamMode(eventId, mode) {
      must(await db.rpc('set_team_mode', { p_event: eventId, p_mode: mode }));
    },
    async renameSquadTeam(squadId, name) {
      must(await db.rpc('rename_squad_team', { p_squad: squadId, p_name: name }));
    },
  };
}
