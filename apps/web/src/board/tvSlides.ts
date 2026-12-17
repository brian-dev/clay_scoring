import { formatSideScore, ordinal, type BoardRow, type StandingsFile } from '@slayin/core';

/**
 * The clubhouse TV keeps High Overall fixed on the left and rotates everything else on the right,
 * one panel at a time, each sized to fit a TV without scrolling.
 */

export const TV_SLIDE_SECONDS = 12;
/** Division cards per page: 2 columns × 3 rows. */
export const DIVISIONS_PER_PAGE = 6;
/** Rows on a list panel (teams, games, side games). */
export const ROWS_PER_PAGE = 8;

export interface TvListRow {
  key: string;
  rank: number | string;
  name: string;
  sub?: string;
  score: string | number;
}

export type TvSlide =
  | { key: string; kind: 'divisions'; title: string; page: string | null; divisions: StandingsFile['divisions'] }
  | { key: string; kind: 'list'; title: string; page: string | null; rows: TvListRow[]; note?: string; empty: string };

const pages = <T,>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};
const pageLabel = (i: number, n: number) => (n > 1 ? `${i + 1} of ${n}` : null);

const rowOf = (r: BoardRow): TvListRow => ({ key: r.shooterId, rank: r.rank, name: r.name, sub: r.division ?? undefined, score: r.total });

/** Every right-hand panel for this snapshot, in rotation order. */
export function tvSlides(data: StandingsFile | null | undefined): TvSlide[] {
  if (!data) return [];
  const out: TvSlide[] = [];

  const divs = pages(data.divisions, DIVISIONS_PER_PAGE);
  divs.forEach((d, i) => out.push({ key: `div-${i}`, kind: 'divisions', title: 'Division leaders', page: pageLabel(i, divs.length), divisions: d }));

  for (const g of data.games ?? []) {
    const rows = g.rows.filter((r) => !r.withdrawn).slice(0, ROWS_PER_PAGE).map(rowOf);
    out.push({ key: `game-${g.id}`, kind: 'list', title: `${g.name} · ${g.targets} targets`, page: null, rows, empty: 'No scores yet.' });
  }

  const teams = pages(data.teams, ROWS_PER_PAGE);
  teams.forEach((t, i) =>
    out.push({
      key: `teams-${i}`, kind: 'list', title: 'Team awards', page: pageLabel(i, teams.length), empty: 'No team scores yet.',
      rows: t.map((x) => ({ key: x.teamId, rank: x.rank, name: x.name, sub: `${x.members} shooters${x.finished ? ' · Final' : ''}`, score: x.total })),
    }),
  );

  if (data.lewis?.length) {
    for (const g of data.lewis) {
      out.push({
        key: `lewis-${g.group}`, kind: 'list', title: `Lewis Class · Class ${g.group}`, page: null, empty: 'No finished scores yet.',
        note: data.final ? undefined : 'Provisional until every score is final.',
        rows: g.rows.slice(0, ROWS_PER_PAGE).map(rowOf),
      });
    }
  }

  for (const g of data.sideGames ?? []) {
    if (g.kind === 'elimination') {
      const last = g.rounds.find((r) => r.status === 'done');
      const live = g.rounds.find((r) => r.status === 'running');
      out.push({
        key: `side-${g.id}`, kind: 'list', title: `Side game · ${g.name} · rounds won`, page: null, empty: 'No rounds finished yet.',
        rows: g.wins.slice(0, ROWS_PER_PAGE).map((w) => ({
          key: w.playerId, rank: g.wins.findIndex((x) => x.won === w.won) + 1, name: w.name,
          sub: `${w.played} ${w.played === 1 ? 'round' : 'rounds'}`, score: w.won,
        })),
        note: live
          ? `Round ${live.no} going · still in: ${live.results.filter((x) => !x.out).map((x) => x.name).join(', ')}`
          : last ? `Round ${last.no}: ${last.results.slice(0, 3).map((x) => `${ordinal(x.place!)} ${x.name}`).join(' · ')}` : undefined,
      });
    } else {
      out.push({
        key: `side-${g.id}`, kind: 'list', title: `Side game · ${g.name}`, page: null,
        empty: g.kind === 'distance' ? 'No breaks yet.' : 'No results yet.',
        rows: g.rows.slice(0, ROWS_PER_PAGE).map((r) => ({
          key: r.playerId, rank: r.tied ? `T${r.rank}` : r.rank, name: r.name, sub: r.members?.join(', '), score: formatSideScore(g, r.best),
        })),
      });
    }
  }
  return out;
}

/** The slide to show after a refresh: stay on the same panel if it still exists. */
export function keepSlide(slides: TvSlide[], currentKey: string | null): number {
  const i = currentKey ? slides.findIndex((s) => s.key === currentKey) : -1;
  return i >= 0 ? i : 0;
}
