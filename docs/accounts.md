# Accounts on Supabase

Omnichalk accounts run on Supabase (Postgres + Auth). This document covers how they work and how to turn them on.

Until the two Supabase settings are added in Cloudflare, the site stays in preview mode with sample data, exactly as before. The claude.ai artifact previews always stay in preview mode.

## What works

| Area | What it does |
| --- | --- |
| Teacher sign-up | `/signup.html` creates an account with email and password, or with Google. Every new teacher starts a 30-day free trial with no card. |
| Teacher log in | `/login.html` with email and password or Google, plus Forgot password (email link to `/reset.html`). |
| Setup wizard | `/setup/` needs a signed-in teacher, pre-fills their name, saves progress on the device, and on Finish saves profile, classes (with class codes), students, tabs and grading settings to the database in one transaction. Running it again updates classes with the same code instead of duplicating them. |
| Teacher Hub, live tabs | Today, Course Planner (assignments on their due dates, grouped into sections; saved ones stay hidden from students until they have a date), Assignment Submissions (read and grade work), Roster, Grades, Praises / Demerits, Gamification (rank ladder), My tabs and Plan & billing read and write the teacher's real data. Other tabs still show sample data under a "Sample data" banner. |
| Roster | Add students by pasting names. **Login cards** makes 4-digit PINs and shows them once for printing; **New PIN** resets one student. PINs are stored only as bcrypt hashes. |
| Gradebook | New assignment (title, category, points, due date). Type a score, `M` for missing or `L` for late; each change saves. Grades use the class's category weights. |
| Points | Praise / demerit buttons write `behavior_events`; totals and ranks are calculated from them. |
| Student log in | `/login.html` → I'm a student: class code, first name (plus last initial if two students share a name) and PIN. Five wrong PINs lock that student for 15 minutes; 40 failed tries on one class code in 10 minutes pause that code briefly. Sessions last 12 hours and end when the tab closes. |
| Student Hub | Home and Classwork show the student's real assignments, scores, grade and points. Classwork opens with the weekly planner: published assignments on their due dates, with directions, files and anything not turned in. It checks for changes every minute. Active Classroom in the Teacher Hub shows the same week. Other tabs are sample pages. |
| Hall Pass | Students ask from the Student Hub; a pop-up on every Teacher Hub tab approves or denies. Time away runs from Approve to the student's **I'm back** (or the teacher's **Mark back**), on the database clock. Unanswered requests end after an hour; a pass still open after 12 hours is logged as "Didn't sign back in" with no time. Hiding the tab in My tabs turns requests off. Hubs check for changes every few seconds. |
| Substitutes | **Sub Plans** saves the teacher's plan. **Subs** makes a private link for one sub and one date and keeps the notes subs leave. The sub opens `/sub/#<token>` with no account and sees the shared classes' plans, schedule, seating chart, roster and assignments. Grades and points are off unless the teacher ticks them for that sub. |
| Trial | The sidebar and Plan & billing show days left. When the trial ends without a plan, the teacher can still read everything but can't save changes, and student sign-in pauses. Nothing is deleted. |
| Owner | `teachers.role = 'owner'` can read and write every row. `/assets/admin-guard.js` sends anyone else away from `/admin/`. |

## How it's built

- `supabase/migrations/20261217000000_accounts.sql` is the whole database: tables, row-level security, triggers and functions.
- `src/worker.js` serves `/config.js` with the Supabase URL and publishable key from Cloudflare variables. It refuses to serve a secret key.
- `public/assets/vendor/supabase-2.120.1.js` is the Supabase client, self-hosted so school filters that block CDNs don't break sign-in.
- `public/assets/cb.js` is the data layer every page uses (`window.CB`). `public/assets/auth-pages.js` runs the sign-up, log-in and reset forms.
- The Teacher and Student Hubs now run as `<script type="module">` so they can wait for the account data before drawing.

### Tables

`teachers` (one per auth user, same id), `teacher_admin_notes` (owner only), `hub_settings`, `rank_levels`, `classes`, `students`, `enrollments`, `grade_categories`, `course_sections`, `assignments`, `submissions`, `behavior_skills`, `behavior_events`, `hall_passes`, `student_sessions`, `student_sign_in_failures`, `audit_log`, and the view `student_points`.

The admin console's billing, invoice, support and email tables (see `docs/admin-console.md` on the admin console branch) are not in this migration. They should come as a second migration that builds on `teachers.role`, `teachers.status` and `public.is_owner()`.

### Access rules (row-level security)

- A teacher reads and writes only rows that belong to them (`teacher_id = auth.uid()`, directly or through their classes).
- Writes also need `teacher_can_write()`: trial not ended, or status active, comped or past due.
- `role`, `status`, `plan`, `trial_ends_at` and the other billing columns can only be changed by the owner or the server (trigger `protect_teacher_columns`).
- Students have no Supabase Auth account. `student_sign_in()` checks the PIN and returns a random token; the page sends it as the `x-student-token` header and `current_student_id()` turns it into a student id for the policies. Students can read only their own row, their classes, published assignments, their own submissions and points, and their teacher's rank ladder. The only thing they can write is their own hall pass, through `student_hall_request()`, `student_hall_cancel()` and `student_hall_return()`; turning work in will also go through a function.
- `students.pin_hash` and the lockout columns aren't granted to API roles at all, so no query can read them.
- Owner notes are in a separate table only the owner can read.

- Subs have no account and no table access. `sub_view(token)` returns only the classes on their pass, from midnight to midnight on its date in the teacher's time zone, and `sub_save_note(token, notes)` writes only that pass's note. Only a hash of the token is stored. Turning a link off, or the teacher's account being paused, stops it at once. `sub_passes` and `sub_plans` are private to the teacher; the owner role can't read them.

### Privacy choices

- Students: first name, last name, a color, and a hashed PIN. No email or birthday. A cover picture and a profile photo are optional; a profile photo shows only after the teacher approves it, and only the student and their teacher can read either one.
- Students sign in without an email or a Supabase Auth user, which also avoids Auth's per-IP sign-up limits on school networks where a whole class shares one IP address.
- Deleting a student, class or teacher deletes their data with it (`on delete cascade`).
- Hall passes: a destination from a fixed list and times, never a typed reason. Only the class's teacher can read them, not the owner role.
- Resetting PINs writes to `audit_log`.

## Turning it on (Tyler)

1. **Create the Supabase project.** At [supabase.com](https://supabase.com), create a project named Omnichalk in a **US region**. Save the database password in your password manager.
2. **Run the database script.** In the project, open **SQL Editor → New query**, paste all of `supabase/migrations/20261217000000_accounts.sql`, and press **Run**. It should finish with "Success. No rows returned".
3. **Set the sign-in addresses.** In **Authentication → URL Configuration**, set Site URL to `https://omnichalk.com` and add `https://omnichalk.com/**`, `https://www.omnichalk.com/**` and `https://classbase.empty-night-c7a7.workers.dev/**` under Redirect URLs.
4. **Email sign-in.** In **Authentication → Sign In / Providers → Email**, keep it on, keep **Confirm email** on, and set the minimum password length to 8.
5. **Connect Cloudflare.** In Supabase, open **Project Settings → API Keys** and copy the **Project URL** and the **publishable** key (starts with `sb_publishable_`). Never copy the secret or service_role key. In Cloudflare, open **Workers & Pages → classbase → Settings → Variables and Secrets** and add two text variables: `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Then redeploy (Deployments → Retry, or any push).
6. **Make yourself the owner.** Sign up on the site with your own email, then run this in the SQL Editor with your email:
   ```sql
   update public.teachers set role = 'owner', status = 'comped' where email = 'you@example.com';
   ```
7. **Google sign-in (optional, can wait).** In Google Cloud Console, create an OAuth client (type Web application) with the redirect URI shown in Supabase under **Authentication → Sign In / Providers → Google**, then paste the client ID and secret into that Supabase page. Until this is done, the Google buttons show an error and email sign-in still works.
8. **Before real teachers sign up:**
   - Set up custom SMTP (**Authentication → Emails → SMTP Settings**) with a sending service such as Resend. Supabase's built-in email only sends a few messages an hour and is meant for testing.
   - Sign Supabase's data processing agreement (in the dashboard under the organization's legal documents) for the district privacy reviews.
   - Optional: turn on pg_cron and schedule the two jobs at the bottom of the migration.
9. **Security headers.** The Content Security Policy in `public/_headers` (security headers PR) allows `https://*.supabase.co` and `wss://*.supabase.co` in `connect-src`. If the API later moves to a custom domain such as `api.omnichalk.com`, add that domain there too.

## Testing

`scripts/test-db.sh` creates a throwaway local Postgres, applies the migration on a stand-in auth schema and runs `supabase/tests/accounts_test.sql`, which checks teacher isolation, student sign-in, PIN lockout, trial-ended read-only mode, the owner role and the protected billing columns. The expected value for each check is in brackets on its label.

The full flow (sign up → setup wizard → hub → login cards → gradebook → points → student sign-in → Student Hub) was also run in a browser against a local Supabase Auth and PostgREST.

## Next steps

- Wire the remaining hub tabs (feed, warm-ups, games, seating) to tables.
- Student turn-in through a `student_submit()` function.
- Hide Student Hub tabs the teacher turned off.
- Stripe checkout and webhooks that set `teachers.status`.
- Connect `/admin/` to the database and add the admin console's tables.
- Export a class and delete a class or student from the hub, with a deletion receipt.

## View as Student

The button on Student View opens `/student/?as=<student>&class=<class>`. `view_as_student()` checks that the student is in one of the signed-in teacher's classes, then returns what the student's own functions return. It uses a session that is deleted before the call ends and never sends its token, so the page is read-only. Needs `20261223050000_view_as_student.sql`.
