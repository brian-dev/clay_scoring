// GENERATED from packages/core/src by scripts/sync-core.mjs. Do not edit here.
import type { StandingsFile } from './standings.ts';

/**
 * A club's results feed: its finished events, newest first, for the club's own website.
 * Written to the public `standings` bucket as clubs/<club>/results.json by build-standings.
 *
 * Other sites read this file. Adding fields is fine; changing or removing one needs a new `version`.
 * Like every public file it has names in the event's name format and never contact details or ages.
 */
export interface ResultsFeed {
  version: 1;
  club: { name: string; slug: string };
  generatedAt: string;
  events: ResultsEvent[];
}

export interface ResultsEvent {
  id: string;
  name: string;
  /** YYYY-MM-DD, or null when the organizer hasn't set one. */
  date: string | null;
  venue: string | null;
  /** Targets on the whole course: what a perfect score would be. */
  targets: number;
  shooters: number;
  /** The full leaderboard. */
  url: string;
  highOverall: ResultsWinner;
  divisions: ({ division: string } & ResultsWinner)[];
  /** Null when the event has no team scoring. */
  topTeam: ResultsWinner | null;
}

export interface ResultsWinner {
  /** More than one name when first place is tied. */
  names: string[];
  score: number;
}

/** How many events a feed keeps. */
export const RESULTS_FEED_MAX = 20;

interface PlacedRow {
  name: string;
  rank: number;
  total: number;
  withdrawn?: boolean;
}

/** First place, ties included. Null when nobody has broken a target. */
function winner(rows: readonly PlacedRow[]): ResultsWinner | null {
  const first = rows.filter((r) => r.rank === 1 && !r.withdrawn && r.total > 0);
  return first.length ? { names: first.map((r) => r.name), score: first[0]!.total } : null;
}

/** One event's entry, from its final standings. Null when there are no scores to show. */
export function resultsEvent(
  ev: { id: string; name: string; date: string | null; venue: string | null; slug: string | null },
  standings: StandingsFile,
  appUrl: string,
): ResultsEvent | null {
  const highOverall = winner(standings.overall);
  if (!highOverall) return null;
  return {
    id: ev.id,
    name: ev.name,
    date: ev.date,
    venue: ev.venue,
    targets: standings.courseTargets,
    shooters: standings.overall.filter((r) => !r.withdrawn).length,
    url: `${appUrl}/e/${encodeURIComponent(ev.slug ?? ev.id)}/board`,
    highOverall,
    divisions: standings.divisions.flatMap((d) => {
      const w = winner(d.rows);
      return w ? [{ division: d.name, ...w }] : [];
    }),
    topTeam: winner(standings.teams),
  };
}

export function buildResultsFeed(club: { name: string; slug: string }, events: readonly ResultsEvent[], now = new Date()): ResultsFeed {
  const newest = [...events].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.name.localeCompare(b.name));
  return { version: 1, club: { name: club.name, slug: club.slug }, generatedAt: now.toISOString(), events: newest.slice(0, RESULTS_FEED_MAX) };
}
