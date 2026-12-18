import type { LineRoundPayload, LineRoundsApi, SavedLineRound } from './lineApi.ts';

/** Demo mode: 5-Stand rounds kept in this browser, with the same rules as save_line_round(). */
const KEY = 'cs.demo.lines';

type Stored = LineRoundPayload & { scorer: string | null };

function read(): Stored[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Stored[];
  } catch {
    return [];
  }
}

export function clearDemoLines(): number {
  const n = read().length;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing stored */
  }
  return n;
}

export const demoLineRounds = (gameId: string): SavedLineRound[] =>
  read()
    .filter((r) => r.course_id === gameId && r.status !== 'void')
    .sort((a, b) => b.started_at.localeCompare(a.started_at))
    .map((r) => ({ id: r.id, gameId, rev: r.rev, status: r.status as 'running' | 'final', order: r.order, startedAt: r.started_at, scorer: r.scorer, shooters: r.shooters }));

/** Throws with the server's message when it's refused. */
export function saveDemoLine(p: LineRoundPayload, opts: { canFix: boolean; scoreRound: number; scorer: string | null }) {
  const all = read();
  const old = all.find((r) => r.id === p.id);
  if (p.round !== undefined && p.round !== opts.scoreRound) throw new Error('scores were cleared by the organizer after this round was started');
  if (old && p.rev <= old.rev) return;
  if (old && old.status !== 'running' && !opts.canFix) throw new Error('This round is already confirmed. Only a referee or an organizer can change it.');
  const next = [...all.filter((r) => r.id !== p.id), { ...p, scorer: old?.scorer ?? opts.scorer }];
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* memory only */
  }
}

export const createDemoLineApi = (opts: () => { canFix: boolean; scoreRound: number; scorer: string | null }): LineRoundsApi => ({
  async list(gameId) {
    return demoLineRounds(gameId);
  },
  async save(p) {
    saveDemoLine(p, opts());
  },
});
