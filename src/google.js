// /api/google/*: lets a teacher connect Google Classroom, Drive and Calendar.
//
// Needs two values in Cloudflare (Workers & Pages > classbase > Settings > Variables and Secrets):
//   GOOGLE_CLIENT_ID      the OAuth client's ID (text; can also live in wrangler.jsonc)
//   GOOGLE_CLIENT_SECRET  the OAuth client's secret (type: Secret)
// The OAuth client needs https://omnichalk.com/api/google/callback (and the www one)
// under Authorized redirect URIs. See docs/google-workspace.md.
//
// Every call except the callback carries the teacher's Supabase access token. The
// Worker talks to the database as that teacher, so row-level security applies and no
// service_role key is needed. Google refresh tokens are encrypted before they are stored.

export const SERVICES = {
  classroom: [
    'https://www.googleapis.com/auth/classroom.courses.readonly',
    'https://www.googleapis.com/auth/classroom.rosters.readonly',
  ],
  // drive.file: only files Omnichalk itself creates. It can't see the rest of the Drive.
  drive: ['https://www.googleapis.com/auth/drive.file'],
  calendar: [
    'https://www.googleapis.com/auth/calendar.events.owned.readonly',
    'https://www.googleapis.com/auth/calendar.app.created',
  ],
};
const NAMES = { classroom: 'Google Classroom', drive: 'Google Drive', calendar: 'Google Calendar' };
const HOSTS = ['omnichalk.com', 'www.omnichalk.com', 'localhost', '127.0.0.1'];
const CALLBACK = '/api/google/callback';
const STATE_MINUTES = 15;
const MAX_BODY = 1_000_000;
const MAX_FILE = 10 * 1024 * 1024;

class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});

// ------------------------------------------------------------------- crypto

const enc = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

// Both keys come from the client secret. Changing the secret means teachers reconnect.
async function deriveKey(env, info, algorithm, usages) {
  const base = await crypto.subtle.importKey('raw', enc.encode(env.GOOGLE_CLIENT_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('omnichalk-google'), info: enc.encode(info) }, base, algorithm, false, usages);
}
const tokenKey = (env) => deriveKey(env, 'refresh-token', { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']);
const stateKey = (env) => deriveKey(env, 'oauth-state', { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign', 'verify']);

async function encryptToken(env, uid, service, token) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(`${uid}:${service}`) }, await tokenKey(env), enc.encode(token));
  return `${b64(iv)}.${b64(data)}`;
}

async function decryptToken(env, uid, service, cipher) {
  try {
    const [iv, data] = cipher.split('.').map(unb64);
    const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(`${uid}:${service}`) }, await tokenKey(env), data);
    return new TextDecoder().decode(out);
  } catch {
    throw reconnect(service);
  }
}

// The state ties Google's answer to the teacher who started, so nobody can slip
// their own Google account into someone else's hub.
async function signState(env, uid, service) {
  const body = b64(enc.encode(JSON.stringify({ uid, service, exp: Date.now() + STATE_MINUTES * 60_000 })));
  return `${body}.${b64(await crypto.subtle.sign('HMAC', await stateKey(env), enc.encode(body)))}`;
}

async function readState(env, uid, state) {
  let s = null;
  try {
    const [body, sig] = String(state).split('.');
    if (await crypto.subtle.verify('HMAC', await stateKey(env), unb64(sig), enc.encode(body))) {
      s = JSON.parse(new TextDecoder().decode(unb64(body)));
    }
  } catch { /* handled below */ }
  if (!s || s.uid !== uid || s.exp < Date.now() || !SERVICES[s.service]) {
    throw new ApiError(400, 'That Google sign-in expired. Try connecting again.', 'state');
  }
  return s.service;
}

// ----------------------------------------------------------------- database

function supabase(env, jwt) {
  const base = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const headers = { apikey: env.SUPABASE_PUBLISHABLE_KEY, authorization: `Bearer ${jwt}`, 'content-type': 'application/json' };
  const call = async (method, path, body, prefer) => {
    const r = await fetch(base + path, { method, headers: { ...headers, ...(prefer ? { prefer } : {}) }, body: body && JSON.stringify(body) });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      if (e.code === '42501') throw new ApiError(403, 'Your free trial has ended, so changes can’t be saved. Pick a plan in Plan & billing to keep editing.', 'readonly');
      console.error('google_connections', method, r.status, e.code, e.message);
      throw new ApiError(502, 'Couldn’t reach your account. Try again in a minute.', 'database');
    }
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  };
  const row = (uid, service) => `/rest/v1/google_connections?teacher_id=eq.${uid}&service=eq.${service}`;
  return {
    async user() {
      const r = await fetch(`${base}/auth/v1/user`, { headers });
      const u = r.ok ? await r.json() : null;
      if (!u || !u.id) throw new ApiError(401, 'Log in again to use Google Workspace.', 'login');
      return u.id;
    },
    list: (uid) => call('GET', `/rest/v1/google_connections?teacher_id=eq.${uid}&select=service,google_email,token_cipher,meta,connected_at`),
    save: (r) => call('POST', '/rest/v1/google_connections?on_conflict=teacher_id,service', r, 'resolution=merge-duplicates,return=minimal'),
    setMeta: (uid, service, meta) => call('PATCH', row(uid, service), { meta }, 'return=minimal'),
    remove: (uid, service) => call('DELETE', row(uid, service), undefined, 'return=minimal'),
    assignment: async (id) => (await call('GET', `/rest/v1/assignments?id=eq.${id}&select=id,class_id,title,file,published`))[0],
    roster: (classId) => call('GET', `/rest/v1/enrollments?class_id=eq.${classId}&status=eq.active&select=student_id,students(first_name,last_name)&order=student_id`),
    copies: (id) => call('GET', `/rest/v1/assignment_copies?assignment_id=eq.${id}&select=student_id`),
    saveCopies: (rows) => call('POST', '/rest/v1/assignment_copies?on_conflict=assignment_id,student_id', rows, 'resolution=ignore-duplicates,return=minimal'),
  };
}

// ------------------------------------------------------------------- google

const reconnect = (service) => new ApiError(409, `${NAMES[service]} needs you to connect again.`, 'reconnect');

async function tokenRequest(env, params) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params }),
  });
  return { ok: r.ok, body: await r.json().catch(() => ({})) };
}

// Revoking ends every permission this Google account gave Omnichalk.
async function revoke(token) {
  await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token }) }).catch(() => {});
}

function googleClient(service, accessToken) {
  // Returns the parsed body, or null when the status is in `allow`.
  return async (url, { method = 'GET', body, headers = {}, allow = [] } = {}) => {
    const raw = typeof body === 'string';
    const r = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${accessToken}`, ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers },
      body: raw ? body : body && JSON.stringify(body),
    });
    if (allow.includes(r.status)) return null;
    if (r.ok) return r.status === 204 ? null : r.json();
    const e = (await r.json().catch(() => ({}))).error || {};
    const reason = ((e.errors || [])[0] || {}).reason || '';
    console.error('google', service, r.status, e.status, reason, e.message);
    if (r.status === 401) throw reconnect(service);
    if (r.status === 429 || /RateLimitExceeded$/.test(reason)) throw new ApiError(429, 'Google is busy right now. Wait a minute and try again.', 'busy');
    if (r.status === 403) throw new ApiError(403, `Google wouldn’t allow that. Your school’s Google admin may need to approve Omnichalk for ${NAMES[service]}.`, 'forbidden');
    if (r.status === 404) throw new ApiError(404, 'Google couldn’t find that. It may have been deleted.', 'missing');
    throw new ApiError(502, `${NAMES[service]} didn’t answer. Try again in a minute.`, 'google');
  };
}

async function open(ctx, service) {
  const conn = (await ctx.db.list(ctx.uid)).find((c) => c.service === service);
  if (!conn) throw new ApiError(409, `Connect ${NAMES[service]} first.`, 'reconnect');
  const refresh = await decryptToken(ctx.env, ctx.uid, service, conn.token_cipher);
  const { ok, body } = await tokenRequest(ctx.env, { grant_type: 'refresh_token', refresh_token: refresh });
  if (!ok) {
    if (body.error === 'invalid_grant') throw reconnect(service);
    console.error('google token', body.error, body.error_description);
    throw new ApiError(502, `${NAMES[service]} didn’t answer. Try again in a minute.`, 'google');
  }
  return { api: googleClient(service, body.access_token), token: body.access_token, email: conn.google_email || '', meta: conn.meta || {} };
}

// ------------------------------------------------------------------ actions

const str = (v, max) => String(v ?? '').trim().slice(0, max);

async function start({ env, origin, uid, input }) {
  if (!Object.hasOwn(SERVICES, input.service)) throw new ApiError(400, 'Pick a Google service to connect.');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: origin + CALLBACK,
    response_type: 'code',
    scope: ['openid', 'email', ...SERVICES[input.service]].join(' '),
    access_type: 'offline',
    prompt: 'consent select_account',
    state: await signState(env, uid, input.service),
  });
  return { url: url.href };
}

// Google sends the teacher back here. Hand the answer to the hub, which has the
// teacher's session and finishes the job with /finish.
function callback(url) {
  const to = new URL('/teacher/', url.origin);
  for (const k of ['code', 'state', 'error']) {
    const v = url.searchParams.get(k);
    if (v) to.searchParams.set(`g_${k}`, v);
  }
  to.hash = 'google';
  return new Response(null, { status: 302, headers: { location: to.href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}

async function finish({ env, origin, uid, db, input }) {
  const service = await readState(env, uid, input.state);
  const { ok, body } = await tokenRequest(env, { grant_type: 'authorization_code', code: str(input.code, 2000), redirect_uri: origin + CALLBACK });
  if (!ok || !body.refresh_token) {
    console.error('google code', body.error, body.error_description);
    throw new ApiError(400, `Couldn’t connect ${NAMES[service]}. Try again.`, 'google');
  }
  // Google lets people untick permissions on its screen.
  const granted = new Set(String(body.scope || '').split(' '));
  if (!SERVICES[service].every((s) => granted.has(s))) {
    throw new ApiError(400, `${NAMES[service]} needs every box ticked on Google’s permission screen. Try again and tick them all.`, 'scopes');
  }
  let email = '';
  try { email = JSON.parse(new TextDecoder().decode(unb64(body.id_token.split('.')[1]))).email || ''; } catch { /* shown as unknown */ }
  const old = (await db.list(uid)).find((c) => c.service === service);
  await db.save({
    teacher_id: uid, service, google_email: email,
    token_cipher: await encryptToken(env, uid, service, body.refresh_token),
    // Reconnecting the same account keeps its class links, folder and calendar.
    meta: old && old.google_email === email ? old.meta : {},
    connected_at: new Date().toISOString(),
  });
  return { service, email };
}

async function status({ uid, db }) {
  const rows = await db.list(uid);
  return { ready: true, connections: rows.map((c) => ({ service: c.service, email: c.google_email, connectedAt: c.connected_at, links: (c.meta || {}).links || {} })) };
}

async function disconnect({ env, uid, db, input }) {
  const rows = await db.list(uid);
  const conn = rows.find((c) => c.service === input.service);
  if (!conn) return { ok: true };
  await db.remove(uid, conn.service);
  // Google can only revoke everything at once, so wait for this account's last connection.
  if (!rows.some((c) => c !== conn && c.google_email === conn.google_email)) {
    await decryptToken(env, uid, conn.service, conn.token_cipher).then(revoke, () => {});
  }
  return { ok: true };
}

const CLASSROOM = 'https://classroom.googleapis.com/v1/courses';

async function pages(api, url, key, maxPages) {
  const out = [];
  for (let i = 0; i < maxPages; i++) {
    const page = await api(url.href);
    out.push(...(page[key] || []));
    if (!page.nextPageToken) return out;
    url.searchParams.set('pageToken', page.nextPageToken);
  }
  throw new ApiError(400, 'That list is too long to load.', 'too_long');
}

async function courses(ctx) {
  const { api } = await open(ctx, 'classroom');
  const url = new URL(CLASSROOM);
  url.search = new URLSearchParams({ teacherId: 'me', courseStates: 'ACTIVE', pageSize: '100' });
  const list = await pages(api, url, 'courses', 10);
  return { courses: list.map((c) => ({ id: c.id, name: c.name, section: c.section || '' })) };
}

async function students(ctx) {
  const course = str(ctx.url.searchParams.get('course'), 40);
  if (!/^\d+$/.test(course)) throw new ApiError(400, 'Pick a class from Google Classroom.');
  const { api } = await open(ctx, 'classroom');
  const url = new URL(`${CLASSROOM}/${course}/students`);
  url.searchParams.set('pageSize', '100');
  const list = await pages(api, url, 'students', 30);
  // Names only. Emails, photos and Google ids stay in Google.
  const names = list.map((s) => {
    const n = (s.profile && s.profile.name) || {};
    return str(n.fullName || [n.givenName, n.familyName].filter(Boolean).join(' '), 120);
  }).filter(Boolean);
  return { names: names.sort((a, b) => a.localeCompare(b)) };
}

async function link(ctx) {
  const { classId, courseId } = ctx.input;
  if (!/^[0-9a-f-]{36}$/i.test(classId || '') || !/^\d{1,40}$/.test(courseId || '')) throw new ApiError(400, 'Pick a class first.');
  const conn = (await ctx.db.list(ctx.uid)).find((c) => c.service === 'classroom');
  if (!conn) throw reconnect('classroom');
  const meta = conn.meta || {};
  await ctx.db.setMeta(ctx.uid, 'classroom', { ...meta, links: { ...meta.links, [classId]: courseId } });
  return { ok: true };
}

const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';

// The "Omnichalk" folder in the teacher's Drive. Made again if they deleted it.
async function mainFolder(ctx, api, meta) {
  const found = meta.folder && await api(`${DRIVE}/${meta.folder}?fields=id,trashed`, { allow: [404] });
  if (found && !found.trashed) return meta.folder;
  const { id } = await api(`${DRIVE}?fields=id`, { method: 'POST', body: { name: 'Omnichalk', mimeType: FOLDER } });
  await ctx.db.setMeta(ctx.uid, 'drive', { ...meta, folder: id });
  return id;
}

async function driveFiles(ctx) {
  const { api, meta } = await open(ctx, 'drive');
  if (!meta.folder) return { files: [] };
  const url = new URL(DRIVE);
  url.search = new URLSearchParams({ q: `'${meta.folder}' in parents and trashed = false`, orderBy: 'createdTime desc', pageSize: '10', fields: 'files(id,name,webViewLink,createdTime)' });
  const page = await api(url.href, { allow: [404] });
  return { files: (page && page.files) || [], folder: `https://drive.google.com/drive/folders/${meta.folder}` };
}

function csvCell(v) {
  if (typeof v === 'number') return String(v);
  let s = String(v ?? '').slice(0, 500);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;     // keep Sheets from running a name as a formula
  return `"${s.replace(/"/g, '""')}"`;
}

async function saveGradebook(ctx) {
  const { name, rows } = ctx.input;
  if (!Array.isArray(rows) || !rows.length || rows.length > 2000 || !rows.every((r) => Array.isArray(r) && r.length <= 500)) {
    throw new ApiError(400, 'There’s no gradebook to save yet.');
  }
  const { api, meta } = await open(ctx, 'drive');
  const folder = await mainFolder(ctx, api, meta);
  const boundary = `omnichalk-${crypto.randomUUID()}`;
  const file = { name: str(name, 150) || 'Gradebook', mimeType: 'application/vnd.google-apps.spreadsheet', parents: [folder] };
  const body = [
    `--${boundary}`, 'content-type: application/json; charset=UTF-8', '', JSON.stringify(file),
    `--${boundary}`, 'content-type: text/csv; charset=UTF-8', '', rows.map((r) => r.map(csvCell).join(',')).join('\n'),
    `--${boundary}--`, '',
  ].join('\r\n');
  const saved = await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', {
    method: 'POST', body, headers: { 'content-type': `multipart/related; boundary=${boundary}` },
  });
  return { file: saved };
}

// ------------------------------------------------------- assignment files

// What a teacher can attach, and the Google file it turns into. Google puts each page of a PDF,
// or a picture, into a Doc, so students can type around it.
const DOC = 'application/vnd.google-apps.document', SHEET = 'application/vnd.google-apps.spreadsheet', SLIDES = 'application/vnd.google-apps.presentation';
const IMPORTS = {
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', DOC],
  doc: ['application/msword', DOC],
  odt: ['application/vnd.oasis.opendocument.text', DOC],
  rtf: ['application/rtf', DOC],
  txt: ['text/plain', DOC],
  pdf: ['application/pdf', DOC],
  png: ['image/png', DOC],
  jpg: ['image/jpeg', DOC],
  jpeg: ['image/jpeg', DOC],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', SLIDES],
  ppt: ['application/vnd.ms-powerpoint', SLIDES],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', SHEET],
  xls: ['application/vnd.ms-excel', SHEET],
  csv: ['text/csv', SHEET],
};

// Saves the teacher's file as a Google Doc, Sheet or Slides in its own folder. The body is the
// file itself and x-file-name its name.
async function assignmentFile(ctx) {
  let full = '';
  try { full = str(decodeURIComponent(ctx.request.headers.get('x-file-name') || ''), 200); } catch { /* unreadable name */ }
  const [, base, ext] = /^(.*)\.([a-z0-9]+)$/i.exec(full) || [];
  const kind = ext && Object.hasOwn(IMPORTS, ext.toLowerCase()) && IMPORTS[ext.toLowerCase()];
  if (!kind) throw new ApiError(400, 'That kind of file won’t work. Use Word, PowerPoint, Excel, PDF, a picture or plain text.', 'type');
  const tooBig = () => new ApiError(413, 'That file is too big. The limit is 10 MB.', 'size');
  if (+ctx.request.headers.get('content-length') > MAX_FILE) throw tooBig();
  const bytes = await ctx.request.arrayBuffer();
  if (!bytes.byteLength) throw new ApiError(400, 'That file is empty.');
  if (bytes.byteLength > MAX_FILE) throw tooBig();

  const { api, token, meta } = await open(ctx, 'drive');
  const name = str(base, 150) || 'Assignment';
  const parent = await mainFolder(ctx, api, meta);
  const folder = (await api(`${DRIVE}?fields=id`, { method: 'POST', body: { name, mimeType: FOLDER, parents: [parent] } })).id;
  // Resumable upload: Google's one-step upload is only for files up to 5 MB.
  const begun = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,webViewLink', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': kind[0] },
    body: JSON.stringify({ name, mimeType: kind[1], parents: [folder] }),
  });
  const to = begun.ok && begun.headers.get('location');
  if (!to || new URL(to).hostname !== 'www.googleapis.com') {
    console.error('google drive upload', begun.status);
    throw new ApiError(502, 'Google Drive didn’t take the file. Try again in a minute.', 'google');
  }
  const saved = await fetch(to, { method: 'PUT', headers: { 'content-type': kind[0] }, body: bytes });
  if (!saved.ok) {
    console.error('google drive convert', saved.status, (await saved.text()).slice(0, 300));
    throw new ApiError(400, 'Google couldn’t open that file. Try saving it again, or as a PDF.', 'convert');
  }
  const f = await saved.json();
  return { file: { id: f.id, name: f.name, url: f.webViewLink } };
}

// Lets anyone with the link open the file, because students don't sign in to Google here. Some
// schools don't allow that, so then only people in the teacher's own school can.
async function shareLink(api, fileId, role, email) {
  const url = `${DRIVE}/${fileId}/permissions?fields=id`;
  try {
    await api(url, { method: 'POST', body: { type: 'anyone', role, allowFileDiscovery: false } });
  } catch (e) {
    const domain = email.split('@')[1] || '';
    if (e.code !== 'forbidden' || !domain || /^(gmail|googlemail)\.com$/i.test(domain)) throw e;
    await api(url, { method: 'POST', body: { type: 'domain', domain, role, allowFileDiscovery: false } });
  }
}

const COPY_BATCH = 8;   // up to 4 calls each, and a Worker request may make only 50

// Gives every student in the class who doesn't have one yet their own copy. The hub calls it
// again until `left` is 0. For a view-only file, it shares the one file.
async function copies(ctx) {
  const id = str(ctx.input.assignment, 36);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError(400, 'Pick an assignment first.');
  const a = await ctx.db.assignment(id);
  if (!a || !a.file) throw new ApiError(404, 'That assignment has no file.', 'missing');
  const { api, email } = await open(ctx, 'drive');
  if (a.file.mode === 'view') {
    await shareLink(api, a.file.id, 'reader', email);
    return { made: [], left: 0 };
  }
  const have = new Set((await ctx.db.copies(id)).map((c) => c.student_id));
  const need = (await ctx.db.roster(a.class_id)).filter((e) => e.students && !have.has(e.student_id));
  const done = [];
  let failed = null;
  const one = async (e) => {
    // First name and last initial, as in the rest of the hub.
    const who = [e.students.first_name, e.students.last_name && `${e.students.last_name[0]}.`].filter(Boolean).join(' ');
    const f = await api(`${DRIVE}/${a.file.id}/copy?fields=id,webViewLink`, { method: 'POST', body: { name: `${str(a.title, 150)} - ${who}` } });
    try {
      await shareLink(api, f.id, 'writer', email);
    } catch (err) {
      await api(`${DRIVE}/${f.id}`, { method: 'DELETE' }).catch(() => {});   // a copy nobody can open is only clutter
      throw err;
    }
    done.push({ assignment_id: id, student_id: e.student_id, file_id: f.id, url: f.webViewLink });
  };
  const batch = need.slice(0, COPY_BATCH);
  for (let i = 0; i < batch.length && !failed; i += 4) {
    const results = await Promise.allSettled(batch.slice(i, i + 4).map(one));
    failed = (results.find((r) => r.status === 'rejected') || {}).reason || null;
  }
  if (done.length) await ctx.db.saveCopies(done);
  if (failed && !done.length) throw failed;
  return { made: done.map((d) => ({ student_id: d.student_id, url: d.url })), left: need.length - done.length };
}

const CALENDAR = 'https://www.googleapis.com/calendar/v3/calendars';

async function events(ctx) {
  const { api } = await open(ctx, 'calendar');
  const url = new URL(`${CALENDAR}/primary/events`);
  url.search = new URLSearchParams({
    timeMin: new Date().toISOString(), timeMax: new Date(Date.now() + 14 * 86400_000).toISOString(),
    singleEvents: 'true', orderBy: 'startTime', maxResults: '10', fields: 'items(id,summary,start,end,htmlLink)',
  });
  const page = await api(url.href);
  return { events: (page.items || []).map((e) => ({ title: e.summary || 'Busy', start: e.start.dateTime || e.start.date, allDay: !e.start.dateTime, link: e.htmlLink })) };
}

const DUE_BATCH = 20;   // a Worker request may make only so many calls

async function dueDates(ctx) {
  const items = Array.isArray(ctx.input.items) ? ctx.input.items : [];
  const valid = items.every((i) => i && /^[0-9a-f-]{36}$/i.test(i.id) && /^\d{4}-\d{2}-\d{2}$/.test(i.date) && Number.isFinite(Date.parse(i.date)));
  if (!items.length || items.length > DUE_BATCH || !valid) throw new ApiError(400, 'There are no due dates to add.');
  const { api, meta } = await open(ctx, 'calendar');
  let id = meta.calendar;
  if (!id || !(await api(`${CALENDAR}/${encodeURIComponent(id)}`, { allow: [404, 410] }))) {
    id = (await api(CALENDAR, { method: 'POST', body: { summary: 'Omnichalk due dates' } })).id;
    await ctx.db.setMeta(ctx.uid, 'calendar', { ...meta, calendar: id });
  }
  const base = `${CALENDAR}/${encodeURIComponent(id)}/events`;
  for (const i of items) {
    // The assignment's id doubles as the event's id, so sending twice updates instead of duplicating.
    const eventId = i.id.replace(/-/g, '').toLowerCase();
    const event = {
      summary: [str(i.className, 80), `${str(i.title, 200)} due`].filter(Boolean).join(': '),
      start: { date: i.date },
      end: { date: new Date(Date.parse(i.date) + 86400_000).toISOString().slice(0, 10) },
      transparency: 'transparent',
      status: 'confirmed',
    };
    const made = await api(base, { method: 'POST', body: { id: eventId, ...event }, allow: [409] });
    if (!made) await api(`${base}/${eventId}`, { method: 'PUT', body: event });
  }
  return { sent: items.length };
}

const ROUTES = {
  'GET status': status,
  'POST start': start,
  'POST finish': finish,
  'POST disconnect': disconnect,
  'GET courses': courses,
  'GET students': students,
  'POST link': link,
  'GET files': driveFiles,
  'POST gradebook': saveGradebook,
  'POST assignment-file': assignmentFile,
  'POST copies': copies,
  'GET events': events,
  'POST due-dates': dueDates,
};

export async function handleGoogle(request, env) {
  const url = new URL(request.url);
  if (!HOSTS.includes(url.hostname)) return json(404, { error: 'Google Workspace works on omnichalk.com.' });
  if (url.pathname === CALLBACK) return callback(url);
  const run = ROUTES[`${request.method} ${url.pathname.slice('/api/google/'.length)}`];
  if (!run) return json(404, { error: 'Not found.' });
  try {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.SUPABASE_URL) {
      if (run === status) return json(200, { ready: false, connections: [] });
      throw new ApiError(503, 'Google connections aren’t switched on yet.', 'off');
    }
    const jwt = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!jwt) throw new ApiError(401, 'Log in again to use Google Workspace.', 'login');
    let input = {};
    if (request.method === 'POST' && run !== assignmentFile) {
      const text = await request.text();
      if (text.length > MAX_BODY) throw new ApiError(413, 'That’s too much to send at once.');
      try { input = JSON.parse(text) || {}; } catch { throw new ApiError(400, 'Send JSON.'); }
    }
    const db = supabase(env, jwt);
    const uid = await db.user();
    return json(200, await run({ env, request, url, origin: url.origin, uid, db, input }));
  } catch (e) {
    if (e instanceof ApiError) return json(e.status, { error: e.message, code: e.code });
    console.error('google', e);
    return json(500, { error: 'Something went wrong. Try again.' });
  }
}
