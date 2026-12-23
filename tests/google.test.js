// Runs src/google.js against a stand-in Google and Supabase. Usage: node --test
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleGoogle, SERVICES } from '../src/google.js';

const env = { SUPABASE_URL: 'https://db.test', SUPABASE_PUBLISHABLE_KEY: 'pk', GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'shh' };
const A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222';
const CLASS = '33333333-3333-3333-3333-333333333333';
let rows, calls, google, tokenReply, db;

const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });

beforeEach(() => {
  rows = []; calls = []; google = {}; tokenReply = null; db = {};
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input), method = init.method || 'GET';
    const body = typeof init.body === 'string' ? init.body : init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body;
    calls.push({ method, url, body });
    if (url.host === 'db.test') {
      const uid = { 'Bearer a': A, 'Bearer b': B }[init.headers.authorization];
      if (url.pathname === '/auth/v1/user') return uid ? reply(200, { id: uid }) : reply(401, {});
      const table = db[`${method} ${url.pathname.split('/').pop()}`];
      if (table) return reply(200, table(url, body && JSON.parse(body)));
      const mine = (r) => r.teacher_id === uid && ['teacher_id', 'service'].every((k) => !url.searchParams.get(k) || url.searchParams.get(k) === `eq.${r[k]}`);
      if (method === 'GET') return reply(200, rows.filter(mine));
      if (method === 'POST') { const r = JSON.parse(body); rows = rows.filter((x) => !(x.teacher_id === r.teacher_id && x.service === r.service)).concat(r); return reply(201); }
      if (method === 'PATCH') { rows.filter(mine).forEach((r) => Object.assign(r, JSON.parse(body))); return reply(204); }
      if (method === 'DELETE') { rows = rows.filter((r) => !mine(r)); return reply(204); }
    }
    if (url.href === 'https://oauth2.googleapis.com/token') {
      if (tokenReply) return tokenReply;
      return reply(200, body.grant_type === 'refresh_token' ? { access_token: 'at' } : { access_token: 'at', refresh_token: 'refresh-1', scope: Object.values(SERVICES).flat().join(' '), id_token: `x.${btoa(JSON.stringify({ email: 't@school.org' }))}.x` });
    }
    if (url.href === 'https://oauth2.googleapis.com/revoke') return reply(200, {});
    const hit = google[`${method} ${url.pathname}`];
    if (hit) return hit(url, body);
    throw new Error(`Unexpected call: ${method} ${url.href}`);
  };
});

async function api(path, body, who = 'a', e = env) {
  const r = await handleGoogle(new Request(`https://omnichalk.com/api/google/${path}`, { method: body ? 'POST' : 'GET', headers: who ? { authorization: `Bearer ${who}` } : {}, body: body && JSON.stringify(body) }), e);
  return { status: r.status, body: await r.json() };
}
async function connect(service, who = 'a') {
  const { body } = await api('start', { service }, who);
  return api('finish', { code: 'c', state: new URL(body.url).searchParams.get('state') }, who);
}

test('start asks Google for only that service', async () => {
  const url = new URL((await api('start', { service: 'drive' })).body.url);
  assert.equal(url.searchParams.get('scope'), 'openid email https://www.googleapis.com/auth/drive.file');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://omnichalk.com/api/google/callback');
  assert.equal((await api('start', { service: 'constructor' })).status, 400);
});

test('callback hands the answer to the hub', async () => {
  const r = await handleGoogle(new Request('https://omnichalk.com/api/google/callback?code=a%26b&state=s'), env);
  assert.equal(r.headers.get('location'), 'https://omnichalk.com/teacher/?g_code=a%26b&g_state=s#google');
});

test('connect stores an encrypted token and status hides it', async () => {
  assert.deepEqual((await connect('drive')).body, { service: 'drive', email: 't@school.org' });
  assert.ok(!JSON.stringify(rows).includes('refresh-1'));
  const s = await api('status');
  assert.equal(s.body.connections[0].email, 't@school.org');
  assert.ok(!JSON.stringify(s.body).includes('cipher'));
  assert.deepEqual((await api('status', null, 'b')).body.connections, []);
});

test('a state from another teacher, or a forged one, is refused', async () => {
  const state = new URL((await api('start', { service: 'drive' }, 'b')).body.url).searchParams.get('state');
  assert.equal((await api('finish', { code: 'c', state })).body.code, 'state');
  assert.equal((await api('finish', { code: 'c', state: state.slice(0, -3) + 'AAA' }, 'b')).body.code, 'state');
  assert.equal((await api('finish', { code: 'c' })).body.code, 'state');
  assert.equal(rows.length, 0);
});

test('unticked permissions are refused', async () => {
  const state = new URL((await api('start', { service: 'classroom' })).body.url).searchParams.get('state');
  tokenReply = reply(200, { refresh_token: 'r', scope: SERVICES.classroom[0] });
  assert.equal((await api('finish', { code: 'c', state })).body.code, 'scopes');
  assert.equal(rows.length, 0);
});

test('signed-out, switched-off and dead-token answers', async () => {
  assert.equal((await api('status', null, null)).status, 401);
  assert.equal((await api('status', null, 'nobody')).status, 401);
  assert.equal((await api('status', null, 'a', { ...env, GOOGLE_CLIENT_SECRET: '' })).body.ready, false);
  assert.equal((await api('courses')).body.code, 'reconnect');
  await connect('classroom');
  tokenReply = reply(400, { error: 'invalid_grant' });
  assert.equal((await api('courses')).body.code, 'reconnect');
});

test('a token copied to another teacher cannot be used', async () => {
  await connect('classroom');
  rows.push({ ...rows[0], teacher_id: B });
  assert.equal((await api('courses', null, 'b')).body.code, 'reconnect');
});

test('roster pages through and returns names only', async () => {
  await connect('classroom');
  google['GET /v1/courses/12/students'] = (u) => reply(200, u.searchParams.get('pageToken')
    ? { students: [{ profile: { name: { fullName: 'Ava Brown' }, emailAddress: 'ava@x' } }] }
    : { students: [{ profile: { name: { fullName: 'Zoe Li' } } }], nextPageToken: 'n' });
  assert.deepEqual((await api('students?course=12')).body, { names: ['Ava Brown', 'Zoe Li'] });
  assert.equal((await api('students?course=../x')).status, 400);
  await api('link', { classId: CLASS, courseId: '12' });
  assert.deepEqual((await api('status')).body.connections[0].links, { [CLASS]: '12' });
});

test('gradebook makes the folder once and escapes formulas', async () => {
  await connect('drive');
  let folders = 0, upload = '';
  google['POST /drive/v3/files'] = () => { folders++; return reply(200, { id: 'F' }); };
  google['GET /drive/v3/files/F'] = () => reply(200, { id: 'F', trashed: false });
  google['POST /upload/drive/v3/files'] = (u, b) => { upload = b; return reply(200, { id: 'S' }); };
  const rowsIn = [['Student', 'Quiz'], ['=HYPERLINK("x")', -1.5]];
  assert.equal((await api('gradebook', { name: 'P1', rows: rowsIn })).status, 200);
  assert.equal((await api('gradebook', { name: 'P1', rows: rowsIn })).status, 200);
  assert.equal(folders, 1);
  assert.ok(upload.includes(`"'=HYPERLINK(""x"")",-1.5`));
});

async function upload(name, bytes = 'hello') {
  const r = await handleGoogle(new Request('https://omnichalk.com/api/google/assignment-file', { method: 'POST', headers: { authorization: 'Bearer a', 'x-file-name': encodeURIComponent(name) }, body: bytes }), env);
  return { status: r.status, body: await r.json() };
}

test('an attached file becomes a Google file in its own folder', async () => {
  await connect('drive');
  const made = [];
  google['POST /drive/v3/files'] = (u, b) => { made.push(JSON.parse(b)); return reply(200, { id: `folder-${made.length}` }); };
  google['POST /upload/drive/v3/files'] = (u, b) => { made.push(JSON.parse(b)); return new Response(null, { status: 200, headers: { location: 'https://www.googleapis.com/upload/session' } }); };
  google['PUT /upload/session'] = () => reply(200, { id: 'tmpl', name: 'Lab résumé', webViewLink: 'https://docs.google.com/document/d/tmpl/edit' });
  const r = await upload('Lab résumé.DOCX');
  assert.deepEqual(r.body.file, { id: 'tmpl', name: 'Lab résumé', url: 'https://docs.google.com/document/d/tmpl/edit' });
  assert.deepEqual(made.map((m) => [m.name, m.parents]), [['Omnichalk', undefined], ['Lab résumé', ['folder-1']], ['Lab résumé', ['folder-2']]]);
  assert.equal(made[2].mimeType, 'application/vnd.google-apps.document');
  assert.equal(rows[0].meta.folder, 'folder-1');
  assert.equal((await upload('virus.exe')).body.code, 'type');
  assert.equal((await upload('x.constructor')).body.code, 'type');
  assert.equal((await upload('big.pdf', new Uint8Array(10 * 1024 * 1024 + 1))).body.code, 'size');
});

const WORK = '44444444-4444-4444-4444-444444444444';
function classOf(n, mode = 'copy') {
  const saved = [];
  db['GET assignments'] = () => [{ id: WORK, class_id: CLASS, title: 'Lab', file: { id: 'tmpl', mode } }];
  db['GET enrollments'] = () => Array.from({ length: n }, (_, i) => ({ student_id: `s${i}`, students: { first_name: `Kid${i}`, last_name: 'Lopez' } }));
  db['GET assignment_copies'] = () => saved;
  db['POST assignment_copies'] = (u, b) => { saved.push(...b); return null; };
  let c = 0;
  google['POST /drive/v3/files/tmpl/copy'] = (u, b) => { const id = `c${c++}`; return reply(200, { id, webViewLink: `https://docs.google.com/document/d/${id}/edit`, name: JSON.parse(b).name }); };
  return saved;
}
const shared = (status, reason) => (u, b) => reply(status, status === 200 ? { id: 'p' } : { error: { errors: [{ reason }] } });

test('every student gets one copy, a few at a time, under the call limit', async () => {
  await connect('drive');
  const saved = classOf(20);
  for (let i = 0; i < 20; i++) google[`POST /drive/v3/files/c${i}/permissions`] = shared(200);
  const left = [];
  do { calls = []; left.push((await api('copies', { assignment: WORK })).body.left); assert.ok(calls.length <= 50, `${calls.length} calls`); } while (left.at(-1));
  assert.deepEqual(left, [12, 4, 0]);
  assert.equal(new Set(saved.map((s) => s.student_id)).size, 20);
  const copy = calls.find((c) => c.url.pathname.endsWith('/copy'));
  assert.match(JSON.parse(copy.body).name, /^Lab - Kid\d+ L\.$/);
  assert.deepEqual(JSON.parse(calls.find((c) => c.url.pathname.endsWith('/permissions')).body), { type: 'anyone', role: 'writer', allowFileDiscovery: false });
  calls = [];
  assert.deepEqual((await api('copies', { assignment: WORK })).body, { made: [], left: 0 });
  assert.ok(!calls.some((c) => c.url.pathname.endsWith('/copy')));
});

test('schools that block link sharing fall back to their own domain, others clean up', async () => {
  await connect('drive');
  let saved = classOf(1);
  google['POST /drive/v3/files/c0/permissions'] = (u, b) => (JSON.parse(b).type === 'domain' ? shared(200)() : shared(403, 'publishOutNotPermitted')());
  assert.equal((await api('copies', { assignment: WORK })).body.made.length, 1);
  assert.equal(JSON.parse(calls.filter((c) => c.url.pathname.endsWith('/permissions')).at(-1).body).domain, 'school.org');

  saved = classOf(1);
  let deleted = 0;
  google['DELETE /drive/v3/files/c0'] = () => { deleted++; return reply(204); };
  google['POST /drive/v3/files/c0/permissions'] = shared(403, 'sharingRateLimitExceeded');
  assert.equal((await api('copies', { assignment: WORK })).body.code, 'busy');
  assert.equal(deleted, 1);
  assert.equal(saved.length, 0);
});

test('a view-only file is shared once, for reading', async () => {
  await connect('drive');
  classOf(3, 'view');
  google['POST /drive/v3/files/tmpl/permissions'] = shared(200);
  assert.deepEqual((await api('copies', { assignment: WORK })).body, { made: [], left: 0 });
  assert.equal(JSON.parse(calls.at(-1).body).role, 'reader');
});

test('due dates update instead of duplicating', async () => {
  await connect('calendar');
  const seen = [];
  google['POST /calendar/v3/calendars'] = () => reply(200, { id: 'C@g' });
  google['GET /calendar/v3/calendars/C%40g'] = () => reply(200, { id: 'C@g' });
  google['POST /calendar/v3/calendars/C%40g/events'] = (u, b) => { const e = JSON.parse(b); if (seen.includes(e.id)) return reply(409, {}); seen.push(e.id); return reply(200, e); };
  google[`PUT /calendar/v3/calendars/C%40g/events/${CLASS.replace(/-/g, '')}`] = (u, b) => reply(200, JSON.parse(b));
  const items = [{ id: CLASS, title: 'Essay', className: 'Period 1', date: '2026-12-31' }];
  assert.deepEqual((await api('due-dates', { items })).body, { sent: 1 });
  assert.deepEqual((await api('due-dates', { items })).body, { sent: 1 });
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(JSON.parse(put.body).end.date, '2027-01-01');
  assert.equal((await api('due-dates', { items: [{ ...items[0], date: '2026-99-99' }] })).status, 400);
});

test('disconnect revokes only with the account’s last connection', async () => {
  await connect('drive'); await connect('calendar');
  const revokes = () => calls.filter((c) => c.url.pathname === '/revoke').length;
  await api('disconnect', { service: 'drive' });
  assert.equal(revokes(), 0);
  await api('disconnect', { service: 'calendar' });
  assert.equal(revokes(), 1);
  assert.equal(rows.length, 0);
});
