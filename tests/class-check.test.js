import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWork, cleanReport, handleClassCheck, scrubber } from '../src/class-check.js';

const kids = [{ id: 'u1', first_name: 'Maya', last_name: 'Ruiz-Lopez' }, { id: 'u2', first_name: 'Will', last_name: "O'Neil" }, { id: 'u3', first_name: 'Zoë', last_name: '' }];

test('names, emails, links and phone numbers are taken out', () => {
  const s = scrubber(kids);
  assert.equal(s("maya's partner was MAYA Ruiz and Will O'Neil, zoë too"), "[name]'s partner was [name] [name] and [name] [name], [name] too");
  assert.equal(s('I will add Mayan ruins'), 'I will add Mayan ruins');
  assert.equal(s('Zoe\u0308 a@b.co https://x.y/z 555-123-4567'), '[name] [email] [link] [phone]');
  assert.equal(s('3.14159 and 1/2'), '3.14159 and 1/2');
  assert.equal(scrubber([])('Hi Maya'), 'Hi Maya');
});

const data = {
  cls: { course: 'Math 5' }, students: [{ id: 'u1' }, { id: 'u2' }], allStudents: kids, categories: [{ id: 'c', name: 'Homework' }], cfas: [{ standards: [{ c: '5.NF.A.1', t: 'Add fractions' }] }],
  assignments: [{ id: 'old', title: 'Old', description: '', points_possible: 10, kind: 'game', due_at: '2026-01-01' }, { id: 'new', title: 'New', description: 'Ask Maya', points_possible: 5, kind: 'quiz', category_id: 'c', due_at: '2026-02-01' }, { id: 'none', title: 'Empty', points_possible: 5, due_at: null, created_at: '2026-03-01' }],
  submissions: [{ assignment_id: 'new', student_id: 'u2', status: 'graded', score: 3, body: 'By Will', feedback: 'Nice, Will' }, { assignment_id: 'new', student_id: 'u1', status: 'missing', score: null, body: '', feedback: '' }, { assignment_id: 'old', student_id: 'u1', status: 'submitted', score: null, body: 'x'.repeat(4000), feedback: '' }, { assignment_id: 'old', student_id: 'gone', status: 'graded', score: 1, body: 'removed student', feedback: '' }],
};

test('the prompt has labels instead of names, newest work first', () => {
  const w = buildWork(data);
  assert.ok(!/Maya|Will|Ruiz|u1|u2|removed student|Empty/.test(w.text));
  assert.ok(w.text.indexOf('A1: New') < w.text.indexOf('A2: Old'));
  assert.match(w.text, /S1 \| missing\nS2 \| score 3 of 5 \| answer: "By \[name\]" \| teacher feedback/);
  assert.match(w.text, /cut off here for length/);
  assert.deepEqual(w.read, { assignments: 2, scores: 1, answers: 2, left_out: 0 });
});

test('the report maps labels back and drops made-up ones', () => {
  const w = buildWork(data);
  const r = cleanReport({ summary: 'S1 and S9', strengths: [{ topic: 'T', standard_code: '', stars: 9, evidence: 'S2', next_step: '', students: ['S2', 'S2', 'S7'] }], weaknesses: null, students: [{ student: 'S1', strong: [], needs: [{ topic: 'x', stars: 0 }], next_step: 'n' }, { student: 'S1' }, { student: 'S8' }], second_look: [{ student: 'S1', assignment: 'A2', reason: 'r' }, { student: 'S1', assignment: 'A9', reason: 'r' }] }, w);
  assert.equal(r.summary, '{{u1}} and S9');
  assert.deepEqual([r.strengths[0].stars, r.strengths[0].students, r.strengths[0].evidence], [5, ['u2'], '{{u2}}']);
  assert.equal(r.students.length, 1);
  assert.deepEqual(r.second_look, [{ student: 'u1', assignment: 'old', reason: 'r' }]);
});

const env = { ANTHROPIC_API_KEY: 'k', SUPABASE_URL: 'https://db.test', SUPABASE_PUBLISHABLE_KEY: 'p' };
const post = (body, headers = {}) => new Request('https://omnichalk.com/api/class-check', { method: 'POST', headers: { origin: 'https://omnichalk.com', authorization: 'Bearer t', ...headers }, body: JSON.stringify(body) });
const id = 'c0000000-0000-4000-8000-000000000001';

async function run(t, { start = 'ok', user = true, rows = {}, ai } = {}) {
  const calls = [], real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init = {}) => {
    url = String(url && url.url || url);
    calls.push([url, init]);
    const ok = (x) => new Response(JSON.stringify(x), { headers: { 'content-type': 'application/json' } });
    if (url.includes('api.anthropic.com')) return ai(init);
    if (url.includes('/auth/v1/user')) return user ? ok({ id: 'teacher' }) : new Response('{}', { status: 401 });
    if (url.includes('/rpc/start_class_check')) return ok(start);
    const table = url.match(/rest\/v1\/(\w+)/)[1];
    return ok({ classes: [data.cls], enrollments: [{ student_id: 'u1' }, { student_id: 'u2' }], students: kids, assignments: data.assignments, grade_categories: data.categories, submissions: data.submissions, cfas: data.cfas, class_checks: null, ...rows }[table]);
  };
  const res = await handleClassCheck(post({ class: id }), env);
  return { status: res.status, body: JSON.parse(await res.text()), calls };
}
const sse = (out, stop = 'end_turn') => () => new Response([
  ['message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
  ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
  ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: out } }],
  ['content_block_stop', { index: 0 }], ['message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: 5 } }], ['message_stop', {}],
].map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify({ type: e, ...d })}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });

test('a check runs, is saved, and sends no names', async (t) => {
  const r = await run(t, { ai: sse(JSON.stringify({ summary: 'S1 is fine', strengths: [], weaknesses: [], students: [], second_look: [] })) });
  assert.equal(r.body.report.summary, '{{u1}} is fine');
  const sent = String(r.calls.find(([u]) => u.includes('anthropic'))[1].body);
  assert.ok(!/Maya|Ruiz|Neil|Zo/.test(sent));
  assert.match(sent, /claude-opus-5-6/);
  const saved = r.calls.find(([u, i]) => u.includes('/class_checks') && i.method === 'POST');
  assert.equal(JSON.parse(saved[1].body).class_id, id);
});

test('refusals happen before anything is sent to the AI', async (t) => {
  const never = () => { throw new Error('called the AI'); };
  assert.equal((await run(t, { user: false, ai: never })).status, 401);
  assert.equal((await run(t, { start: 'limit', ai: never })).status, 429);
  assert.equal((await run(t, { start: 'readonly', ai: never })).status, 403);
  assert.equal((await run(t, { rows: { classes: [] }, ai: never })).status, 404);
  assert.equal((await run(t, { rows: { submissions: [] }, ai: never })).status, 422);
  assert.equal((await handleClassCheck(post({ class: id }, { origin: 'https://evil.test' }), env)).status, 403);
});

test('a cut-off answer is an error, not a report', async (t) => {
  const r = await run(t, { ai: sse('{"summary":', 'max_tokens') });
  assert.ok(r.body.error && !r.body.report);
  assert.ok(!r.calls.some(([u, i]) => u.includes('/class_checks') && i.method === 'POST'));
});
