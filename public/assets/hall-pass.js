// Teacher Hub > Hall Pass.
// Students ask from the Student Hub. The request pops up here on whatever tab the teacher is on,
// and the time away runs from Approve until the student taps "I'm back".
// The hub calls HallPass.init(helpers) once. Tables and rules: supabase/migrations/20261223000000_hall_passes.sql
(function () {
  const POLL = 5000;
  const RANGES = [['today', 'Today'], ['week', 'Last 7 days'], ['month', 'Last 30 days'], ['year', 'Last 12 months']];
  let h = null;
  let open = [];            // waiting or out, oldest first
  let log = null;           // passes in the picked range, newest first
  let logErr = '';
  let skew = 0;             // database clock minus this device's clock
  let ready = false;
  let netErr = false;
  const later = new Set();  // requests whose pop-up the teacher closed
  const busy = new Set();
  let popEl = null;
  const f = { range: 'today', cls: '', stu: '' };
  let logSeq = 0;

  const $ = (id) => document.getElementById(id);
  const onTab = () => location.hash.slice(1) === 'hallpass';
  const now = () => Date.now() + skew;
  const waiting = () => open.filter((p) => p.status === 'requested');
  const out = () => open.filter((p) => p.status === 'out');
  const time = (d) => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const date = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const clock = (from) => {
    const s = Math.max(0, Math.floor((now() - new Date(from)) / 1000)), m = Math.floor(s / 60);
    return (m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
  };
  const mins = (p) => (p.status === 'returned' ? Math.max(1, Math.round((new Date(p.returned_at) - new Date(p.left_at)) / 60000)) : null);
  const face = (p) => h.avatar({ name: p.name, col: h.esc(p.color || 'var(--y)') });
  const row = (p) => ({ ...p, name: (p.first_name + ' ' + (p.last_name || '')).trim(), color: p.avatar_color });

  // ------------------------------------------------------------- data

  let demo = null;
  function sample() {
    const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
    const c = h.classes()[0], kids = c ? h.students(c.id) : [];
    if (kids.length < 6) return [];
    const mk = (i, destination, status, asked, left, back) => ({
      id: 'demo' + i, class_id: c.id, class_name: c.name, student_id: kids[i].id, name: kids[i].name, color: kids[i].col, destination, status,
      requested_at: ago(asked), left_at: left == null ? null : ago(left), returned_at: back == null ? null : ago(back), returned_by: back == null ? null : 'student',
    });
    return [mk(0, 'Bathroom', 'requested', 0.3), mk(1, 'Water', 'out', 5, 4), mk(2, 'Bathroom', 'returned', 31, 30, 24), mk(3, 'Office', 'returned', 52, 51, 39), mk(4, 'Locker', 'denied', 64)];
  }

  async function poll() {
    if (h.live && !h.on()) { open = []; paint(); return; }
    try {
      if (h.live) {
        const r = await window.CB.hallOpen();
        if (!r) return;
        skew = new Date(r.now) - Date.now();
        const before = open.map((p) => p.id + p.status).join();
        open = r.passes.map(row);
        if (ready && onTab() && open.map((p) => p.id + p.status).join() !== before) loadLog();
      } else {
        demo = demo || sample();
        open = demo.filter((p) => ['requested', 'out'].includes(p.status));
      }
      ready = true; netErr = false;
    } catch (e) { netErr = true; }
    paint();
  }

  async function loadLog() {
    const seq = ++logSeq, d = new Date();
    d.setHours(0, 0, 0, 0);
    if (f.range === 'week') d.setDate(d.getDate() - 6);
    if (f.range === 'month') d.setDate(d.getDate() - 29);
    if (f.range === 'year') d.setFullYear(d.getFullYear() - 1);
    try {
      const rows = h.live
        ? (await window.CB.hallLog(d.toISOString())).map((p) => row({ ...p, ...p.students, class_name: p.classes ? p.classes.name : '' }))
        : (demo || (demo = sample())).filter((p) => p.status !== 'requested');
      if (seq !== logSeq) return;   // the teacher picked another range meanwhile
      log = rows; logErr = '';
    } catch (e) { if (seq !== logSeq) return; logErr = e.message; }
    paintLog();
  }

  async function decide(id, action) {
    const p = open.find((x) => x.id === id);
    if (!p || busy.has(id)) return;
    busy.add(id); paint();
    try {
      if (h.live) await window.CB.hallDecide(id, action);
      else {
        const t = new Date().toISOString();
        Object.assign(p, action === 'approve' ? { status: 'out', left_at: t } : action === 'deny' ? { status: 'denied' } : { status: 'returned', returned_at: t, returned_by: 'teacher' });
      }
      h.toast(action === 'approve' ? `${p.name} can go` : action === 'deny' ? `${p.name} was told not right now` : `${p.name} is back`);
    } catch (e) { h.toast(e.message); }
    busy.delete(id);
    await poll();
    if (onTab()) loadLog();
  }

  // ------------------------------------------------------------- drawing

  const ask = (p) => `<div class="acts"><button class="btn sm m" data-hp="approve" data-id="${p.id}" ${busy.has(p.id) ? 'disabled' : ''}>Approve</button><button class="btn sm" data-hp="deny" data-id="${p.id}" ${busy.has(p.id) ? 'disabled' : ''}>Deny</button></div>`;

  function liveHTML() {
    if (!ready) return `<div class="box pad"><p style="margin:0;font-weight:700">${netErr ? 'Can’t reach hall passes right now. Trying again…' : 'Loading…'}</p></div>`;
    const w = waiting(), o = out();
    return `${netErr ? '<p role="status" style="font-weight:700">Connection lost. This list may be out of date.</p>' : ''}<div class="grid g2">
<div class="box pad"><div class="sec"><h2>Waiting for you</h2><span class="chip">${w.length}</span></div><div class="list">${w.map((p) => `<div class="li hp-li">${face(p)}<div class="nm">${h.esc(p.name)}<div class="sub">${h.esc(p.destination)} · ${h.esc(p.class_name)} · asked ${time(p.requested_at)}</div></div>${ask(p)}</div>`).join('') || '<p style="margin:0">No requests right now.</p>'}</div></div>
<div class="box pad"><div class="sec"><h2>Out now</h2><span class="chip">${o.length}</span></div><div class="list">${o.map((p) => `<div class="li hp-li">${face(p)}<div class="nm">${h.esc(p.name)}<div class="sub">${h.esc(p.destination)} · ${h.esc(p.class_name)} · left ${time(p.left_at)}</div></div><span class="hp-time" data-hpt="${p.left_at}">${clock(p.left_at)}</span><div class="acts"><button class="btn sm" data-hp="back" data-id="${p.id}" ${busy.has(p.id) ? 'disabled' : ''}>Mark back</button></div></div>`).join('') || '<p style="margin:0">Everyone is in class.</p>'}</div></div></div>`;
  }

  const shown = () => (log || []).filter((p) => (!f.cls || p.class_id === f.cls) && (!f.stu || p.student_id === f.stu));
  const away = (p) => (p.status === 'returned' ? mins(p) + ' min' : p.status === 'out' ? 'Still out' : p.status === 'denied' ? 'Not approved' : 'Didn’t sign back in');
  function logHTML() {
    if (logErr) return `<p>${h.esc(logErr)}</p><button class="btn sm" data-hp="reload">Try again</button>`;
    if (!log) return '<p style="font-weight:700;margin:0">Loading…</p>';
    const L = shown(), went = L.filter((p) => p.status !== 'denied'), total = went.reduce((a, p) => a + (mins(p) || 0), 0), done = went.filter((p) => mins(p));
    if (!L.length) return '<p style="margin:0">No hall passes for this choice yet.</p>';
    return `<p style="font-weight:700;margin:0 0 10px">${went.length} pass${went.length === 1 ? '' : 'es'}${done.length ? ` · ${total} min out of class · ${Math.round(total / done.length)} min on average` : ''}</p>
<div class="scroll"><table><thead><tr><th>Student</th><th>Class</th><th>Where</th><th>Date</th><th>Left</th><th>Back</th><th>Gone for</th></tr></thead><tbody>${L.map((p) => `<tr><td><b>${h.esc(p.name)}</b></td><td>${h.esc(p.class_name)}</td><td>${h.esc(p.destination)}</td><td>${date(p.requested_at)}</td><td>${p.left_at ? time(p.left_at) : '—'}</td><td>${p.returned_at ? time(p.returned_at) + (p.returned_by === 'teacher' ? ' (marked by you)' : '') : '—'}</td><td><b>${away(p)}</b></td></tr>`).join('')}</tbody></table></div>`;
  }
  function studentOptions() {
    const seen = new Map();
    h.classes().filter((c) => !f.cls || c.id === f.cls).forEach((c) => h.students(c.id).forEach((s) => seen.set(s.id, s.name)));
    (log || []).filter((p) => !f.cls || p.class_id === f.cls).forEach((p) => { if (!seen.has(p.student_id)) seen.set(p.student_id, p.name); });
    if (f.stu && !seen.has(f.stu)) f.stu = '';
    return '<option value="">All students</option>' + [...seen].sort((a, b) => a[1].localeCompare(b[1])).map(([id, n]) => `<option value="${id}" ${id === f.stu ? 'selected' : ''}>${h.esc(n)}</option>`).join('');
  }

  function view() {
    if (f.cls && !h.classes().some((c) => c.id === f.cls)) f.cls = '';
    setTimeout(loadLog);
    return `<div class="head"><div><h1>Hall Pass</h1><p>Students ask from their Student Hub. Approve a request and the time starts. It stops when they tap “I’m back.”</p></div></div>
<div id="hpLive">${liveHTML()}</div>
<div class="box pad" style="margin-top:22px"><div class="sec"><h2>Log</h2><button class="btn sm" data-hp="csv">Download log</button></div>
<div class="hp-tools"><select id="hpRange" aria-label="Dates">${RANGES.map(([v, n]) => `<option value="${v}" ${v === f.range ? 'selected' : ''}>${n}</option>`).join('')}</select><select id="hpCls" aria-label="Class"><option value="">All classes</option>${h.classes().map((c) => `<option value="${c.id}" ${c.id === f.cls ? 'selected' : ''}>${h.esc(c.name)}</option>`).join('')}</select><select id="hpStu" aria-label="Student">${studentOptions()}</select></div>
<div id="hpLog">${logHTML()}</div></div>`;
  }

  const badge = () => { const n = h && h.on() ? waiting().length : 0; return `<span class="hp-n" data-hpn ${n ? '' : 'hidden'}>${n}</span>`; };

  // Only touches the hall pass parts, so a new request never interrupts what the teacher is typing.
  // The running clocks are left out of the comparison, so buttons aren't redrawn under the teacher's finger.
  function set(el, html) {
    const key = html.replace(/(data-hpt="[^"]*">)[^<]*/g, '$1');
    if (el && el._hp !== key) { el._hp = key; el.innerHTML = html; }
  }
  function paint() {
    const w = h.on() ? waiting() : [], o = h.on() ? out() : [];
    document.querySelectorAll('[data-hpn]').forEach((e) => { e.hidden = !w.length; e.textContent = w.length; });
    const top = $('hpTop');
    if (top) { top.hidden = !w.length && !o.length; top.textContent = w.length ? `${w.length} hall pass request${w.length === 1 ? '' : 's'}` : `${o.length} out`; }
    if (onTab()) set($('hpLive'), liveHTML());
    // An open dialog makes the rest of the page unclickable, so the pop-up moves inside it.
    const dlg = $('dlg'), home = dlg && dlg.open ? dlg : document.body;
    if (popEl.parentNode !== home) home.append(popEl);
    const pop = onTab() ? [] : w.filter((p) => !later.has(p.id));
    set(popEl, pop.slice(0, 3).map((p) => `<div class="box hp-card"><div class="hp-who">${face(p)}<div class="nm"><small>Hall pass request</small><b>${h.esc(p.name)}</b><span>${h.esc(p.destination)} · ${h.esc(p.class_name)}</span></div><button class="hp-x" data-hp="later" data-id="${p.id}" aria-label="Close and decide later">✕</button></div>${ask(p)}</div>`).join('')
      + (pop.length > 3 ? `<a class="btn sm" href="#hallpass">See ${pop.length - 3} more</a>` : ''));
  }
  function paintLog() { if (!onTab()) return; set($('hpLog'), logHTML()); const s = $('hpStu'); if (s && document.activeElement !== s) s.innerHTML = studentOptions(); }

  function csv() {
    const L = shown();
    if (!L.length) { h.toast('There is nothing to download yet'); return; }
    // A leading = + - or @ would run as a formula in Excel or Sheets.
    const q = (v) => '"' + String(v == null ? '' : v).replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""') + '"';
    const rows = [['Student', 'Class', 'Where', 'Date', 'Left', 'Back', 'Minutes gone', 'Result'], ...L.map((p) => [p.name, p.class_name, p.destination, new Date(p.requested_at).toLocaleDateString('en-US'), p.left_at ? time(p.left_at) : '', p.returned_at ? time(p.returned_at) : '', mins(p), { returned: p.returned_by === 'teacher' ? 'Marked back by teacher' : 'Signed back in', out: 'Still out', denied: 'Not approved', no_return: 'Didn’t sign back in' }[p.status]])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' }));
    a.download = 'hall-pass-log.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function init(helpers) {
    h = helpers;
    popEl = document.createElement('div');
    popEl.className = 'hp-pop'; popEl.setAttribute('role', 'status');
    document.body.append(popEl);
    $('dlg').addEventListener('close', paint);
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-hp]');
      if (!b) return;
      const a = b.dataset.hp;
      if (a === 'later') { later.add(b.dataset.id); paint(); } else if (a === 'csv') csv(); else if (a === 'reload') loadLog(); else decide(b.dataset.id, a);
    });
    document.addEventListener('change', (e) => {
      const id = e.target.id, v = e.target.value;
      if (id === 'hpRange') { f.range = v; log = null; paintLog(); loadLog(); }
      if (id === 'hpCls') { f.cls = v; $('hpStu').innerHTML = studentOptions(); paintLog(); }
      if (id === 'hpStu') { f.stu = v; paintLog(); }
    });
    addEventListener('hashchange', paint);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
    setInterval(() => document.querySelectorAll('[data-hpt]').forEach((e) => { e.textContent = clock(e.dataset.hpt); }), 1000);
    // One request at a time, so a slow connection never stacks them up.
    let n = 0;
    (async function loop() {
      if (!document.hidden || n++ % 6 === 0) await poll();
      setTimeout(loop, POLL);
    })();
  }

  window.HallPass = { init, view, badge };
})();
