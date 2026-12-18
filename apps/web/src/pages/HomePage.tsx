import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BrandMark } from '../components/Brand.tsx';
import { AppMenu } from '../components/AppMenu.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { useBranding } from '../lib/branding.ts';
import { isDemo, SUPABASE_ANON_KEY, SUPABASE_URL } from '../lib/env.ts';

/** Accepts a pasted leaderboard link, "/e/slayin-2027/board", or just "slayin-2027". */
export function eventAddressFrom(raw: string): string | null {
  let text = raw.trim();
  if (!text) return null;
  try {
    const u = new URL(text);
    text = u.pathname;
  } catch {
    /* not a full link */
  }
  const m = text.match(/(?:^|\/)e\/([^/?#]+)/);
  const key = (m ? decodeURIComponent(m[1]!) : text).toLowerCase().replace(/^\/+|\/+$/g, '');
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(key) || /^[0-9a-f-]{36}$/.test(key) ? key : null;
}

async function eventExists(key: string): Promise<boolean> {
  if (isDemo || /^[0-9a-f-]{36}$/.test(key)) return true;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/event_by_slug`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_slug: key }),
  });
  if (!res.ok) throw new Error(String(res.status));
  return !!(await res.json());
}

function Icon({ name }: { name: 'score' | 'referee' | 'organize' | 'practice' | 'tv' | 'arrow' }) {
  const paths: Record<string, ReactNode> = {
    score: (
      <>
        <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
        <path d="M9.5 9.5l2 2 3.5-4" />
        <path d="M10.5 18h3" />
      </>
    ),
    referee: (
      <>
        <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
        <path d="M9 12l2 2 4-4" />
      </>
    ),
    organize: (
      <>
        <rect x="3.5" y="4.5" width="17" height="16" rx="2" />
        <path d="M3.5 9.5h17M8 2.5v4M16 2.5v4M7.5 13.5h3M7.5 17h6" />
      </>
    ),
    practice: (
      <>
        <path d="M4 20V11M10 20V5M16 20v-7M22 20H2" />
      </>
    ),
    tv: (
      <>
        <rect x="2.5" y="4.5" width="19" height="13" rx="2" />
        <path d="M8 21h8M12 17.5V21" />
      </>
    ),
    arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

function Door({ to, icon, title, who, children }: { to: string; icon: Parameters<typeof Icon>[0]['name']; title: string; who: string; children: ReactNode }) {
  return (
    <Link className="door" to={to}>
      <span className="door-ic"><Icon name={icon} /></span>
      <span className="door-body">
        <span className="door-who">{who}</span>
        <span className="door-title">{title}</span>
        <span className="door-text">{children}</span>
      </span>
      <span className="door-go"><Icon name="arrow" /></span>
    </Link>
  );
}

/** app.birdlinescoring.com front page: a way in for each kind of visitor. */
export function HomePage() {
  useBranding(null);
  const navigate = useNavigate();
  const [address, setAddress] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const find = async (e: FormEvent) => {
    e.preventDefault();
    const key = eventAddressFrom(address);
    if (!key) {
      setMsg('Enter the event’s address, like slayin-2027. It’s printed on your squad card.');
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      if (await eventExists(key)) navigate(`/e/${encodeURIComponent(key)}/board`);
      else setMsg(`No event uses “${key}”. Check the spelling on your squad card or ask the organizers.`);
    } catch {
      setMsg('Can’t check right now. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="home">
      <header className="home-top">
        <a className="home-logo" href="https://birdlinescoring.com" aria-label="Birdline home page">
          <BrandMark mark="clay" logoUrl={null} title="Birdline" />
          <span>Birdline</span>
        </a>
        <div className="home-tools">
          <ThemeToggle />
          <AppMenu />
        </div>
      </header>

      <main className="home-main">
        <section className="home-hero" aria-labelledby="home-title">
          <p className="home-eyebrow">Live clay target scoring</p>
          <h1 id="home-title">Every bird, scored right.</h1>
          <p className="home-lede">Station scoring on volunteers’ phones, live leaderboards for every shooter, and practice tracking for coaches.</p>
          {isDemo && (
            <p className="home-demo" role="note">
              <b>Demo.</b> Everything here runs in your browser with made-up shooters. Event code <b className="mono">DEMO</b>, scorer PIN <b className="mono">1234</b>.
            </p>
          )}

          <form className="find" onSubmit={find} aria-labelledby="find-title">
            <h2 id="find-title">Follow an event</h2>
            <p>See the live leaderboard and your squad’s scores.</p>
            <div className="find-row">
              <label className="sr-only" htmlFor="event-address">Event address</label>
              <span className="find-prefix" aria-hidden="true">/e/</span>
              <input
                id="event-address"
                className="find-input"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder={isDemo ? 'cedar-creek-classic' : 'slayin-2027'}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                inputMode="url"
              />
              <button className="btn btn-clay" disabled={busy}>{busy ? 'Checking…' : 'Open leaderboard'}</button>
            </div>
            {msg && <p className="find-msg" role="alert">{msg}</p>}
            <p className="find-hint">Have a squad card? Scan its QR code with your phone camera to go straight to your scores.</p>
          </form>
        </section>

        <section className="home-doors" aria-label="Sign in by role">
          <h2 className="home-doors-title">At the range</h2>
          <Door to="/score" icon="score" who="Volunteers" title="Score a station">
            Scan the volunteer sign-in code (or type the event code and PIN), then scan the station sign.
          </Door>
          <Door to="/referee" icon="referee" who="Referees" title="Settle disputes">
            See disputed targets and correct scores after a second look.
          </Door>

          <h2 className="home-doors-title">Clubs and organizers</h2>
          <Door to="/admin" icon="organize" who="Organizers" title="Run an event">
            Set up stations and divisions, import registrations, print squad cards and choose the look.
          </Door>
          <Door to="/coach" icon="practice" who="Coaches and board" title="Team practices">
            Score weekly practice, manage the roster and give parents a view of their shooter.
          </Door>
          {isDemo && (
            <Door to="/e/cedar-creek-classic/tv" icon="tv" who="Clubhouse" title="TV leaderboard">
              The big-screen board with division leaders, team awards and who’s on the move.
            </Door>
          )}
        </section>
      </main>

      <footer className="home-foot">
        <span>© 2026 Birdline</span>
        <nav aria-label="Birdline links">
          <a href="https://birdlinescoring.com">About Birdline</a>
          {!isDemo && <a href="https://demo.birdlinescoring.com">Try the demo</a>}
          <Link to="/terms">Terms</Link>
          <Link to="/privacy">Privacy</Link>
          <a href="mailto:hello@birdlinescoring.com">hello@birdlinescoring.com</a>
        </nav>
      </footer>
    </div>
  );
}
