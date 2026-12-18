# Next steps: Birdline scoring app ↔ pothshootingsports.org (updated 2026-12-18)

Work paused here so Brian could change direction. Pick up from this list.

## Product and hosting (2026-12-16)

- Name **Birdline**; domain birdlinescoring.com. Landing page at the apex, live app at app., demo at demo. Details: `docs/DEVELOPMENT.md` → Hosting.
- Pushes to `main` deploy automatically (since Dec 16, 2026): every push builds birdline-site, birdline-app and birdline-demo, one at a time on the free plan (about 6 minutes for all three). Tested with commit 0ad5fc4.
- Birdline sits in the same Cloudflare account as the club site; move it to Brian's own account before the club account changes hands.
- Still to check: trademark (USPTO classes 9 and 42) and app-store names.

## Where things stand

- **Plan:** no separate API server. Supabase *is* the API: private data through database functions that check access in the database (e.g. `members_practice_data`); public data as cached, versioned JSON feeds in the `standings` storage bucket. The team site is the first client, because the scoring app may later be a commercial product other teams use.
- **Who signs in where:** coaches sign in to the scoring app; parents sign in on the team site. No data flows from the team site into scoring.
- **Names:** first and last name for every shooter, minors included, everywhere (decided by Brian 2026-12-15). Events can still pick "R. Delgado" format for everyone. Never show contact details or ages. Done in this repo (commit 9a68745) and on cloud Supabase (migration `20261216020000_full_names`).
- **Cloud Supabase** (project `joksphdxhjtlvkvqjnef`, free plan): all migrations applied; `build-standings` v2 deployed; standings wiring and secret inside the database; smoke-tested. First board member invite: brian@pothshootingsports.org.
- **Step 1 (members page live) — code done, not merged.** Team-site repo branch `members-live` (commit 88a6acf) points the members page at the cloud project, email-link sign-in only (`google: false`). Preview: https://members-live-poth-shooting-sports.shiny-wildflower-a329.workers.dev (Cloudflare Access protected).
- **Branch rule:** team-site work stays on feature branches; nothing merges to `main` until Brian says so.
- **Slayin' Clays** is Poth's event (co-hosted with Poth FFA) — one team.

## To finish step 1 (manual, Supabase dashboard)

1. Authentication → URL Configuration: Site URL `https://pothshootingsports.org`; redirect URLs:
   - `https://pothshootingsports.org/**`
   - `https://*-poth-shooting-sports.shiny-wildflower-a329.workers.dev/**`
   - `http://localhost:8000/**`
   - `https://app.birdlinescoring.com/**` (the hosted scoring app, for coach sign-in)
2. Sign-in email: built-in mailer only sends to Supabase org team members, a few per hour. For a first test, invite brian@pothshootingsports.org to the org team. Before parents: custom SMTP (e.g. Resend free tier on the club domain).
3. Authentication → Sign In / Providers: turn on **anonymous sign-ins** (needed by station scorers).
4. Test: open the preview → Members → request link → expect the (empty) board view.
5. Later: Google sign-in (Google Cloud OAuth client + Supabase provider), then set `google: true` in `SITE.members`.
6. Done 2026-12-16: scoring app hosted at https://app.birdlinescoring.com (demo at demo., landing page at the apex). `scoringAppUrl` set on team-site branch `members-live`.
7. Housekeeping: the "Branding smoke test" event (code BRANDT1) is in Trash (Dec 16, 2026); its board files are already gone and the nightly cleanup removes it for good on Jan 15, 2027. Still to do by hand: delete the two leftover smoke-test files under `standings/1897326a-bdf2-4a04-b913-506882185f6f/` in the Storage dashboard (SQL can't).

## Done 2026-12-16: games in events, practice clean-up

- Events can mix games (trap incl. handicap, doubles and wobble; skeet and doubles skeet; sporting, super sporting, Compak, 5-Stand, FITASC, Whizbang, 4-H Clover Clays). One scorer per post/station (Brian's choice). Per-game leaderboards plus combined High Overall.
- Organizers can remove the practice squad (Squad 99); coaches can remove a group from a practice.
- **Cloud deploy done (Dec 16, 2026):** migration `20261216070000_event_games` applied to joksphdxhjtlvkvqjnef, build-standings redeployed (v4, reads courses.sort_order and per-station games; smoke-tested 200 ok), birdline-app rebuilt. app.birdlinescoring.com and the demo both have events with several games.
- Still to do: per-game results on the TV board (it shows High Overall today); per-game division awards; shooters who only enter some games (today everyone is expected to shoot every game); starting posts for wobble trap in practices; confirm the 4-H Clover Clays default layout (3 stations, 25 targets) against the current 4-H handbook.

## Done 2026-12-16: per-event board addresses

Each event has a public address (`events.public_slug`, set on the Event tab): `/e/<address>/board`, `/e/<address>/tv`, `/e/<address>/me/<squad>`. Anyone can look an address up (`event_by_slug`); squad-card QR codes use it. Plain `/board` and `/tv` only work in the demo or a build with `VITE_PUBLIC_EVENT_ID`.

## To revisit (added 2026-12-18)
1. **Long bird distance.** Decide how a long bird's distance is judged (for example, by station or by marked distance). For now it's a setting on each long bird game.
2. **Lawyer review of Terms and Privacy** (app.birdlinescoring.com/terms and /privacy) before opening sign-ups or charging. Confirm:
   - Texas governing law
   - the 30-day promise to answer data requests
   - whether a checkbox is enough to confirm account holders are 18 or older
3. **Phase 3: per-organization practices, roster and parents.** Organizations, invites and accounts are live (Dec 17); practices, club members and guardians are still single-club tables tied to Poth. Needed before a second club uses practices. This finishes step 2 of the remaining plan, including the `/t/poth` team link and per-club look.

## Remaining plan (do step 2 before 3–6)

2. **Teams (multi-tenant).** Add a `teams` table (`slug`, name, `branding`); every club, event, roster and practice row gets `team_id`; RLS and RPCs check team membership; Poth is the first team (slug `poth`). This is also **how the team site and Birdline find each other and pick the right look**:
   - The team site's `SITE.members` gets `team: "poth"`; its links become `https://app.birdlinescoring.com/t/poth/coach` (and feeds `standings/poth/...`).
   - The app reads the slug from the address, shows that team's look before sign-in, and after sign-in uses the team the person belongs to (a coach on two teams picks one).
   - Today (single club per database) `public.club_settings.branding` plays this role: Poth's look (Varsity, gold accent, club logo) is set there, and every event still has its own look.
   - Board members get a Look tab in the coaches' app to edit the team's look (now set by SQL).
3. **Results feed.** Published, versioned JSON per team (e.g. `standings/<team>/results.json`) built by `build-standings` when an event is finalized; team site Results section reads it instead of hard-coded `SITE.results`.
4. **Live-shoot banner.** Small `live.json` per team (event name, status, link to leaderboard); team site shows a banner while a shoot is live.
5. **Team season stats.** Aggregate, name-level season stats feed for public display (no contact info).
6. **Feed docs + embeddable widget.** Document the feed format (versioned) and a drop-in script/iframe so other teams' sites can use it.

## To pick up later (noted by Brian, 2026-12-16)

1. **Animated TV templates.** Offer a few animated TV board styles an event can choose, like the motion the clubhouse TV already has (rows sliding to new places, scores counting up, "new leader" banner, ticker, drifting sky on Frontier). Ideas: per-theme motion sets, a calmer "big numbers" style for large rooms, a rotating "division spotlight" style. Pick in Look & branding next to the theme; respect reduced-motion.
2. **Speed up the end-to-end tests.** A normal run is about 50 seconds for 24 tests on one phone-size browser, and it grows with every feature. Options: run in parallel workers, share one demo build across specs, move logic checks down to unit tests, keep a short smoke set for every push and the full set nightly or before deploys. Gotcha: if a preview server is already running on port 4173 (e.g. a live-mode build), Playwright reuses it and most tests fail slowly; kill it first or set `reuseExistingServer: false`.
3. **Birdline look until sign-in.** Right now the coaches' page (`/coach`) shows the club's look (Poth Shooting Sports) on its sign-in screen. It should show Birdline's own look until someone signs in, then switch to their club's look. (Same rule for any future team pages: the club look comes from who you are, or from a team link like `/t/poth`, not from the database default.) Fix in `practice/CoachApp.tsx`: call `useBranding(null)` while signed out, the club look once `access` has roles.

## Later: private (members-only) events (requested 2026-12-16)

An event setting: **Public** (today: anyone with the link sees the boards) or **Members only** (only signed-in people the club or event lets in). Needs the teams step first, since "members" means the club's members. Design notes:
- Private events' standings can't live in the public `standings` bucket: write them to a private bucket and serve them through a function that checks access (or short-lived signed links), so the "cached files, no live queries" free-tier design still holds.
- Decide who counts as a member: club staff and coaches, parents linked to a shooter, shooters registered for the event, plus anyone the organizer invites.
- The clubhouse TV needs a way in without a person signing in (e.g. a TV-only link that can be revoked).
- Squad-card QR codes then open a sign-in first; volunteer scoring by event code and PIN stays as it is.

## Other loose ends

- The brian-dev/slayin-clays repo docs still state the old "First L." names rule — update when that repo is next touched.
- Supabase free projects pause after a week idle — resume a week before any pilot or event.
- Systems & Operations Guide (https://claude.ai/artifact/MYySAFJjwG9xQMJE4mo7xq) has these as open items; update it and add a change-log row with each step.
