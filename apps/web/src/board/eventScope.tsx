import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Outlet, useParams } from 'react-router-dom';
import { isDemo, PUBLIC_EVENT_ID, SUPABASE_ANON_KEY, SUPABASE_URL } from '../lib/env.ts';

/**
 * Which event a public board shows. Boards live at /e/<event>/board, /e/<event>/tv and
 * /e/<event>/me/<squad>, where <event> is the event's public address (e.g. slayin-2027) or
 * its id. The old /board, /tv and /me/<squad> addresses still work for a build with
 * VITE_PUBLIC_EVENT_ID set, and in the demo.
 */
export interface EventScope {
  /** Event id whose files to read; null = none known (yet). */
  eventId: string | null;
  /** Prefix for links between the board pages: '' or '/e/<event>'. */
  base: string;
  /** Set when the address doesn't match any event. */
  notFound: boolean;
}

const Ctx = createContext<EventScope>({ eventId: PUBLIC_EVENT_ID || null, base: '', notFound: false });
export const useEventScope = () => useContext(Ctx);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE = 'birdline.eventSlugs';

function cached(slug: string): string | null {
  try {
    return (JSON.parse(localStorage.getItem(CACHE) ?? '{}') as Record<string, string>)[slug] ?? null;
  } catch {
    return null;
  }
}
function remember(slug: string, id: string) {
  try {
    const all = JSON.parse(localStorage.getItem(CACHE) ?? '{}') as Record<string, string>;
    all[slug] = id;
    localStorage.setItem(CACHE, JSON.stringify(all));
  } catch {
    /* storage blocked */
  }
}

/** Turns a public address into an event id with one small public lookup (cached on the device). */
async function lookUp(slug: string): Promise<string | null> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/event_by_slug`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_slug: slug }),
  });
  if (!res.ok) throw new Error(String(res.status));
  return ((await res.json()) as string | null) ?? null;
}

/** Route element for /e/:eventKey/*: resolves the event, then shows the board page inside. */
export function EventScopeRoute() {
  const { eventKey = '' } = useParams();
  const key = eventKey.toLowerCase();
  const base = `/e/${encodeURIComponent(key)}`;
  const initial = isDemo ? 'demo-event' : UUID.test(key) ? key : cached(key);
  const [scope, setScope] = useState<EventScope>({ eventId: initial, base, notFound: false });

  useEffect(() => {
    if (isDemo || UUID.test(key)) {
      setScope({ eventId: isDemo ? 'demo-event' : key, base, notFound: false });
      return;
    }
    let live = true;
    lookUp(key).then(
      (id) => {
        if (!live) return;
        if (id) remember(key, id);
        setScope({ eventId: id, base, notFound: !id });
      },
      () => {
        /* offline: keep any cached id */
      },
    );
    return () => {
      live = false;
    };
  }, [key, base]);

  return <Ctx.Provider value={scope}><Outlet /></Ctx.Provider>;
}

export function EventScopeProvider({ value, children }: { value: EventScope; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
