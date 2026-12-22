// The page a substitute opens from their one-day link: /sub/#<token>.
// The token stays after the #, so it's never sent to the web server or saved in its logs.
// Everything here is read-only except the note at the bottom.
// Teachers can open /sub/?preview=<pass id> to check it on any day.
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const previewId = new URLSearchParams(location.search).get('preview');
  const token = location.hash.slice(1);
  const live = window.CB && window.CB.live;
  let data = null, cls = null, notes = {}, timer = null, dirty = false, saving = false;

  const min = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
  const time = (t) => { const m = min(t); return m === null ? '' : `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'AM' : 'PM'}`; };
  const longDay = (d) => new Date(d + 'T12:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const card = (title, text) => (text ? `<div class="box"><h3>${title}</h3><p class="txt">${esc(text)}</p></div>` : '');

  const SAMPLE = {
    ok: true, sub_name: 'Pat Lee', day: localDay(), message: 'Thanks for covering! Period 1 is lively but kind.', teacher: { name: 'Ms. Rivera', school: 'Sample Middle School' },
    general: { start: 'Roster and supplies are on my desk. Take attendance in the first five minutes.', contacts: 'Front office ext. 2100.', emergency: 'Follow the red folder by the door.' },
    schedule: { name: 'Regular day', blocks: [{ label: 'P1', start: '07:45', end: '08:40', what: 'p1' }, { label: 'P2', start: '08:46', end: '09:34', what: 'prep' }] },
    links: [{ title: 'Kahoot!', url: 'https://kahoot.com', category: '' }], notes: [],
    classes: [{ id: 'p1', name: 'P1', course: 'Digital Design', plan: { plan: 'Students finish type posters and submit by the end of class.', early: 'Play any practice game in the Arcade.', helpers: 'Ava B.' },
      assignments: [{ title: 'Type poster', due_at: null }], seating: { layout: { items: [{ id: 'b', kind: 'board', x: 50, y: 6, r: 0, n: 4 }, { id: 't1', kind: 'round', x: 50, y: 40, r: 0, n: 6 }] }, seats: { 't1.0': 's1', 't1.2': 's2' } },
      students: [{ id: 's1', first: 'Ava', last: 'Brown', color: '#8EE6A6' }, { id: 's2', first: 'Mateo', last: 'Ruiz', color: '#F5CB2E' }] }],
  };

  const WHY = {
    invalid: ['This link doesn’t work', 'Check that you copied the whole link, or ask the teacher or front office for a new one.'],
    off: ['This link was turned off', 'Ask the teacher or front office for a new one.'],
    ended: ['This link has ended', 'Substitute links work for one day. Any note you left is saved for the teacher. Thank you!'],
  };
  function stop(title, text) {
    data = null; $('print').hidden = true;
    $('main').innerHTML = `<div class="box" style="max-width:560px"><h1 style="font-size:32px">${title}</h1><p>${text}</p></div>`;
  }
  function refuse(r) {
    if (r.error === 'early') stop('You’re early', `This link opens on ${longDay(r.day)}. Come back that day.`);
    else stop(...(WHY[r.error] || WHY.invalid));
  }

  const WHAT = { class: '', prep: 'Prep', lunch: 'Lunch', recess: 'Recess', specials: 'Specials', break: 'Break', duty: 'Duty' };
  function schedule() {
    let blocks = data.schedule ? data.schedule.blocks : data.classes.filter((c) => c.start && c.end).map((c) => ({ label: c.name, start: c.start, end: c.end, what: c.id }));
    if (!blocks.length) return '';
    blocks = [...blocks].sort((a, b) => min(a.start) - min(b.start));
    const d = new Date(), now = d.getHours() * 60 + d.getMinutes(), today = data.day === localDay();
    return `<section><h2>Today’s schedule${data.schedule ? ` <span class="sub">${esc(data.schedule.name)}</span>` : ''}</h2><div class="box">${blocks.map((b) => {
      const c = data.classes.find((x) => x.id === b.what), on = today && now >= min(b.start) && now < min(b.end);
      const what = c ? c.course : WHAT[b.what] || '';
      return `<div class="li${on ? ' now' : ''}"><b>${esc(b.label)}${what && what !== b.label ? ` <span class="sub">${esc(what)}</span>` : ''}${on ? ' <span class="chip">Now</span>' : ''}</b><span>${time(b.start)} – ${time(b.end)}</span></div>`;
    }).join('')}</div></section>`;
  }

  function seating(c) {
    if (!c.seating || !(c.seating.layout.items || []).length) return '';
    const names = Object.fromEntries(c.students.map((s) => [s.id, `${s.first} ${s.last}`.trim()]));
    const seats = window.OCSeating.prune(c.seating.layout, c.seating.seats, Object.keys(names));
    return `<div class="box" style="margin-top:18px;break-inside:avoid"><h3 style="margin-bottom:12px">Seating chart</h3>${window.OCSeating.roomHTML(c.seating.layout, seats, names, { readOnly: true, id: 'room-' + esc(c.id) })}</div>`;
  }

  function classView(id) {
    const c = data.classes.find((x) => x.id === id);
    if (!c) return '<p>No classes to show.</p>';
    const p = c.plan || {};
    const plans = card('What to do in class', p.plan) + card('If they finish early', p.early) + card('Helpful students', p.helpers);
    return `<div class="grid">${plans || '<div class="box"><p style="margin:0">No plan was written for this class. Check with the front office.</p></div>'}
${c.assignments.length ? `<div class="box"><h3>Current assignments</h3>${c.assignments.map((a) => `<div class="li"><b>${esc(a.title)}${a.description ? `<br><span class="sub txt">${esc(a.description)}</span>` : ''}</b><span class="sub">${a.due_at ? 'Due ' + new Date(a.due_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''}</span></div>`).join('')}</div>` : ''}</div>
${seating(c)}
<div class="box" style="margin-top:18px"><h3>Roster <span class="sub">${c.students.length} student${c.students.length === 1 ? '' : 's'}</span></h3><div class="kids">${c.students.map((s) => {
      const more = [];
      if (data.show_grades) { more.push(s.average === null ? 'No grade yet' : s.average + '%'); if (s.missing.length) more.push('Missing: ' + s.missing.join(', ')); }
      if (data.show_points) more.push(s.points + ' points');
      return `<div class="li"><span class="av" style="background:${/^#[0-9a-f]{3,8}$/i.test(s.color) ? s.color : '#F5CB2E'}">${esc((s.first[0] || '') + (s.last[0] || ''))}</span><b>${esc(s.first)} ${esc(s.last)}${more.length ? `<br><span class="sub">${esc(more.join(' · '))}</span>` : ''}</b></div>`;
    }).join('') || '<p>No students on this roster yet.</p>'}</div></div>`;
  }
  function drawClass() {
    $('class').innerHTML = classView(cls);
    document.querySelectorAll('[data-cls]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.cls === cls));
  }

  function draw() {
    const g = data.general;
    $('who').textContent = `Substitute view for ${data.teacher.name}`;
    $('print').hidden = false;
    $('main').innerHTML = `${previewId ? '<p class="chip" style="display:inline-block;margin:0 0 16px">Preview. This is what your sub sees.</p>' : ''}
<h1>Welcome, ${esc(data.sub_name)}</h1><p style="margin:8px 0 0">${longDay(data.day)}${data.teacher.school ? ' · ' + esc(data.teacher.school) : ''}. This page works today only.</p>
${data.message ? `<div class="box" style="margin-top:18px;background:var(--m);color:var(--k)"><h3>A message from ${esc(data.teacher.name)}</h3><p class="txt">${esc(data.message)}</p></div>` : ''}
${g.start || g.routines || g.contacts || g.emergency ? `<section><h2>The whole day</h2><div class="grid">${card('Start here', g.start)}${card('Rules and routines', g.routines)}${card('Who to ask for help', g.contacts)}${card('Emergency', g.emergency)}</div></section>` : ''}
${schedule()}
<section><h2>Classes</h2><div class="row classes" role="group" aria-label="Class" style="margin-bottom:16px">${data.classes.map((c) => `<button class="btn" type="button" data-cls="${esc(c.id)}">${esc(c.name)}${c.course ? ' · ' + esc(c.course) : ''}</button>`).join('')}</div><div id="class"></div></section>
${data.links.length ? `<section><h2>Links</h2><div class="row">${data.links.filter((l) => /^https?:\/\//i.test(l.url)).map((l) => `<a class="btn" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.title)}</a>`).join('')}</div></section>` : ''}
<section id="note"><h2>Your notes for ${esc(data.teacher.name)}</h2><div class="box"><p style="margin:0">Before you leave, write how the day went. ${esc(data.teacher.name)} keeps these notes for the school year. You can change them until the end of today.</p>
${[['', 'The whole day'], ...data.classes.map((c) => [c.id, c.name + (c.course ? ' · ' + c.course : '')])].map(([id, n]) => `<label>${esc(n)}<textarea data-note="${esc(id)}" maxlength="5000" ${previewId ? 'disabled' : ''} placeholder="${id ? 'What got done, who was absent, anything to follow up on' : 'How did it go overall?'}">${esc(notes[id] || '')}</textarea></label>`).join('')}
<div class="row" style="margin-top:14px"><button class="btn y" type="button" id="save" ${previewId ? 'disabled' : ''}>Save notes</button><span id="saved" role="status" style="font-weight:700">${data.notes_at ? 'Saved' : ''}</span></div></div></section>`;
    drawClass();
  }

  const say = (t) => { const el = $('saved'); if (el) el.textContent = t; };
  async function save() {
    clearTimeout(timer);
    if (saving) return;
    if (!live) { dirty = false; say('Sample page: notes aren’t saved.'); return; }
    saving = true; dirty = false; say('Saving…');
    let ok = false;
    try {
      const r = await window.CB.subSaveNote(token, Object.entries(notes).map(([id, text]) => ({ class_id: id || null, text })));
      ok = r.ok;
      if (!ok) say('Not saved. ' + (WHY[r.error] ? WHY[r.error][0] + '. Copy your notes before you close this page.' : 'Try a shorter note.'));
    } catch (e) { say('Not saved. ' + e.message); }
    saving = false;
    if (!ok) dirty = true;
    else if (dirty) save();
    else say('Saved. Thank you!');
  }

  // Hide everything once the day ends or the teacher turns the link off, even if the page stays open.
  async function recheck() {
    if (!live || previewId || !data || dirty || saving) return;
    try { const r = await window.CB.subView(token); if (!r.ok) refuse(r); } catch (e) { if (new Date(data.expires_at) <= new Date()) refuse({ error: 'ended' }); }
  }

  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-cls]');
    if (c) { cls = c.dataset.cls; drawClass(); }
    if (e.target.id === 'save') save();
    if (e.target.id === 'print') print();
  });
  document.addEventListener('input', (e) => {
    if (e.target.dataset.note === undefined) return;
    notes[e.target.dataset.note] = e.target.value; dirty = true; say('');
    clearTimeout(timer); timer = setTimeout(save, 1500);
  });
  // Print every class, not only the one on screen.
  addEventListener('beforeprint', () => { if (data) $('class').innerHTML = data.classes.map((c) => `<h2 style="margin:22px 0 10px">${esc(c.name)}</h2>${classView(c.id)}`).join(''); });
  addEventListener('afterprint', () => { if (data) drawClass(); });
  addEventListener('beforeunload', (e) => { if (dirty || saving) e.preventDefault(); });
  addEventListener('hashchange', () => location.reload());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) recheck(); });
  setInterval(recheck, 120000);

  (async () => {
    try {
      let r;
      if (!live) r = SAMPLE;
      else if (previewId) {
        if (!(await window.CB.session())) { location.href = '/login.html?next=' + encodeURIComponent('/teacher/#subs'); return; }
        r = (await window.CB.subPreview(previewId)) || { error: 'invalid' };
      } else r = await window.CB.subView(token);
      if (!r.ok) { refuse(r); return; }
      data = r; cls = (r.classes[0] || {}).id;
      r.notes.forEach((n) => { notes[n.class_id || ''] = n.text; });
      draw();
    } catch (e) { stop('Couldn’t open this page', esc(e.message)); }
  })();
})();
