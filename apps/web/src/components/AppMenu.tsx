import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useEventScope } from '../board/eventScope.tsx';
import { isDemo, PUBLIC_EVENT_ID } from '../lib/env.ts';

interface Item {
  to: string;
  label: string;
  hint: string;
  /** Paths that count as "you are here" for this item. */
  match: (path: string) => boolean;
}

/** The menu's links. Board links go to the event you're looking at, when there is one. */
export function menuSections(base: string, hasEvent: boolean): { title: string; items: Item[] }[] {
  const follow: Item[] = hasEvent
    ? [
        { to: `${base}/board`, label: 'Leaderboard', hint: 'Live standings for this event', match: (p) => /\/board$/.test(p) || /\/me\//.test(p) },
        { to: `${base}/tv`, label: 'Clubhouse TV', hint: 'Full-screen board for a TV', match: (p) => /\/tv$/.test(p) },
      ]
    : [{ to: '/', label: 'Find an event', hint: 'Open a leaderboard by its address', match: (p) => /\/board$/.test(p) || /\/me\//.test(p) }];
  return [
    { title: 'Follow a shoot', items: follow },
    {
      title: 'Volunteers',
      items: [
        { to: '/score', label: 'Score a station', hint: 'Scan the sign-in code', match: (p) => p === '/score' },
        { to: '/score/side', label: 'Run a side game', hint: 'Flurry, long bird, knockout…', match: (p) => p.startsWith('/score/side') },
        { to: '/referee', label: 'Referee', hint: 'Settle disputed targets', match: (p) => p.startsWith('/referee') },
      ],
    },
    {
      title: 'Organizers & coaches',
      items: [
        { to: '/admin', label: 'Organizer console', hint: 'Set up and run events', match: (p) => p.startsWith('/admin') },
        { to: '/coach', label: 'Team practices', hint: 'Roster, practices and stats', match: (p) => p.startsWith('/coach') || p.startsWith('/t/') },
        { to: '/account', label: 'Your account', hint: 'Organizations, people and invites', match: (p) => p.startsWith('/account') || p.startsWith('/org/') || p.startsWith('/invite/') || p.startsWith('/birdline-admin') },
      ],
    },
  ];
}

/** "Menu" button for page headers; opens a list of the app's pages. */
export function AppMenu() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const scope = useEventScope();
  const panelId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const hasEvent = !!scope.base || isDemo || !!PUBLIC_EVENT_ID;
  const sections = menuSections(scope.base, hasEvent);

  // Close when the page changes.
  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('a')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  return (
    <nav className="app-menu" aria-label="Main">
      <button
        ref={button}
        type="button"
        className="menu-btn"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {open ? (
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          ) : (
            <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          )}
        </svg>
        <span>Menu</span>
      </button>
      <div ref={panel} id={panelId} className="menu-panel" hidden={!open}>
        <Link to="/" className="menu-home" aria-current={pathname === '/' ? 'page' : undefined}>
          Birdline home
        </Link>
        {sections.map((s) => (
          <div key={s.title} className="menu-section">
            <p className="menu-title">{s.title}</p>
            <ul>
              {s.items.map((it) => {
                const here = it.match(pathname);
                return (
                  <li key={it.label}>
                    <Link to={it.to} aria-current={here ? 'page' : undefined}>
                      <span className="menu-label">{it.label}</span>
                      <span className="menu-hint">{it.hint}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
