# Birdline (repo: clay_scoring)

Live clay target scoring: digital station scoring and live leaderboards, first built for **Slayin' Clays**, the annual sporting clays fundraiser for the Poth FFA and Poth Shooting Sports booster clubs.

- Site: https://birdlinescoring.com · App: https://app.birdlinescoring.com · Demo: https://demo.birdlinescoring.com (hosting details in `docs/DEVELOPMENT.md`)

Volunteers at each station tap HIT or MISS on their own phones. Scores save on the phone first, sync when there's signal, and feed live leaderboards (overall, divisions, teams, personal scorecards and a clubhouse TV) that run entirely on Supabase's free tier.

- Spec: https://claude.ai/artifact/FH2Fd9rmaAxozLnFQy6iUL
- Booster club proposal: `docs/` (PDF shared separately)

## Layout

| Path | What it is |
| --- | --- |
| `packages/core` | Pure TypeScript scoring rules: effective scores, totals, rankings, countback, Lewis Class, minor display names, standings file builder. Shared by the app and the standings publisher. |
| `apps/web` | React + TypeScript + Vite app: scorer PWA (`/score`), leaderboards (`/e/<event>/board`, `/e/<event>/me/<squad>`), TV view (`/e/<event>/tv`), referee queue (`/referee`), organizer console with registration import and printable QR cards (`/admin`), and the coaches' practice tracker (`/coach`). |
| `packages/core/src/branding.ts` | Event themes and branding (validated; shared by the app and the standings publisher). |
| `apps/site` | Birdline landing page (static, no build). |
| `deploy/` | Cloudflare Workers configs for the site, the hosted app and the demo. |
| `supabase/` | Database migrations, row-level security, RPCs, seed data, and the `build-standings` Edge Function. |

## Key rules (enforced in code and tests)

- **Only independent scorers' records count.** Shadow (squad-entered) and practice scores never count.
- **The score log is append-only.** Every tap has a client-generated UUID, so a tap re-sent after a dropped connection is stored once. Corrections are new records that supersede the old one.
- **Clearing scores keeps the setup.** Organizers can wipe scores, confirmations and disputes after a practice run; taps from before the clear are refused, so an offline phone can't bring them back.
- **Turn order is an event setting.** One shooter at a time, or two shooters alternating on each pair or single. Either way each target is stored against its shooter, so boards, referees and disputes work the same.
- **Team practices score every target too.** Coaches run practices with any number of rounds (trap, skeet, sporting, 5-Stand, FITASC and their variants), with optional miss tags. The Poth Shooting Sports team site's members area reads the results; parents see only their own shooter.
- **Shooters appear by first and last name on every view, minors included** (club decision, December 2026).
- **Free tier.** Public screens poll cached standings files; only staff consoles use realtime connections.

## Getting started

Requirements: Node 20+, pnpm 9+, and (for the database) the Supabase CLI with Docker.

```bash
# one-time setup on a Mac
brew install node        # or with asdf: asdf install (reads .tool-versions)
npm install -g pnpm      # or: brew install pnpm

pnpm install
pnpm test          # core rules + app tests
pnpm typecheck
pnpm dev           # web app at http://localhost:5173
```

Local database:

```bash
npx supabase start             # local Postgres + auth + storage
npx supabase db reset          # apply migrations and seed data
```

See `docs/DEVELOPMENT.md` for details.
