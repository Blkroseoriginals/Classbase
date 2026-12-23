# Omnichalk

All-in-one platform for teachers: marketing site, Teacher Hub and Student Hub.

## Layout

- `public/` – everything that gets served
  - `index.html`, `features.html`, `students.html`, `games.html`, `pricing.html`, `signup.html`, `login.html` – marketing site
  - `teacher/` – Teacher Hub prototype (served at `/teacher/`)
  - `student/` – Student Hub prototype (served at `/student/`)
  - `setup/` – teacher setup wizard after Sign up (served at `/setup/`); saves to the teacher's account (or localStorage in preview) and opens `/teacher/`
  - `sub/` – the view-only page a substitute opens from their one-day link (served at `/sub/`)
  - `reset.html` – set a new password from the reset email
  - `assets/` – shared CSS, JS, fonts and favicon; `cb.js` is the accounts and data layer, `vendor/` holds the Supabase client
- `src/worker.js` – serves `/config.js` (Supabase URL and publishable key from Cloudflare variables) and the static site
- `supabase/` – database migration (tables, row-level security, sign-in functions) and tests
- `src/google.js` – `/api/google/*`, the Classroom, Drive and Calendar connections (see `docs/google-workspace.md`)
- `docs/accounts.md` – how accounts work and how to turn them on
- `wrangler.jsonc` – Cloudflare Workers config
- `scripts/sync-hubs.sh` – drop in new versions of the hub prototypes

## Accounts

Teacher and student accounts run on Supabase. See [docs/accounts.md](docs/accounts.md) for the setup steps.

Until `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are set in Cloudflare, the site runs in preview mode: Sign up accepts any details and opens the setup wizard, Log in opens the hubs directly, and the hubs use sample data. Billing is not built yet.

Database tests: `scripts/test-db.sh` (needs local PostgreSQL binaries).

## Deploy

Pushing to `main` deploys through Cloudflare Workers Builds. This needs the "Cloudflare Workers and Pages" GitHub App to have access to this repository (GitHub > Settings > Applications > Repository access); without it, pushes don't start builds, though manual builds from Cloudflare may still work. Manual deploy: `npx wrangler deploy`.
