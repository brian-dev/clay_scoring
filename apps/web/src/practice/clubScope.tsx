import { createContext, useContext } from 'react';
import type { Club } from './practiceApi.ts';

/** The club whose practices are on screen, and the start of its pages' addresses (/t/<slug>/coach). */
export const ClubContext = createContext<{ club: Club; base: string } | null>(null);

export function useClub() {
  const c = useContext(ClubContext);
  if (!c) throw new Error('No club on this page.');
  return c;
}

export const clubBase = (slug: string) => `/t/${encodeURIComponent(slug)}/coach`;

/** The same page for a club: /coach/roster -> /t/poth/coach/roster. Keeps bookmarks from before clubs working. */
export function samePageFor(slug: string, pathname: string): string {
  const rest = pathname.replace(/^\/t\/[^/]+(?=\/coach)/, '').replace(/^\/coach/, '');
  return clubBase(slug) + (rest === '/' ? '' : rest);
}
