# ClassBase

All-in-one platform for teachers: marketing site, Teacher Hub and Student Hub.

## Layout

- `public/` – everything that gets served
  - `index.html`, `features.html`, `students.html`, `games.html`, `pricing.html`, `signup.html`, `login.html` – marketing site
  - `teacher/` – Teacher Hub prototype (served at `/teacher/`)
  - `student/` – Student Hub prototype (served at `/student/`)
  - `admin/` – owner console prototype (served at `/admin/`): customers, hub setup per teacher, billing actions, support inbox, email, announcements, chat bot, schools. See `docs/admin-console.md`
  - `setup/` – teacher setup wizard after Sign up (served at `/setup/`); saves to localStorage and opens `/teacher/`
  - `assets/` – shared CSS, JS, fonts and favicon; `support-chat.js` is the help chat box and announcement banner loaded by the Teacher Hub
- `wrangler.jsonc` – Cloudflare Workers config (static assets only for now)
- `scripts/sync-hubs.sh` – drop in new versions of the hub prototypes (keeps the chat box script tag in the Teacher Hub)
- `docs/admin-console.md` – admin console features, data model additions and backend needs

## Preview mode

Accounts and billing are not built yet. Sign up accepts any details and opens the setup wizard, which then opens the Teacher Hub. Log in opens the Teacher or Student Hub directly.

## Deploy

Pushing to `main` deploys through Cloudflare Workers Builds once the repo is connected in the Cloudflare dashboard. Manual deploy: `npx wrangler deploy`.
