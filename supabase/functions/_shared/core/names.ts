// GENERATED from packages/core/src by scripts/sync-core.mjs. Do not edit here.
import type { AdultNameFormat, Shooter } from './types.ts';

const clean = (s: string): string => s.trim().replace(/\s+/g, ' ');

/**
 * Public display name: first and last name for every shooter, adults and minors alike
 * (club decision, December 2026). An event can choose "R. Delgado" instead; that applies
 * to everyone too. Contact details are never part of a name.
 */
export function displayName(
  shooter: Pick<Shooter, 'firstName' | 'lastName' | 'isMinor'>,
  format: AdultNameFormat = 'full',
): string {
  const first = clean(shooter.firstName);
  const last = clean(shooter.lastName);
  if (format === 'initial-last') {
    const firstInitial = first ? `${first[0]!.toUpperCase()}.` : '';
    return [firstInitial, last].filter(Boolean).join(' ');
  }
  return [first, last].filter(Boolean).join(' ');
}
