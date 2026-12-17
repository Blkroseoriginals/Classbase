# ClassBase

All-in-one platform for teachers: marketing site, Teacher Hub and Student Hub.

## Layout

- `public/` – everything that gets served
  - `index.html`, `features.html`, `students.html`, `games.html`, `pricing.html`, `signup.html`, `login.html` – marketing site
  - `teacher/` – Teacher Hub prototype (served at `/teacher/`)
  - `student/` – Student Hub prototype (served at `/student/`)
  - `assets/` – shared CSS, JS, fonts and favicon
- `wrangler.jsonc` – Cloudflare Workers config (static assets only for now)
- `scripts/sync-hubs.sh` – drop in new versions of the hub prototypes

## Preview mode

Accounts and billing are not built yet. Log in and Sign up accept any details and open the hub prototypes.

## Deploy

Pushing to `main` deploys through Cloudflare Workers Builds once the repo is connected in the Cloudflare dashboard. Manual deploy: `npx wrangler deploy`.
