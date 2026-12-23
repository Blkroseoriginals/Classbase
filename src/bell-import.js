// POST /api/bell-import: reads a school's bell schedule or calendar and returns it as data
// the Teacher Hub can show for review before anything is saved.
// Body: { file: { type: "application/pdf" | "image/png" | ..., data: "<base64>" } } or { text: "..." }
// Needs a signed-in teacher: Authorization: Bearer <Supabase access token>.
//
// Uses the ANTHROPIC_API_KEY secret, plus SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY to check the sign-in.
import Anthropic from '@anthropic-ai/sdk';

const ALLOWED_HOSTS = ['omnichalk.com', 'www.omnichalk.com', 'localhost', '127.0.0.1'];
export const FILE_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const MAX_B64 = 14_000_000; // about 10 MB of file
const MAX_TEXT = 60_000;

const SYSTEM = `You read school bell schedules and school-year calendars for teachers of every grade level, from preschool to high school, and turn them into structured data.

Rules:
- A schedule is one kind of school day: the regular day, a short day, a minimum day, an early release, a late start, an assembly day, a rally schedule, and so on. Name it the way the document does, in title case, at most 40 characters.
- Mark exactly one schedule as the regular day (is_regular true) when the document has bell times. If the document only names special days (for example a calendar that lists minimum days), set is_regular false on all of them.
- Blocks are the parts of the day in time order, with 24-hour "HH:MM" start and end times. A block can be a numbered period ("P1", "Period 2"), a block ("A Block"), or, for elementary and other self-contained classes, a subject or activity ("Reading", "Math", "Recess", "Morning Meeting"). Keep labels short, at most 20 characters, for example "P1" for "Period 1".
- kind: class for teaching time, prep for a teacher's conference or prep period, lunch, recess, specials for PE, music, art or library when a different teacher takes the class, break for nutrition or snack breaks, duty, other for anything else such as passing time you choose to keep, homeroom, advisory, arrival or dismissal. Leave out passing periods between classes.
- If a schedule's times differ by grade or group (for example "Grades 6-8" and "Grades 9-12", or "1st lunch" and "2nd lunch"), make one schedule for each group and put the group in the name.
- weekdays: the days of the week a schedule is always used, as numbers (0 Sunday, 1 Monday ... 6 Saturday), for example [3] for "every Wednesday is a minimum day". Leave empty for the regular day.
- dates: specific dates, "YYYY-MM-DD", when that schedule is used, taken from a calendar. Work out the year from the document; if the year is not shown, use the school year that contains the current date given below.
- no_school_dates: every date with no school for students: holidays, breaks (list each weekday of a break), staff development or teacher work days. Leave out weekends.
- Only report what the document shows. Never invent times or dates. If the document is not a schedule or calendar, return empty lists and say so in note.
- note: one or two plain sentences for the teacher about anything they should check, such as times that were hard to read. Empty string if nothing.`;

const BLOCK = {
  type: 'object',
  properties: {
    label: { type: 'string' },
    start: { type: 'string' },
    end: { type: 'string' },
    kind: { type: 'string', enum: ['class', 'prep', 'lunch', 'recess', 'specials', 'break', 'duty', 'other'] },
  },
  required: ['label', 'start', 'end', 'kind'],
  additionalProperties: false,
};
const SCHEMA = {
  type: 'object',
  properties: {
    schedules: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          is_regular: { type: 'boolean' },
          weekdays: { type: 'array', items: { type: 'integer' } },
          dates: { type: 'array', items: { type: 'string' } },
          blocks: { type: 'array', items: BLOCK },
        },
        required: ['name', 'is_regular', 'weekdays', 'dates', 'blocks'],
        additionalProperties: false,
      },
    },
    no_school_dates: { type: 'array', items: { type: 'string' } },
    note: { type: 'string' },
  },
  required: ['schedules', 'no_school_dates', 'note'],
  additionalProperties: false,
};

export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}

export function fromThisSite(request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return ALLOWED_HOSTS.includes(new URL(origin).hostname);
  } catch {
    return false;
  }
}

// The import costs money to run, so only signed-in teachers can use it.
export async function signedIn(request, env) {
  const auth = request.headers.get('authorization') || '';
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || '').trim();
  if (!/^Bearer \S+$/.test(auth) || !url || !key) return false;
  const res = await fetch(url + '/auth/v1/user', { headers: { apikey: key, authorization: auth } });
  return res.ok;
}

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const clip = (s, n) => String(s || '').trim().slice(0, n);
const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3);

// Keep only well-formed values, so the hub never has to trust the model's output.
function clean(out) {
  const dates = (a) => [...new Set((Array.isArray(a) ? a : []).filter((d) => DAY.test(d) && !isNaN(new Date(d + 'T12:00'))))].sort();
  const schedules = (Array.isArray(out.schedules) ? out.schedules : []).slice(0, 12).map((s) => ({
    name: clip(s.name, 40) || 'Schedule',
    is_regular: !!s.is_regular,
    weekdays: [...new Set((s.weekdays || []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))],
    dates: dates(s.dates).slice(0, 200),
    blocks: (s.blocks || [])
      .filter((b) => b && HM.test(b.start) && HM.test(b.end) && toMin(b.end) > toMin(b.start))
      .map((b) => ({ label: clip(b.label, 20) || 'Block', start: b.start, end: b.end, kind: b.kind }))
      .sort((a, b) => toMin(a.start) - toMin(b.start))
      .slice(0, 24),
  })).filter((s) => s.blocks.length || s.dates.length || s.weekdays.length);
  let main = false;
  for (const s of schedules) {
    if (s.is_regular && (main || !s.blocks.length)) s.is_regular = false;
    if (s.is_regular) main = true;
  }
  return { schedules, no_school_dates: dates(out.no_school_dates).slice(0, 366), note: clip(out.note, 400) };
}

export async function handleBellImport(request, env) {
  if (request.method !== 'POST') return json(405, { error: 'Use POST.' });
  if (!fromThisSite(request)) return json(403, { error: 'This only works on omnichalk.com.' });
  if (!env.ANTHROPIC_API_KEY) return json(503, { error: 'Schedule import is not set up yet.' });
  if (!(await signedIn(request, env))) return json(401, { error: 'Sign in to import a schedule.' });

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'Send JSON.' });
  }
  const content = [];
  const file = body && body.file;
  if (file && typeof file.data === 'string') {
    if (!FILE_TYPES.includes(file.type)) return json(415, { error: 'Upload a PDF or a picture (PNG, JPG, WebP or GIF).' });
    if (file.data.length > MAX_B64) return json(413, { error: 'That file is too big. Try one under 10 MB.' });
    content.push(file.type === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.data } }
      : { type: 'image', source: { type: 'base64', media_type: file.type, data: file.data } });
  } else if (body && typeof body.text === 'string' && body.text.trim()) {
    content.push({ type: 'text', text: '<document>\n' + body.text.slice(0, MAX_TEXT) + '\n</document>' });
  } else {
    return json(400, { error: 'Add a file or paste your schedule.' });
  }
  const today = typeof body.today === 'string' && DAY.test(body.today) ? body.today : new Date().toISOString().slice(0, 10);
  content.push({ type: 'text', text: `Today's date is ${today}. Read the bell schedule or calendar above.` });

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
  let res;
  try {
    res = await client.beta.messages.create({
      model: 'claude-opus-5-6',
      max_tokens: 16000,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content }],
    });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      console.warn('Bell import rate limited');
      return json(429, { error: 'Lots of imports right now. Try again in a minute.' });
    } else if (err instanceof Anthropic.BadRequestError) {
      console.error('Bell import bad request', err.message);
      return json(422, { error: "That file couldn't be read. Try a PDF or a clear picture of the schedule." });
    } else if (err instanceof Anthropic.APIError) {
      console.error('Bell import API error', err.status, err.message);
    } else {
      console.error('Bell import error', err);
    }
    return json(502, { error: 'The import hit a snag. Try again in a moment.' });
  }

  if (res.stop_reason !== 'end_turn') {
    console.warn('Bell import stopped:', res.stop_reason);
    return json(422, { error: res.stop_reason === 'refusal'
      ? "That file couldn't be read as a schedule."
      : "That schedule couldn't be read. Try a clearer picture, or paste the times as text." });
  }
  const texts = res.content.filter((b) => b.type === 'text');
  let out;
  try {
    out = JSON.parse(texts[texts.length - 1].text);
  } catch {
    return json(422, { error: "That schedule couldn't be read. Try again, or paste the times as text." });
  }
  return json(200, clean(out));
}
