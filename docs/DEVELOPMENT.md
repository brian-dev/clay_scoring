# Development guide

## Try it with no backend (demo mode)

```bash
pnpm install
pnpm dev            # http://localhost:5173
```

With no Supabase settings, the app runs entirely in the browser with made-up data:

- **Scoring:** open `/score`, event code `SLAYIN`, scorer PIN `1234` (referee `5678`). Type station codes `station-1`…`station-5` and squad codes `squad-1`, `squad-2`, `squad-3` or `squad-practice`.
- **Boards:** `/board`, `/tv` and `/me/squad-4` show a simulated shoot running on the real clock: about every 3 seconds two squads finish a station, a full shoot takes about 2 minutes, the final results hold for 30 seconds, then it starts over. Demo boards check for changes every second. Every screen shows the same moment. Squads mix divisions and teams, so each update moves several divisions and teams.
- **Faster previews:** add `?demoSpeed=10` to run the shoot 10× faster, and on the TV `&demoInterval=2000` to refresh every 2 seconds (demo mode only).
- **Organizers:** `/admin` opens the demo event: settings, stations, divisions, registration import (paste a CSV), squads, and printable squad cards and station signs.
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

Rebuild standings manually while developing (the database only calls the function when its URL is configured):

```bash
npx supabase functions serve build-standings --env-file supabase/.env.local   # STANDINGS_SECRET=...
curl -X POST http://127.0.0.1:54321/functions/v1/build-standings \
  -H "x-standings-secret: $STANDINGS_SECRET" -H 'content-type: application/json' \
  -d '{"event_id":"00000000-0000-4000-8000-000000000001"}'
```

## Event setup (organizers)

1. Create an organizer account at `/admin` and create the event (name, event code, scorer and referee PINs). Under **Scoring rules**, pick the **turn order at each station**: *one shooter at a time* (each shooter shoots the whole station) or *two shooters alternate* (shooters 1 & 2, 3 & 4… in each squad's shooting order take turns on each pair or single; an odd shooter out shoots alone). Set the shooting order in the registration CSV so partners are next to each other.
2. **Stations:** add each station with its target count and presentation (pairs need an even count).
3. **Divisions:** one click adds the 2026 divisions (Adult, Intermediate 13–18, Junior 12 & under, each male and female).
4. **Registration:** export the sign-up list as CSV and paste or upload it. Columns are matched automatically; with Age + Gender columns, divisions are assigned for you. Nothing is saved if any row has an error. Minors are always shown as "First L.".
5. **Clearing a practice run:** Event tab → **Clear scores** (type the event code to confirm). Removes every score, station confirmation and dispute and empties the leaderboards; stations, divisions, shooters, teams and squads stay. Each clear starts a new scoring round: phones pick it up with the next squad card they scan, and taps still queued on a phone from before the clear are dropped instead of counting. Not allowed while results are locked.
6. **Squads & printing:** assign start stations, add the practice squad, then print squad cards (4 per page) and station signs (1 per page) with the browser's Print → Save as PDF.

## How the pieces fit

- **All scoring writes go through database functions** (`record_taps`, `confirm_station`, `raise_dispute`, `resolve_dispute`). They validate everything and are the only write path; row-level security blocks direct writes.
- **Taps are append-only** with client-generated UUIDs. Re-sends are harmless; corrections supersede earlier records.
- **The phone saves first.** `apps/web/src/lib/outbox.ts` stores every tap, confirmation and dispute in IndexedDB; `sync.ts` sends them in order and backs off when there's no signal.
- **Public boards never query the database.** `build-standings` writes JSON files to the public `standings` bucket after each confirmation or dispute (at most once every 10 seconds), and the boards poll those files. Only staff screens would ever use realtime connections. This keeps us inside the Supabase free tier.
- **Edit scoring rules in `packages/core` only**, then run `node scripts/sync-core.mjs` to refresh the Edge Function's copy.

## Deploying (summary)

1. Create a free Supabase project. Enable **Anonymous sign-ins** (Authentication > Providers).
2. `npx supabase link` then `npx supabase db push` to apply the migration.
3. Deploy the function: `npx supabase functions deploy build-standings --no-verify-jwt` and set its secret: `npx supabase secrets set STANDINGS_SECRET=<random>`.
4. Enable the `pg_net` extension, then tell the database where the function is:
   ```sql
   insert into private.settings (key, value) values
     ('standings_function_url', 'https://<project>.supabase.co/functions/v1/build-standings'),
     ('standings_function_secret', '<same random secret>');
   ```
5. Host `apps/web/dist` on any static host with a single-page-app fallback to `index.html` (Cloudflare Pages, Netlify or GitHub Pages), with the `VITE_*` variables set at build time.
6. **Free tier:** projects pause after a week without activity. Resume the project a week before the pilot and the event.
