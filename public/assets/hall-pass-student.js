// Student Hub > Hall pass. Ask, wait for the teacher, go, then tap "I'm back".
// The hub calls HallPass.init(helpers) once. The database keeps the times, so closing the tab
// or signing in on another device doesn't lose the pass.
(function () {
  const PLACES = [['Bathroom', 'var(--y)'], ['Water', '#9ED8FF'], ['Nurse', 'var(--p)'], ['Office', 'var(--l)'], ['Library', 'var(--m)'], ['Locker', '#FFB38A'], ['Other', 'var(--soft)']];
  let h = null;
  let st = null;     // { on, now, pass }
  let skew = 0;
  let err = '';
  let busy = false;
  let seq = 0;

  const $ = (id) => document.getElementById(id);
  const now = () => Date.now() + skew;
  const time = (d) => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const clock = (from) => {
    const s = Math.max(0, Math.floor((now() - new Date(from)) / 1000)), m = Math.floor(s / 60);
    return (m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
  };
  const pass = () => (st && st.pass) || null;
  const active = () => { const p = pass(); return p && ['requested', 'out'].includes(p.status) ? p : null; };
  // The tab stays while a pass is open, even if the teacher just turned hall passes off.
  const on = () => (st ? st.on || !!active() : h ? h.on : true);

  // Sample preview: the "teacher" says yes after a few seconds.
  let demo = { on: true, pass: null };
  function pretend(action, destination) {
    const t = new Date().toISOString(), p = demo.pass;
    if (action === 'request') {
      const mine = demo.pass = { id: t, destination, status: 'requested', requested_at: t };
      setTimeout(() => { if (mine.status === 'requested') { mine.status = 'out'; mine.left_at = new Date().toISOString(); call(); } }, 4000);
    }
    if (action === 'cancel' && p) p.status = 'cancelled';
    if (action === 'back' && p) { p.status = 'returned'; p.returned_at = t; }
    return { ...demo, now: t };
  }

  async function call(action, destination) {
    const mine = ++seq;
    if (action) { busy = true; paint(); }
    try {
      const r = h.live ? await window.CB.studentHall(action, destination) : pretend(action, destination);
      if (!r && h.live) { location.replace('/login.html?role=student'); return; }
      if (action || mine === seq) {   // an older check must not undo a newer tap
        const was = on();
        st = r; skew = new Date(r.now) - Date.now(); err = '';
        if (on() !== was) h.render();
      }
    } catch (e) { if (action) err = e.message; }
    if (action) busy = false;
    paint();
  }

  function html() {
    const p = pass(), off = busy ? 'disabled' : '';
    const msg = err ? `<p role="alert" style="font-weight:700;margin:0 0 14px">${h.esc(err)}</p>` : '';
    if (!st) return '<div class="box pad"><p style="margin:0;font-weight:700">Loading…</p></div>';
    if (p && p.status === 'requested') return `<div class="box pad hp-big" style="background:var(--y);color:var(--k)">${msg}<h2>Waiting for ${h.esc(h.teacher)}</h2><p>You asked to go: <b>${h.esc(p.destination)}</b>. Stay in class until this says you can go.</p><button class="btn" data-hp="cancel" ${off}>Never mind</button></div>`;
    if (p && p.status === 'out') return `<div class="box pad hp-big" style="background:var(--m);color:var(--k)">${msg}<h2>You can go</h2><p><b>${h.esc(p.destination)}</b> · left at ${time(p.left_at)}</p><div class="hp-clock" data-hpt="${p.left_at}">${clock(p.left_at)}</div><p>Tap this as soon as you’re back in class.</p><button class="btn y hp-back" data-hp="back" ${off}>I’m back</button></div>`;
    const note = p && p.status === 'returned' ? `Welcome back! You were gone ${Math.max(1, Math.round((new Date(p.returned_at) - new Date(p.left_at)) / 60000))} min.`
      : p && p.status === 'denied' ? `Not right now. ${h.esc(h.teacher)} didn’t approve your last request.`
        : p && p.status === 'expired' ? 'Your last request wasn’t answered, so it ended. You can ask again.' : '';
    return `<div class="box pad">${msg}${note ? `<p role="status" style="font-weight:700;margin:0 0 14px">${note}</p>` : ''}<h2>Where do you need to go?</h2><div class="hp-places">${PLACES.map(([n, c]) => `<button data-hp="request" data-to="${n}" style="background:${c}${c === 'var(--soft)' ? ';color:var(--ink)' : ''}" ${off}>${n}</button>`).join('')}</div></div>`;
  }

  const view = () => `<div class="head"><div><h1>Hall pass</h1><p>Ask to leave class, then sign back in when you return. Your teacher sees when you left and how long you were gone.</p></div></div><div id="hpBox">${html()}</div>`;
  const chipText = (p) => (p.status === 'out' ? 'Out · ' + p.destination + ' · tap when back' : 'Hall pass: waiting');
  const chip = () => { const p = active(); return `<a class="chip" id="hpChip" href="#hallpass" ${p ? '' : 'hidden'}>${p ? chipText(p) : ''}</a>`; };

  function paint() {
    const b = $('hpBox'), s = html();
    if (b && b._hp !== s.replace(/(data-hpt="[^"]*">)[^<]*/, '$1')) { b.innerHTML = s; b._hp = s.replace(/(data-hpt="[^"]*">)[^<]*/, '$1'); }
    const c = $('hpChip'), p = active();
    if (c) { c.hidden = !p; c.textContent = p ? chipText(p) : ''; }
  }

  function init(helpers) {
    h = helpers;
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-hp]'); if (b && !busy) call(b.dataset.hp, b.dataset.to); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) call(); });
    setInterval(() => document.querySelectorAll('[data-hpt]').forEach((e) => { e.textContent = clock(e.dataset.hpt); }), 1000);
    // Check often while waiting for an answer, rarely otherwise.
    let n = 0;
    (async function loop() {
      const p = active(), every = p && p.status === 'requested' ? 1 : p ? 4 : 12;
      if (!busy && !document.hidden && n++ % every === 0) await call();
      setTimeout(loop, 5000);
    })();
  }

  window.HallPass = { init, view, chip, on };
})();
