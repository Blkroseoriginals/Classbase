# Google Workspace connections

Teachers connect Google Classroom, Drive and Calendar in **Teacher Hub → Google Workspace**. Each service connects and disconnects on its own, and can use a different Google account.

| Service | What teachers can do | Google permissions |
| --- | --- | --- |
| Classroom | Import a class roster, then check for new students later. Copies names only and never removes anyone. | `classroom.courses.readonly`, `classroom.rosters.readonly` |
| Drive | Save a class gradebook as a Google Sheet in an "Omnichalk" folder. | `drive.file` (only files Omnichalk made) |
| Calendar | See the next two weeks, and send upcoming due dates to an "Omnichalk due dates" calendar. Sending again updates the same events. | `calendar.events.owned.readonly`, `calendar.app.created` |

## How it works

- `public/assets/google-workspace.js` draws the tab. `src/google.js` (the Worker, `/api/google/*`) talks to Google.
- Google's refresh tokens are encrypted by the Worker (AES-GCM, key derived from the client secret) and stored in `google_connections`. Only the teacher's own login can read their rows; the owner console can't. The tokens never reach the browser unencrypted.
- The Worker reads the database as the signed-in teacher, so there is no service_role key.
- Disconnecting deletes the stored token. Google can only revoke all of an account's permissions together, so the revoke happens when that account's last connection is removed.
- Changing the Google client secret makes every teacher reconnect.

## Turning it on

1. Run `supabase/migrations/20261222000000_google_connections.sql`.
2. In Google Cloud, enable the **Google Classroom API**, **Google Drive API** and **Google Calendar API**.
3. On the existing OAuth client, add these **Authorized redirect URIs**: `https://omnichalk.com/api/google/callback` and `https://www.omnichalk.com/api/google/callback`.
4. Under **Data access**, add the five permissions in the table above.
5. In Cloudflare (**Workers & Pages → classbase → Settings → Variables and Secrets**) add `GOOGLE_CLIENT_SECRET` as type **Secret**. The client ID is already in `wrangler.jsonc`. Never commit the secret.

Until step 5 is done, the tab says "Coming soon" and the Connect buttons are off.

## Opening it to every teacher

The Google app is published (In production) with verified branding, so any Google account can connect Classroom and Drive. Reading calendar events is a sensitive permission: until Google approves it (a reason and a YouTube demo video, sent from Google Auth Platform > Verification Center), teachers may see an "unverified app" warning when connecting Calendar, and at most 100 people can. School Google admins may also have to approve Omnichalk for their district.

## Testing

`node --test` runs the Worker against a stand-in Google and database.
