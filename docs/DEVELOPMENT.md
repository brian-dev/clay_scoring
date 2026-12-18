# Development guide

## Try it with no backend (demo mode)

```bash
pnpm install
pnpm dev            # http://localhost:5173
```

With no Supabase settings, the app runs entirely in the browser with made-up data:

- **Scoring:** open `/score`, event code `DEMO`, scorer PIN `1234` (referee `5678`). Type station codes `station-1`…`station-5` and squad codes `squad-1`, `squad-2`, `squad-3` or `squad-practice`.
- **Boards:** `/board`, `/tv` and `/me/squad-4` show a simulated shoot running on the real clock: about every 3 seconds two squads finish a station, a full shoot takes about 2 minutes, the final results hold for 30 seconds, then it starts over. Demo boards check for changes every second. Every screen shows the same moment. Squads mix divisions and teams, so each update moves several divisions and teams.
- **Faster previews:** add `?demoSpeed=10` to run the shoot 10× faster, and on the TV `&demoInterval=2000` to refresh every 2 seconds (demo mode only).
- **Organizers:** `/admin` opens the demo event: settings, stations, divisions, registration import (paste a CSV), squads, and printable squad cards and station signs.
- **Team practices (coaches):** `/coach` opens the demo practice tracker. Keep the roster with parent emails (Roster tab), start a practice with whoever showed up (split into groups), add as many rounds as you shoot (trap singles, handicap and doubles; skeet and doubles skeet; sporting, 5-Stand and FITASC; sporting-style layouts are editable), then score each group's round target by target. After a MISS you can tag where it went (behind, ahead, over, under); "Gun or ammo problem" logs a malfunction without counting it. Coach notes per shooter show to that shooter's parents on the team site.
- **Referee:** sign in at `/score` with PIN `5678`, then open `/referee` to settle disputes raised by scorers.
- **Try alternating pairs:** in `/admin` → Event, choose *Two shooters alternate* and save; the demo scorer in the same browser follows that order from the next squad card you scan.
- **Dark mode:** every page follows the device's light/dark setting; the button in the header switches Auto → Dark → Light (remembered per device). Colors live in `src/styles/theme.css` (`:root` for light, `[data-theme='dark']` for dark). Printed cards and signs stay light, and the clubhouse TV keeps its own design.
- **Rehearse no signal:** in the browser console run `window.__demoOffline = true`, tap some targets, then set it back to `false`.

## Tests

| Command | What it covers |
| --- | --- |
| `pnpm test` | Core scoring rules (`packages/core`) and the app's offline outbox, sync and station-scoring logic |
| `pnpm typecheck` | TypeScript across the workspace |
| `pnpm db:test` | Applies the migration and seed to a fresh Postgres and runs the SQL security/RPC tests. Needs a reachable Postgres via `PGHOST`/`PGUSER`/`PGPASSWORD` (on Linux: `sudo -u postgres pnpm db:test`) |
| `cd apps/web && pnpm exec playwright test` | End-to-end tests of the real app in demo mode on a phone viewport. Set `CHROME_PATH` to use an installed Chrome |
| `node scripts/sync-core.mjs --check` | The Edge Function's copy of the core rules matches `packages/core` |

CI runs all of these on every push.

## Local Supabase

Requires Docker and the Supabase CLI (`npx supabase`).

```bash
npx supabase start              # prints the local API URL and anon key
npx supabase db reset           # applies migrations + seed.sql
cp apps/web/.env.example apps/web/.env.local   # fill in URL, anon key, event id 00000000-0000-4000-8000-000000000001
pnpm dev
```

Practice tracker data for local work (made-up season, 8 shooters, 13 practices):

```bash
pnpm db:seed:practice           # writes supabase/seed_practice.sql (git-ignored)
npx supabase db reset           # loads seed.sql and seed_*.sql
```

Sign in at `/coach` with an email link as `board@poth.test` (owner) or `coach@poth.test` (coach) and accept the invite shown there, or as `parent@poth.test` (parent of Kaylee S. and Jaden T.). Links arrive in the local mail viewer at http://127.0.0.1:54324. To try the team site's members page against it, set `SITE.members` in `poth-shooting-sports/team-site/index.html` to the local API URL and anon key and serve the team site on http://localhost:8000 (already an allowed redirect).

Rebuild standings manually while developing (the database only calls the function when its URL is configured):

```bash
npx supabase functions serve build-standings --env-file supabase/.env.local   # STANDINGS_SECRET=...
curl -X POST http://127.0.0.1:54321/functions/v1/build-standings \
  -H "x-standings-secret: $STANDINGS_SECRET" -H 'content-type: application/json' \
  -d '{"event_id":"00000000-0000-4000-8000-000000000001"}'
```

## Event setup (organizers)

1. Create an organizer account at `/admin` and create the event (name, event code, scorer and referee PINs). On the Event tab, set the **public address** (e.g. `slayin-2027`): the event's leaderboard is then `/e/slayin-2027/board`, the clubhouse TV `/e/slayin-2027/tv`, and each squad card's QR code opens `/e/slayin-2027/me/<squad>`. Set it before printing cards. Without one, the addresses use the event's id. Any number of events can have live boards at once. Under **Scoring rules**, pick the **turn order at each station**: *one shooter at a time* (each shooter shoots the whole station) or *two shooters alternate* (shooters 1 & 2, 3 & 4… in each squad's shooting order take turns on each pair or single; an odd shooter out shoots alone). Set the shooting order in the registration CSV so partners are next to each other.
2. **Look & branding:** pick one of five themes (Birdline, Frontier, Varsity, Timber, Clubhouse), then set the header title, a tagline for the TV ticker, an optional accent colour, a mark or uploaded logo (PNG/JPEG/WebP, 512 KB, stored in the public `branding` bucket) and sponsor names for the TV rail. The console previews the look while you edit; scorer phones, leaderboards, the TV and printed cards follow, and the boards rebuild as soon as it's saved. Events start in the Birdline theme.
   - **Slayin' Clays look:** theme **Frontier**, title `Slayin' Clays`, mark *Crossed sabers*, tagline `Benefiting the Poth FFA and Poth shooting teams`, and the sponsor names. This reproduces the original Slayin' Clays screens exactly.
3. **Games & stations:** an event runs one game or several. A new event's first game is empty: pick its game from the list, or choose **Set up my own stations** and add each station with its target count and presentation (pairs need an even count). **Change the game** picks a different one for any game, the first included, or turns it into your own stations, until it has scores (`set_event_game`); replaced stations get new QR signs, and station numbers are redone in game order. Sporting clays starts as 100 targets, all pairs, over 10 stations (five pairs each); pick 50 targets or another number of stations and the pairs are spread evenly (`sportingLayout`). **+ Add a game** adds trap (singles, handicap, doubles, wobble), skeet, doubles skeet, sporting, 5-Stand, Compak, super sporting, FITASC, Whizbang or 4-H Clover Clays from a standard layout (sporting-type layouts can be edited first). Each game's stations continue the event's station numbers and get their own QR signs. Trap, 5-Stand, Compak and Whizbang rotate the whole squad shot by shot; the others follow the event's turn order. With two or more games, the leaderboard adds a **Games** tab (each game ranked on its own targets) and Overall becomes the combined High Overall. A game can be renamed, or removed until it has scores.
4. **Divisions:** one click adds the standard divisions (Adult, Intermediate 13–18, Junior 12 & under, each male and female).
5. **Registration:** export the sign-up list as CSV and paste or upload it. Columns are matched automatically; with Age + Gender columns, divisions are assigned for you. Nothing is saved if any row has an error. Every shooter, minors included, shows by first and last name (or "R. Delgado" for everyone, an event setting).
6. **Clearing a practice run:** Event tab → **Clear scores** (type the event code to confirm). Removes every score, station confirmation and dispute and empties the leaderboards; stations, divisions, shooters, teams and squads stay. Each clear starts a new scoring round: phones pick it up with the next squad card they scan, and taps still queued on a phone from before the clear are dropped instead of counting. Not allowed while results are locked.
7. **Squads & printing:** assign start stations, add the practice squad, then print squad cards (4 per page), station signs (1 per page) and the **volunteer sign-in sheet** with the browser's Print → Save as PDF.
8. **Volunteer sign-in sheet:** its QR code opens `/score?join=<code>` and signs people in as **scorers**; they type only their name. The app's sign-in screen also has **Scan the sign-in code**, because an iPhone's Home Screen app keeps its own sign-in, separate from Safari. Keep the sheet at the volunteer table: anyone who scans it can enter scores. **Make a new sign-in code** (Squads & printing tab) stops old sheets; people already signed in stay signed in. Referees still type the referee PIN, and the event code and scorer PIN keep working. The code lives in `events.volunteer_code`, which clients can't read directly: only organizers get it, through `volunteer_code(event)`. In the demo it's `/score?join=volunteer-demo`.

## 5-Stand with one scorer

5-Stand and Compak are scored as whole rounds by one person (on by default for new games; **Games & stations** has the settings). A volunteer signs in, taps **Run 5-Stand** (or scans its one sign), puts up to five shooters on the line and scores turn by turn. The app walks down the line, shows when everyone moves one stand to the right (stand 5 goes back to 1), and after five rotations shows the totals to confirm.

- **Settings on each game** (`courses`): `one_scorer`; `line_pick` (any registered shooters, or event squads only); `line_order` (down the line by turn, or one shooter's whole stand at a time; the scorer can switch at the start of a round); `reentry` (shoot again, best round counts; otherwise the first confirmed round does); and, for any game, `counts_overall` (off = its own results on the Games tab, left out of High Overall, divisions, teams and the website's winners).
- **The leader shoots first in every rotation**, so the shooting order never changes. Pairs take one tap: hit both, 1st only, 2nd only, missed both.
- **Rounds are saved whole** (`line_rounds`, `line_round_shooters`) through `save_line_round()`, after each rotation and when confirmed, with an id and revision number made on the phone: sending one twice or late is harmless. `line_round_log` keeps every version. After confirming, only a referee (on the 5-Stand screen) or an organizer (Games & stations → Rounds shot so far) can correct or remove it.
- **Boards:** `packages/core/src/lineRounds.ts` picks the round that counts and turns it into ordinary score records (`mergeLineRounds`), so every ranking works the same. Someone who isn't in a squad is listed in that game's results only.
- Practices still score 5-Stand stand by stand.

## Pairs take one tap

Wherever a pair is thrown (report, true or following), in every event game and in team practices, the scorer gets four buttons: hit both, 1st only, 2nd only, missed both. Singles keep HIT and MISS. Each target is still stored as its own record, so nothing else changes (`tapPair`, `isPairTurn` in `apps/web/src/scorer/stationScoring.ts`). Undo brings back the whole pair; tapping a numbered dot re-scores that one target. In practices, missing both offers a reason for each miss. Stations whose presentations don't add up to their targets stay one at a time.

## Scoring with no signal

- **The app opens offline** (service worker), scores are saved on the phone first (`outbox.ts`) and go out when there's signal.
- **The event is kept on the phone** (`lib/eventPack.ts`, from `event_pack()`): stations, squads, shooters and 5-Stand games, loaded at sign-in and refreshed every 2 minutes, when signal returns and when the app comes back to the front. Scanning asks the server first and uses this copy when there's no signal or no answer in 3 seconds. The scan screens say "Ready for no signal" once it's there.
- Needs signal once: signing in, and squads or stations added since the last refresh.
- Scanning another station's sign at the squad-card step switches stations.

## Team practices (coaches, board, parents)

Every roster member, parent link and practice belongs to one organization (a "club" here). See **Clubs** below.

- **Who can do what.** Roles come from the organization's people (`/org/<id>`): owners, organizers and coaches all run practices and keep the roster and each shooter's parent emails; only owners change the club's look. Parents are linked by email on a shooter: on sign-in, `claim_club_access()` links a verified email to their shooters in every club, and returns the clubs the person coaches.
- **One practice, many rounds.** A practice is an event with `kind = 'practice'`; each round is a course with a game type and its stations (`packages/core/src/practice.ts` has the standard layouts). Trap and 5-Stand are shot in turn down the line; trap posts come from each shooter's start post. Practice scores never feed event standings.
- **Every target is kept.** Taps go through `record_taps` like events, with an optional miss tag. Malfunctions are recorded but left out of scores.
- **The team site reads one function.** `members_practice_data(p_team)` (the club's short name, e.g. `poth`; without it, the person's only club) returns roster, practices, rounds and per-target results the signed-in person may see: coaches and board see everyone, parents only their own shooters, anyone else nothing. Names are first and last.
- **Unverified:** the doubles skeet station order (1–7, 6–1, 2–7, 6–1). Coaches can edit the layout when they add the round.

## How the pieces fit

- **All scoring writes go through database functions** (`record_taps`, `confirm_station`, `raise_dispute`, `resolve_dispute`). They validate everything and are the only write path; row-level security blocks direct writes.
- **Taps are append-only** with client-generated UUIDs. Re-sends are harmless; corrections supersede earlier records.
- **The phone saves first.** `apps/web/src/lib/outbox.ts` stores every tap, confirmation and dispute in IndexedDB; `sync.ts` sends them in order and backs off when there's no signal.
- **Public boards never query the database.** `build-standings` writes JSON files to the public `standings` bucket after each confirmation or dispute (at most once every 10 seconds), and the boards poll those files. Only staff screens would ever use realtime connections. This keeps us inside the Supabase free tier.
- **Edit scoring rules in `packages/core` only**, then run `node scripts/sync-core.mjs` to refresh the Edge Function's copy.

## Deploying (summary)

1. Create a free Supabase project. Enable **Anonymous sign-ins** (Authentication > Providers).
2. `npx supabase link` then `npx supabase db push` to apply the migrations. This also turns on `pg_net` and has the database generate the secret it sends to the standings function (`private.settings`); nothing secret is ever copied by hand.
3. Deploy the function: `npx supabase functions deploy build-standings --no-verify-jwt`. No secret to set: it checks each request against the database (`check_standings_secret`, service role only).
4. Tell the database where the function is:
   ```sql
   insert into private.settings (key, value)
   values ('standings_function_url', 'https://<project>.supabase.co/functions/v1/build-standings')
   on conflict (key) do update set value = excluded.value;
   ```
   To check it end to end, confirm a station on a test event: `net._http_response` should show `200 ok`, and `<event_id>/standings.json` appears in the `standings` bucket within seconds.
5. **Sign-in for coaches, board and parents** (Authentication settings):
   - Keep **Confirm email** on: access is granted only to verified email addresses.
   - **Google:** create an OAuth client (Google Cloud console → Credentials → Web application) with the redirect URI `https://<project>.supabase.co/auth/v1/callback`, then paste its client ID and secret under Providers → Google.
   - **URL configuration:** set Site URL to the scoring app's address, and add redirect URLs for `https://<scoring app>/**` and the team site's address (e.g. `https://<team site>/**`).
   - **First owner of a club:** the Birdline admin invites them from `/birdline-admin`. After that, owners invite people from the organization's page.
   - On the team site, set `SITE.members` to the project URL, the anon key, the scoring app's address and `team` (the club's short name).
6. Host `apps/web/dist` on any static host with a single-page-app fallback to `index.html`, with the `VITE_*` variables set at build time. The club's copy runs on Cloudflare (see **Hosting** below).
7. **Free tier:** projects pause after a week without activity. Resume the project a week before the pilot and the event.

**Club project:** Supabase project `joksphdxhjtlvkvqjnef` (us-east-1), set up December 2026 with all migrations, the `build-standings` function and the function URL in place. Web app settings: `VITE_SUPABASE_URL=https://joksphdxhjtlvkvqjnef.supabase.co` and the project's publishable key (`sb_publishable_…`, Settings → API Keys) as `VITE_SUPABASE_ANON_KEY`.

## Hosting (Birdline, birdlinescoring.com)

The product name is **Birdline**. Three Cloudflare Workers serve the repo, each deployed by Cloudflare Workers Builds when `main` changes (build token shared with the team site, GitHub connection `brian-dev/clay_scoring`):

| Address | Worker | Build | Deploy config |
| --- | --- | --- | --- |
| https://birdlinescoring.com (www redirects) | `birdline-site` | none: static files in `apps/site` | `deploy/site.jsonc` + `deploy/site-worker.js` |
| https://app.birdlinescoring.com | `birdline-app` | `pnpm build:live` (uses `apps/web/.env.live`: the cloud project URL and publishable key) | `deploy/app.jsonc` |
| https://demo.birdlinescoring.com | `birdline-demo` | `pnpm build:web` (demo mode, sample data in the browser) | `deploy/demo.jsonc` |

- Domain registered with Cloudflare Registrar (Dec 16, 2026, auto-renew on) in the same Cloudflare account as the club site.
- Email: Cloudflare Email Routing forwards `hello@birdlinescoring.com` to Brian.
- Builds use the Node version in `.tool-versions`; keep it to one the Workers Builds image has.
- To redeploy by hand: Cloudflare dashboard → Workers → the worker → Deployments → Retry build, or push to `main`.
- Landing page screenshots in `apps/site/img` are real demo-mode captures in the Birdline theme; retake them when the app's look changes.

## Menu and messages

- Every page header (`Band` in `components/Brand.tsx`) and the front page has a **Menu** button (`components/AppMenu.tsx`): Birdline home, the leaderboard and Clubhouse TV of the event you're looking at (or "Find an event"), Score a station, Referee, Organizer console, Team practices. The current page is marked; Escape or a tap outside closes it.
- Save results and errors appear as messages pinned to the bottom of the screen (`lib/toast.tsx`), so they show wherever the person is on the page. Success messages close on their own after 4–10 seconds (longer text stays longer); errors stay until closed or replaced. Pages call `const setMsg = useNotify()` then `setMsg({ ok, text })`; `setMsg(null)` closes that page's messages. Keep inline boxes only for problems that replace the page (a page that couldn't load) or sit right next to the field they're about.
- e2e tests find messages with `getByRole('status')` / `getByRole('alert')` and `toContainText`, or `getByTestId('toast')`.

## Archive, Trash and delete forever

Events and practices share one design (a practice is an event with `kind = 'practice'`). Migration `20261216080000_archive_trash.sql`; app pieces in `lib/lifecycle.ts` and `components/Lifecycle.tsx`.

- **Archive** (`archive_event`): sets `archived_at` and locks the event. It leaves the organizer's / coach's list (a "Show archived" switch brings it back), pages are read-only (a disabled `fieldset.readonly-wrap`), and nobody can join, score, confirm or dispute (trigger `refuse_closed_event`). The public board keeps the final results; archived practices still count in season stats. An archived event can't be set back to Live (`archived_stays_locked`). `unarchive_event` puts it back on the list, still locked. Practices get an Unlock button because coaches have no status control.
- **Locked means locked**: since this change, a locked event refuses new scores, confirmations and disputes in the database (before, Locked was only a label). Setting it back to Live reopens scoring.
- **Trash** (`trash_event`): sets `deleted_at`; returns the purge date (30 days). The standings function sees `deleted_at` and removes the event's public files; `event_by_slug` stops answering, but the address stays held; deleted practices drop out of `members_practice_data`. `restore_event` undoes it and rebuilds the board.
- **Delete forever** (`purge_event(id, name)`): only from Trash, and the name must be typed (case and extra spaces ignored). Rows cascade; `request_event_file_cleanup` asks build-standings (`{event_id, purge: true}`) to remove `standings/<id>/` and `branding/<id>/`.
- **Nightly cleanup**: pg_cron job `purge-trashed-events` runs `purge_expired_events()` at 09:17 UTC (3:17 am Central) and removes anything in Trash for 30 days.
- Who: whoever can edit the event (`is_admin`): its organizers; for practices, the club's owners, organizers and coaches.
- The demo keeps its one event: "Delete forever" is refused there; everything else works in the browser.

## Shooters and squads after the import

Decided by Brian, Dec 17, 2026. Migration `20261217000000_roster.sql`; screens `admin/ShootersPanel.tsx` (new **Shooters** tab) and `admin/SquadsPanel.tsx`; rules and auto-squad in `admin/roster.ts` (unit-tested).

- **Shooters tab**: search; filters (everyone, not in a squad, not checked in, withdrawn); add a shooter (name, under-18, division, team (new teams are created), squad, registration ID, email, phone); edit; check-in box per shooter; Withdraw / Reinstate; Delete. Contact details are fetched only when editing (`shooter_contact`).
- **Rule: once any score is recorded for a shooter, they can't move to another squad (or out of one)** (`place_shooter`). They can't be deleted either, only **withdrawn** (`delete_shooter` refuses).
- **Withdrawn** (`shooters.withdrawn_at`): stays on every board at the bottom as **WD** with their scores, rank 0; no awards, no team score, no Lewis Class; not counted for "final". Left off the scorer's squad card (`squad_by_token`), station confirmation (`confirm_station`), printed squad cards and the TV top 10; new scores for them are refused (trigger).
- **Squads tab**: squad size per event (`events.squad_size`, default 4; over-size squads are flagged, not blocked); + Add a squad (next number); Renumber; Delete (refused once anything in it has scores; its shooters become unsquadded); ↑/↓ shooting order (`set_squad_order`); Move… to another squad or out; + Add a shooter from the unsquadded list.
- **Auto-squad** (`planAutoSquad`): teams are cut into chunks of at most the squad size, biggest first, each into the first squad with room for the whole chunk (open squads nobody has been scored in, then new squads); shooters with no team fill what's left. Shown as a confirm, saved with `apply_squad_plan`.
- **Check-in**: `shooters.checked_in_at` (`set_checked_in`).
- **Reprint reminders**: `squads.changed_at` moves when a card would print differently (members, order, number, a member's name/division/team/under-18/withdrawn); `events.cards_printed_at` is set after printing squad cards (`afterprint` → `mark_cards_printed`). The Squads tab lists changed squads with **Print changed cards** (`/print/squads?changed=1`).
- **Re-import** adds only new shooters: a row is skipped when its registration ID matches, or (with no ID) its first and last name match (case and extra spaces ignored). The import message reports how many were skipped.
- Demo mode follows the same rules; "has scores" comes from the demo scoring store in the browser.


## Each squad is a team (Dec 17, 2026)

`events.team_mode` sets how teams work, on the Event tab (changeable until anyone has a score):

| Mode | Use | Behaviour |
| --- | --- | --- |
| `squads` (default for new events) | Sponsor and fundraiser shoots | Every squad has a team (`squads.team_id`); shooters' team always follows their squad (triggers). Boards show "Orange Crush · Squad 3". |
| `separate` (existing events) | Club and school shoots | Teams and squads independent, as before. |
| `none` (practices always) | Individual only | No Teams tab on the board, no team awards on the TV. |

- Import in `squads` mode: the Team column decides the squad (same name, case-insensitive = same squad). One squad number with two team names is an error. A team bigger than the squad size still imports and is returned in `oversized`; the Squads tab shows "Needs correcting" and printed cards warn.
- Squads with no team name get a random unused name from `squad_team_names()` (30 family-friendly clay names; the list in `apps/web/src/admin/teamNames.ts` must match, a unit test checks). After the list runs out: "Squad N".
- `set_team_mode` switching to `squads` names each squad after the team most of its shooters are on; `rename_squad_team` renames (40 chars, unique). Renaming marks the card for reprint.
- Deleting a squad deletes its team when nothing else uses it.

## Side games (Dec 17, 2026)

Optional games beside an event or practice: flurry, long bird, knockout, chips and custom games (decisions: project doc `claude/side-games-design.md`). They never touch High Overall, divisions, teams or Lewis Class.

- **Kinds** (`side_games.kind`): `count` (targets broken per try; best try counts; individuals, groups or either; optional targets per try), `distance` (long bird: yards of a break, null = lost; farthest break wins; `distance_rule` measured/step_back is a placeholder until the club settles how distance is decided), `elimination` (knockout, chips: rounds; scorer marks strikes, out at `strikes`; each round is its own result; undo via `side_game_rounds.log`).
- **Players**: registered shooter (by id, or typed name matching a registered shooter), walk-up (first/last), or group (name + member names). One row per person/group per game; re-entries are more tries.
- **Privacy**: tables have RLS on and no policies; everything goes through functions. `side_games_state(event)` is for event staff (volunteers, organizers; coaches at practice) and includes money (`side_game_payments`) and try counts only for organizers. `side_games_board(event)` (service role only) feeds `standings.json.sideGames` with no money and no tries.
- **Practice stats**: `side_game_member_stats()` returns elimination rounds won/played per club member per practice of one club (`p_team`; its coaches: everyone; parents: their own). Shown on the coach's practice page ("This practice" / "Season").
- **App**: `src/side/` (API, Supabase and demo implementations, `SideGamesPanel`). Organizer console tab "Side games", coach practice page, volunteers at `/score/side`, board tab "Side games", TV "Side games" leaders. Core ranking: `packages/core/src/sideGames.ts` (`buildSideGames`).
- **Tests**: `supabase/tests/side_games_test.sql`, `packages/core/test/sideGames.test.ts`, `apps/web/test/sideGames.test.ts`, `apps/web/e2e/side-games.spec.ts`.

## Clubhouse TV carousel (Dec 17, 2026)

The TV keeps **High Overall · Top 10** fixed on the left. The right side rotates one panel at a time every 12 seconds (`TV_SLIDE_SECONDS`; `?tvSeconds=N` to change it), so nothing needs scrolling: division leaders (6 per page, top 3 each), results per game (multi-game events), team awards (8 per page), Lewis Class groups, and each side game. Dots at the bottom show the position and a progress bar. Refreshes keep the current panel; the timer restarts only when the panel changes. Panels are planned in `apps/web/src/board/tvSlides.ts` (unit-tested).

## Accounts and organizations (Dec 17, 2026)

Birdline is **invite only**. Nobody gets organizer access just by signing up.

- **Organizations** own events. Roles: `owner` (everything, incl. people and roles), `organizer` (create and run events), `coach`. Every organization keeps at least one owner. Poth Shooting Sports is the organization `poth`.
- **Invites** (`invites` table, 14-day expiry) are links: `/invite/<id>`. The person signs in with the invited email address (verified) to accept. An invite with no `org_id` creates a new organization and makes the person its owner; only the Birdline admin (`platform_admins`) can send those, from `/birdline-admin`.
- **Sign-in**: Google, email link, or password. `/account` has name, email change, set/change password, connect Google, sign out everywhere, and delete account. Forgot password sends a link to `/account/password`.
- **Delete account** (`delete_my_account`): removes sign-in and memberships; events and scores stay. Refused while you're the only owner of an organization that has other people or events, or the only Birdline admin.
- **Suspend** (Birdline admin): an account (`banned_until = infinity`, sessions deleted; role checks refuse it) or a whole organization (`suspended_at`; its roles stop working, public boards stay).
- **Terms** `/terms` and **Privacy** `/privacy` are plain-language drafts (effective Dec 17, 2026). Have a lawyer review before open sign-ups or charging.
- Supabase's built-in mailer only delivers to the project team, so until custom SMTP is set up, share invite links by copying them; email links and password resets reach only team addresses.
- Migrations: `20261218000000_organizations.sql`, `20261218010000_accounts.sql`. Tests: `supabase/tests/organizations_test.sql`, `e2e/accounts.spec.ts`.
- **Adults only (Dec 17, 2026):** no one under 18 may open an account. Every named account must confirm "I'm 18 or older" once (`confirm_adult`, stored in `adult_confirmations`; no birth date is asked or kept). Until then every role check refuses it (`account_blocked()`), `accept_invite` refuses, and `claim_club_access` links nothing (returns `adult: false`). "I'm under 18" deletes the account. Volunteer scorers use anonymous sign-ins and aren't affected. Demo: add `?adultCheck=1` to see the step. Migration `20261218020000_adults_only.sql`.

## Clubs: practices, roster and look per organization (Dec 18, 2026)

Migration `20261219000000_clubs.sql`. Tests: `supabase/tests/two_clubs_test.sql` (one club can't see or change another), `e2e/clubs.spec.ts`.

- **Addresses.** A club's pages live under `/t/<slug>/coach` (`organizations.slug`); `/t/poth` goes there. `/coach` and older bookmarks (`/coach/roster`, `/coach/p/<id>`) move on to the person's club after sign-in, or ask which one when they coach several. Pages get the club from `useClub()` (`practice/clubScope.tsx`).
- **Look.** `organizations.branding`, same fields as an event's look. Owners set it on the **Look** tab (`set_org_look`; logos go in the `branding` bucket under the organization's id). `team_look(slug)` is public and returns only name, slug and look, so `/t/<slug>` shows the club before sign-in. Plain `/coach` stays Birdline until sign-in.
- **Scoping.** `club_members.org_id` is required, practices must have an organization, and parents and notes follow their roster member. Row rules use `my_coach_orgs()`. Triggers stop a roster member or event moving to another organization, an event turning into a practice (or back), and a shooter or note pointing at another club's roster member.
- **Running an event or practice comes only from the organization.** Whoever creates an event, and a coach the first time they score a practice, gets an admin `staff` row so scores carry their name. `has_role` ignores those rows for anything that belongs to an organization, so removing or demoting someone takes effect at once. Scorer and referee rows (event code and PIN) work as before.
- **Removed:** `club_staff`, `club_invites`, `club_settings`, `is_coach()`, `is_board()`, `set_club_invite()` and `organizations.legacy_club`. The migration moves their contents first.

## Results feed (Dec 18, 2026)

A club's finished events as one small public file, for the club's own website. Migration `20261219010000_results_feed.sql`; format and rules in `packages/core/src/resultsFeed.ts`.

- **Address:** `<supabase url>/storage/v1/object/public/standings/clubs/<slug>/results.json` (readable from any site, cached 60 seconds). It exists once the club first publishes an event.
- **What's in it:** per event, newest first, at most 20: name, date, venue, targets, number of shooters, leaderboard link, High Overall, each division's winner, and the top team. First place only; `names` has more than one when it's tied. Names follow the event's name format. Never contact details or ages.
- **When an event is in it:** `events.publish_results` is on ("Show winners on our website", Event tab, off by default; decided by Brian), the event is locked (archiving locks too), and it isn't in Trash. Practices never are.
- **How it's written:** a trigger on `events` asks `build-standings` to build the event, which then rewrites the feed; when an event leaves the feed, only the feed is rewritten (`{org_id}`). The build function links to `APP_URL` (default https://app.birdlinescoring.com).
- **Ties:** with the shoot-off tie-break, Birdline doesn't record who won a shoot-off, so a tie for first stays a tie in the feed.
- **Changing the format:** adding fields is fine. Changing or removing one needs a new `version`; the Poth site ignores versions it doesn't know.
- **Tests:** `packages/core/test/resultsFeed.test.ts`, `supabase/tests/results_feed_test.sql`, `apps/web/e2e/website-results.spec.ts`.

## Shoot report (Dec 18, 2026)

Organizer console → **Report** tab. A report on each event for its organizers (decided by Brian: organizers only, events only, in the app with print/PDF and spreadsheet downloads, no email). Before the event is locked it says "So far"; locking makes it final, and the Event tab then links to it.

- **What's in it:** turnout (registered, shot, didn't finish, no-shows, withdrawn), winners, each game and division, every station's share of targets broken with its hardest target and time per squad, hardest and easiest targets, singles and pairs, first and last target, squad times, disputes, corrections, who scored how much, side games with winners and **money taken in**, and the club's last six locked events before it.
- **Where the numbers come from:** `event_report(event)` (migration `20261223000000_event_report.sql`) returns the raw records to owners and organizers only: no contact details, ages or under-18 flag. `apps/web/src/report/report.ts` works out the numbers with the same core scoring code as the boards. If `build-standings` changes how it feeds `buildStandings`, change `toStandings()` there too. Nothing is stored: reopening and locking again refreshes it. `events.locked_at` records when.
- **Earlier shoots** are read from their public `standings.json`; one without a file shows "—".
- **Averages** count shooters who finished, on High Overall targets. Target percentages count everyone's scored targets except withdrawn shooters'; in a re-entry game, only the round that counts.
- **Times** use the phones' clocks (never later than the server's), leave out corrections, and show in the reader's time zone.
- **Money** is what was recorded with each side game. Prizes and costs aren't recorded.
- **Downloads:** scores (a row per shooter, a column per game and station) and side game payments, as CSV. Names starting with `=`, `+`, `-` or `@` get an apostrophe so a spreadsheet doesn't run them.
- **Demo:** shows a sample shoot until something is scored in that browser.
- **Tests:** `apps/web/test/report.test.ts`, `supabase/tests/zz_event_report_test.sql`, `apps/web/e2e/report.spec.ts`.
