/**
 * Generated team names for squads with no team name when each squad is a team. Clean and
 * family-friendly (most shooters are kids), about clays and the sport, never about hurting
 * anyone. Approved by Brian, Dec 17, 2026. The database keeps the same list
 * (public.squad_team_names); test/teamNames.test.ts checks they match.
 */
export const SQUAD_TEAM_NAMES = [
  'The Clay Crushers', 'Orange Crush', 'Pull Request', 'Dust Makers', 'The Chip Shots', 'Bird Watchers',
  'Lucky Breaks', 'Break Dancers', 'The Fast Breaks', 'Trap Stars', 'Skeet Streak', 'Sporting Chance',
  'The Over-Unders', 'Side-by-Siders', 'Eagle Eyes', 'Moving Targets', 'Sky Sweepers', 'Orange Peelers',
  'Teal Appeal', 'The Rabbit Chasers', 'High House Heroes', 'Low House Legends', 'The Report Pairs', 'Clay Daze',
  'Smoke & Dust', 'Station Hoppers', 'Pattern Seekers', 'Fifty Straight Hopefuls', 'Clay Pigeon Club', 'The Pull Crew',
] as const;

/** A random listed name no team uses yet (ignoring case); "Squad N" once the list runs out. */
export function nextSquadTeamName(taken: Iterable<string>, squadNumber: number, random: () => number = Math.random): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const free = SQUAD_TEAM_NAMES.filter((n) => !used.has(n.toLowerCase()));
  return free.length ? free[Math.floor(random() * free.length)]! : `Squad ${squadNumber}`;
}

export type TeamMode = 'squads' | 'separate' | 'none';

export const TEAM_MODES: { id: TeamMode; label: string; help: string }[] = [
  { id: 'squads', label: 'Each squad is a team', help: 'Sponsor and fundraiser shoots: everyone with the same team name shoots in one squad, and the team score is that squad\u2019s score. Squads with no team name get a fun generated one.' },
  { id: 'separate', label: 'Teams and squads are separate', help: 'Club and school shoots: a team can span several squads, and a squad can mix teams.' },
  { id: 'none', label: 'No team scoring', help: 'Individual results only; the boards have no Teams tab.' },
];

/** "Orange Crush · Squad 3", or "Squad 3" without a team name. */
export const squadLabel = (number: number, teamName: string | null | undefined) => (teamName ? `${teamName} · Squad ${number}` : `Squad ${number}`);
