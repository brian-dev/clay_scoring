import { normalizeBranding, type GameType } from '@slayin/core';
import { getStaffClient } from '../lib/staffClient.ts';
import { TransportError, type TapResult, type Transport } from '../lib/sync.ts';
import type { ConfirmPayload, DisputePayload, TapPayload } from '../lib/outbox.ts';
import { supabaseLifecycle } from '../lib/lifecycle.ts';
import {
  PracticeError,
  normalizeEmail,
  scoreKey,
  type PracticeApi,
  type PracticeDetail,
  type ScoreMap,
} from './practiceApi.ts';

type Row = Record<string, any>; // rows come straight from PostgREST

const isRetryable = (status: number) => status === 0 || status === 401 || status === 408 || status === 429 || status >= 500;

export function createSupabasePracticeApi(url: string, anonKey: string): PracticeApi {
  const db = getStaffClient(url, anonKey);
  const must = <T>(res: { data: T | null; error: { message: string } | null }): T => {
    if (res.error) throw new PracticeError(res.error.message);
    return res.data as T;
  };

  const transport: Transport = {
    async recordTaps(taps: TapPayload[]): Promise<TapResult[]> {
      const res = await db.rpc('record_taps', { p_taps: taps });
      if (res.error) throw new TransportError(res.error.message, isRetryable(res.status));
      return res.data as TapResult[];
    },
    // Practices never confirm stations or raise disputes; kept for the shared interface.
    async confirmStation(_p: ConfirmPayload) {},
    async raiseDispute(_p: DisputePayload) {},
  };

  return {
    mode: 'supabase',
    lifecycle: supabaseLifecycle((fn, args) => db.rpc(fn, args), (m) => new PracticeError(m)),
    transport,

    async clubLook(slug) {
      const r = must(await db.rpc('team_look', { p_team: slug })) as Row | null;
      return r && { name: r.name, slug: r.slug, branding: normalizeBranding(r.branding, r.name) };
    },
    async saveClubLook(clubId, branding) {
      must(await db.rpc('set_org_look', { p_org: clubId, p_branding: branding }));
    },

    async access() {
      const r = must(await db.rpc('claim_club_access')) as Row;
      return {
        email: r.email ?? null,
        adult: r.adult !== false,
        clubs: ((r.clubs ?? []) as Row[]).map((c) => ({ id: c.id, name: c.name, slug: c.slug, role: c.role, branding: normalizeBranding(c.branding, c.name) })),
      };
    },

    async listRoster(clubId) {
      const [members, guardians] = await Promise.all([
        db.from('club_members').select('id, first_name, last_name, is_minor, division, active').eq('org_id', clubId).order('first_name').order('last_name'),
        db.from('guardians').select('member_id, email, club_members!inner(org_id)').eq('club_members.org_id', clubId).order('email'),
      ]);
      const g = must(guardians) as Row[];
      return (must(members) as Row[]).map((m) => ({
        id: m.id,
        firstName: m.first_name,
        lastName: m.last_name,
        isMinor: m.is_minor,
        division: m.division,
        active: m.active,
        guardians: g.filter((x) => x.member_id === m.id).map((x) => x.email as string),
      }));
    },

    async saveMember(clubId, m) {
      const row = { first_name: m.firstName.trim(), last_name: m.lastName.trim(), is_minor: m.isMinor, division: m.division?.trim() || null, active: m.active };
      const saved = m.id
        ? (must(await db.from('club_members').update(row).eq('id', m.id).select('id').single()) as Row)
        : (must(await db.from('club_members').insert({ ...row, org_id: clubId }).select('id').single()) as Row);
      return saved.id as string;
    },

    async setGuardians(memberId, emails) {
      const wanted = [...new Set(emails.map(normalizeEmail).filter(Boolean))];
      const current = (must(await db.from('guardians').select('email').eq('member_id', memberId)) as Row[]).map((r) => r.email as string);
      const gone = current.filter((e) => !wanted.includes(e));
      const added = wanted.filter((e) => !current.includes(e));
      if (gone.length) must(await db.from('guardians').delete().eq('member_id', memberId).in('email', gone));
      if (added.length) must(await db.from('guardians').insert(added.map((email) => ({ member_id: memberId, email }))));
    },

    async unlock(practiceId) {
      must(await db.from('events').update({ status: 'live' }).eq('id', practiceId).eq('kind', 'practice'));
    },

    async listPractices(clubId) {
      const rows = must(
        await db.from('events').select('id, name, event_date, venue, archived_at, deleted_at, courses(count), shooters(count)').eq('kind', 'practice').eq('org_id', clubId).order('event_date', { ascending: false }).limit(200),
      ) as Row[];
      return rows.map((e) => ({
        id: e.id,
        date: e.event_date,
        name: e.name,
        venue: e.venue,
        rounds: e.courses?.[0]?.count ?? 0,
        shooters: e.shooters?.[0]?.count ?? 0,
        archivedAt: e.archived_at ?? null,
        deletedAt: e.deleted_at ?? null,
      }));
    },

    async createPractice({ clubId, date, name, venue, memberIds, groupSize }) {
      return must(
        await db.rpc('create_practice', { p_date: date, p_name: name, p_venue: venue, p_member_ids: memberIds, p_group_size: groupSize, p_org: clubId }),
      ) as string;
    },

    async loadPractice(id): Promise<PracticeDetail> {
      const [ev, courses, stations, presentations, shooters, squads, entries, notes, scores] = await Promise.all([
        db.from('events').select('id, org_id, name, event_date, venue, status, archived_at, deleted_at').eq('id', id).single(),
        db.from('courses').select('id, round_no, game_type, turn_order').eq('event_id', id).not('round_no', 'is', null).order('round_no'),
        db.from('stations').select('id, course_id, number, name, target_count, target_meta').eq('event_id', id).order('number'),
        db.from('presentations').select('station_id, ord, kind, target_count, stations!inner(event_id)').eq('stations.event_id', id).order('ord'),
        db.from('shooters').select('id, first_name, last_name, is_minor, member_id').eq('event_id', id),
        db.from('squads').select('id, number, is_practice, squad_members(shooter_id, shoot_order)').eq('event_id', id).order('number'),
        db.from('round_entries').select('course_id, shooter_id, start_post, yardage').eq('event_id', id),
        db.from('practice_notes').select('member_id, note').eq('event_id', id),
        db.from('effective_scores').select('shooter_id, station_id, target_no, result, miss_tag, id').eq('event_id', id).limit(20000),
      ]);
      const e = must(ev) as Row;
      const pres = must(presentations) as Row[];
      const sts = must(stations) as Row[];
      const shs = new Map((must(shooters) as Row[]).map((s) => [s.id, s]));
      const scoreMap: ScoreMap = new Map();
      for (const s of must(scores) as Row[]) scoreMap.set(scoreKey(s.shooter_id, s.station_id, s.target_no), { result: s.result, tag: s.miss_tag, recordId: s.id });

      return {
        id: e.id,
        orgId: e.org_id,
        date: e.event_date,
        name: e.name,
        venue: e.venue,
        locked: e.status === 'locked',
        archivedAt: e.archived_at ?? null,
        deletedAt: e.deleted_at ?? null,
        squads: (must(squads) as Row[])
          .filter((q) => !q.is_practice)
          .map((q) => ({
            id: q.id,
            number: q.number,
            shooters: (q.squad_members as Row[])
              .sort((a, b) => a.shoot_order - b.shoot_order)
              .map((m) => shs.get(m.shooter_id))
              .filter((s): s is Row => !!s)
              .map((s) => ({ id: s.id, firstName: s.first_name, lastName: s.last_name, isMinor: s.is_minor, memberId: s.member_id })),
          })),
        rounds: (must(courses) as Row[]).map((c) => ({
          id: c.id,
          no: c.round_no,
          gameType: c.game_type as GameType,
          turnOrder: c.turn_order,
          stations: sts
            .filter((s) => s.course_id === c.id)
            .map((s) => ({
              id: s.id,
              number: s.number,
              name: s.name,
              targetCount: s.target_count,
              targets: s.target_meta ?? [],
              presentations: pres.filter((p) => p.station_id === s.id).map((p) => ({ ord: p.ord, kind: p.kind, target_count: p.target_count })),
            })),
        })),
        entries: (must(entries) as Row[]).map((r) => ({ courseId: r.course_id, shooterId: r.shooter_id, startPost: r.start_post, yardage: r.yardage === null ? null : Number(r.yardage) })),
        notes: Object.fromEntries((must(notes) as Row[]).map((n) => [n.member_id, n.note])),
        scores: scoreMap,
      };
    },

    async addShooters(practiceId, memberIds, groupSize) {
      return must(await db.rpc('add_practice_shooters', { p_event: practiceId, p_member_ids: memberIds, p_group_size: groupSize })) as number;
    },

    async addRound(practiceId, layout) {
      return must(
        await db.rpc('add_practice_round', {
          p_event: practiceId,
          p_game_type: layout.gameType,
          p_layout: { turn_order: layout.turnOrder, stations: layout.stations },
        }),
      ) as string;
    },

    async deleteRound(courseId) {
      must(await db.from('courses').delete().eq('id', courseId));
    },

    async removeGroup(practiceId, squadId) {
      const members = must(await db.from('squad_members').select('shooter_id').eq('squad_id', squadId)) as Row[];
      const ids = members.map((m) => m.shooter_id as string);
      // Practice shooters are per-practice copies of club members; removing them removes their taps too.
      if (ids.length) must(await db.from('shooters').delete().in('id', ids).eq('event_id', practiceId));
      must(await db.from('squads').delete().eq('id', squadId).eq('event_id', practiceId));
    },

    async setEntry({ practiceId, courseId, shooterId, startPost, yardage }) {
      must(
        await db.from('round_entries').upsert(
          { course_id: courseId, shooter_id: shooterId, event_id: practiceId, start_post: startPost, yardage },
          { onConflict: 'course_id,shooter_id' },
        ),
      );
    },

    async saveNote(practiceId, memberId, note) {
      if (note.trim()) {
        must(await db.from('practice_notes').upsert({ event_id: practiceId, member_id: memberId, note: note.trim(), updated_at: new Date().toISOString() }));
      } else {
        must(await db.from('practice_notes').delete().eq('event_id', practiceId).eq('member_id', memberId));
      }
    },
  };
}
