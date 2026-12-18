import type { LineOrder, LineShooter } from '@slayin/core';
import type { SupabaseClient } from '@supabase/supabase-js';

/** One 5-Stand round as the phone sends it. Sent whole each time, with a higher rev. */
export interface LineRoundPayload {
  id: string;
  course_id: string;
  rev: number;
  status: 'running' | 'final' | 'void';
  order: LineOrder;
  started_at: string;
  /** The event's scoring round when it started; refused after the organizer clears the scores. */
  round?: number;
  device_id?: string;
  /** Why a referee or organizer changed a confirmed round. */
  reason?: string;
  shooters: { id: string; stand: number; left?: boolean; marks: Record<string, string> }[];
}

/** A saved round, for the "Rounds so far" list. */
export interface SavedLineRound {
  id: string;
  gameId: string;
  rev: number;
  status: 'running' | 'final';
  order: LineOrder;
  startedAt: string;
  scorer: string | null;
  shooters: LineShooter[];
}

/** Reading and correcting saved rounds (needs signal). Scoring itself goes through the outbox. */
export interface LineRoundsApi {
  list(gameId: string): Promise<SavedLineRound[]>;
  save(payload: LineRoundPayload): Promise<void>;
}

export const payloadOf = (
  r: { id: string; gameId: string; rev: number; order: LineOrder; startedAt: string; shooters: readonly LineShooter[] },
  status: LineRoundPayload['status'],
  extra: Pick<LineRoundPayload, 'round' | 'device_id' | 'reason'> = {},
): LineRoundPayload => ({
  id: r.id, course_id: r.gameId, rev: r.rev, status, order: r.order, started_at: r.startedAt, ...extra,
  shooters: r.shooters.map((s) => ({ id: s.id, stand: s.stand, ...(s.left ? { left: true } : {}), marks: s.marks })),
});

export function createSupabaseLineApi(db: SupabaseClient, fail: (message: string, status: number) => Error): LineRoundsApi {
  return {
    async list(gameId) {
      const { data, error, status } = await db
        .from('line_rounds')
        .select('id, course_id, rev, status, shot_order, started_at, staff_id, line_round_shooters(shooter_id, start_stand, left_line, marks)')
        .eq('course_id', gameId)
        .neq('status', 'void')
        .order('started_at', { ascending: false })
        .limit(500);
      if (error) throw fail(error.message, status);
      const rows = data as unknown as {
        id: string; course_id: string; rev: number; status: 'running' | 'final'; shot_order: LineOrder; started_at: string; staff_id: string | null;
        line_round_shooters: { shooter_id: string; start_stand: number; left_line: boolean; marks: Record<string, string> }[];
      }[];
      // Scorers can only read their own staff row, so a name may be missing for them.
      const ids = [...new Set(rows.map((r) => r.staff_id).filter((x): x is string => !!x))];
      const { data: staff } = ids.length ? await db.from('staff').select('id, display_name').in('id', ids) : { data: [] };
      const names = new Map(((staff ?? []) as { id: string; display_name: string }[]).map((s) => [s.id, s.display_name]));
      return rows.map((r) => ({
        id: r.id, gameId: r.course_id, rev: r.rev, status: r.status, order: r.shot_order, startedAt: r.started_at, scorer: r.staff_id ? names.get(r.staff_id) ?? null : null,
        shooters: r.line_round_shooters
          .sort((a, b) => a.start_stand - b.start_stand)
          .map((s) => ({ id: s.shooter_id, stand: s.start_stand, ...(s.left_line ? { left: true } : {}), marks: s.marks })),
      }));
    },
    async save(payload) {
      const { error, status } = await db.rpc('save_line_round', { p_round: payload });
      if (error) throw fail(error.message, status);
    },
  };
}
