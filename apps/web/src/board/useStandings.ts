import { buildSideGames } from '@slayin/core';
import { demoSideBoard } from '../side/demoSideApi.ts';
import type { SquadFile, StandingsFile } from '@slayin/core';
import { useEffect, useRef, useState } from 'react';
import { isDemo, standingsUrl } from '../lib/env.ts';
import { useEventScope } from './eventScope.tsx';
import { demoSquadIdForToken, demoStandings } from './demoStandings.ts';

/**
 * Polls a cached standings file — never a live connection — so any number of phones
 * stay inside the free tier. Polls only while the page is visible, and lets the
 * browser revalidate with ETags so unchanged files cost almost nothing.
 */
/** Demo mode reads a local simulation, so it can check every second and show each change right away. */
const DEMO_POLL_MS = 1_000;

export function usePolledJson<T>(url: string | null, requestedMs: number, demo: () => T | null) {
  const intervalMs = isDemo ? Math.min(requestedMs, DEMO_POLL_MS) : requestedMs;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const slow = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;

    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      if (isDemo) {
        setData(demo());
        setUpdatedAt(Date.now());
        return;
      }
      if (!url) {
        setError('Open your event’s leaderboard link (it’s on the squad cards and the event page).');
        return;
      }
      try {
        const res = await fetch(url, { cache: 'no-cache' });
        if (res.status === 404) {
          setError('Standings will appear once the first station is confirmed.');
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        // Server asks clients to slow down when traffic is high (see the free-tier plan).
        slow.current = res.headers.get('x-poll-slow') === '1';
        setData((await res.json()) as T);
        setUpdatedAt(Date.now());
        setError(null);
      } catch {
        setError('Can’t reach the leaderboard right now. Retrying…');
      }
    };

    const loop = async () => {
      await load();
      if (stopped) return;
      timer = setTimeout(loop, slow.current ? Math.max(intervalMs, 60_000) : intervalMs);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        if (timer) clearTimeout(timer);
        void loop();
      }
    };

    void loop();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [url, intervalMs, demo]);

  return { data, error, updatedAt };
}

/**
 * Demo only: ?demoSpeed=10 runs the simulated shoot 10x faster (for previews and tests).
 * Normal speed is one squad confirming a station about every 20 seconds, like a real shoot.
 */
export function demoSpeed(): number {
  if (!isDemo || typeof window === 'undefined') return 1;
  const v = Number(new URLSearchParams(window.location.search).get('demoSpeed'));
  return Number.isFinite(v) && v > 0 ? Math.min(v, 200) : 1;
}

const demoBoard = () => {
  const standings = demoStandings(Date.now(), demoSpeed()).standings;
  // The demo event's side games, from this browser.
  const side = buildSideGames(demoSideBoard('demo-event'));
  return side.length ? { ...standings, sideGames: side } : standings;
};

export function useStandings(intervalMs = 30_000) {
  const { eventId } = useEventScope();
  return usePolledJson<StandingsFile>(standingsUrl(eventId, 'standings.json'), intervalMs, demoBoard);
}

export function useSquadCard(token: string, intervalMs = 30_000) {
  const { eventId } = useEventScope();
  const demo = useRef(() => {
    const id = demoSquadIdForToken(token);
    return id ? demoStandings(Date.now(), demoSpeed()).squads.get(id) ?? null : null;
  }).current;
  return usePolledJson<SquadFile>(standingsUrl(eventId, `squads/${encodeURIComponent(token)}.json`), intervalMs, demo);
}
