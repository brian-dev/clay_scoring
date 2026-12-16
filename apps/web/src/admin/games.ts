import type { PresentationKind } from '@slayin/core';

const NAME: Record<PresentationKind, [string, string]> = {
  single: ['single', 'singles'],
  report_pair: ['report pair', 'report pairs'],
  true_pair: ['true pair', 'true pairs'],
  following_pair: ['following pair', 'following pairs'],
};

/** "2 singles, 1 report pair" — what a templated station throws, in order of first appearance. */
export function summarizeKinds(kinds: PresentationKind[]): string {
  const counts = new Map<PresentationKind, number>();
  for (const k of kinds) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].map(([k, n]) => `${n} ${NAME[k][n === 1 ? 0 : 1]}`).join(', ');
}
