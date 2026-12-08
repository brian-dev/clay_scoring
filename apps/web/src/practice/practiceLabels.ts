import { gameType, trapPost } from '@slayin/core';
import type { Mark } from '../scorer/stationScoring.ts';
import type { PracticeDetail, PracticeRound, PracticeStation } from './practiceApi.ts';
import { scoreKey } from './practiceApi.ts';

/** What the scorer sees above HIT / MISS: "Post 3 · Shot 2", "High house", "Pair 2 · 1st". */
export function practiceTargetLabel(round: PracticeRound, station: PracticeStation, targetNo: number, startPost: number | null): string {
  const meta = station.targets[targetNo - 1];
  const label = meta?.label ?? `Target ${targetNo} of ${station.targetCount}`;
  if (round.gameType.startsWith('trap_') && meta?.rotation && startPost) return `Post ${trapPost(startPost, meta.rotation)} · ${label}`;
  return label;
}

/** "Group 1 · Rotation 2 · Trap singles" */
export const scoringTitle = (squadNumber: number, round: PracticeRound, station: PracticeStation) =>
  `Group ${squadNumber} · ${station.name || `Station ${station.number}`} · ${gameType(round.gameType).name}`;

/** Server scores for one station, as the scoring screen's marks. */
export function marksFor(detail: Pick<PracticeDetail, 'scores'>, shooterIds: string[], station: PracticeStation): Record<string, Mark> {
  const out: Record<string, Mark> = {};
  for (const id of shooterIds) {
    for (let t = 1; t <= station.targetCount; t++) {
      const s = detail.scores.get(scoreKey(id, station.id, t));
      if (!s) continue;
      out[`${id}:${t}`] = s.tag && s.tag !== 'malfunction' ? { tapId: s.recordId, result: s.result, tag: s.tag } : { tapId: s.recordId, result: s.result };
    }
  }
  return out;
}

/** Targets scored out of the total, for a group in a round (and per station). */
export function groupProgress(detail: Pick<PracticeDetail, 'scores'>, round: PracticeRound, shooterIds: string[]) {
  let scored = 0;
  let total = 0;
  const stations = round.stations.map((st) => {
    let n = 0;
    for (const id of shooterIds) for (let t = 1; t <= st.targetCount; t++) if (detail.scores.has(scoreKey(id, st.id, t))) n++;
    scored += n;
    total += st.targetCount * shooterIds.length;
    return { stationId: st.id, scored: n, total: st.targetCount * shooterIds.length };
  });
  return { scored, total, stations };
}
