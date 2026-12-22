// Teacher Hub > Sub Plans and Subs.
// Sub Plans: the plan a substitute reads, saved as the teacher types.
// Subs: one-day, view-only links for substitutes, and the notes subs leave, kept all year.
// The hub calls Subs.init(helpers) once. What the sub sees is public/sub/index.html.
(function () {
  const GENERAL = [
    ['start', 'Start here', 'Where to find the room key, roster and supplies. How to take attendance.'],
    ['routines', 'Rules and routines', 'Phones, restroom passes, seating, how you get the class’s attention.'],
    ['contacts', 'Who to ask for help', 'Front office ext., a teacher next door, tech help.'],
    ['emergency', 'Emergency', 'Where the emergency folder is, the evacuation route and who to call.'],
  ];
  const PER_CLASS = [
    ['plan', 'What to do in class', 'Warm-up, main activity, what to collect at the end.'],
    ['early', 'If they finish early', 'Reading, a practice game, unfinished work.'],
    ['helpers', 'Helpful students', 'Students who know the routines.'],
  ];
  let h = null;
  let st = { phase: 'new', plan: { general: {}, classes: {} }, passes: [], error: '' };
  let q = '';
  let status = '';
  let loading = false;

  const sample = () => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return h.today(d); };
    const ids = h.classes().map((c) => c.id), name = (h.classes()[0] || {}).name || 'P1';
    return {
      plan: {
        general: { start: 'Roster and supplies are on my desk. Take attendance in the first five minutes.', emergency: 'Follow the red folder by the door. Front office ext. 2100.' },
        classes: ids[0] ? { [ids[0]]: { plan: 'Students finish type posters and submit by the end of class.', early: 'Play any practice game in the Arcade.', helpers: 'Ava B.' } } : {},
      },
      passes: [
        { id: 'demo', sub_name: 'Pat Lee', day: day(1), class_ids: ids, show_links: true, message: '', notes: [], starts_at: day(1) + 'T00:00', expires_at: day(2) + 'T00:00' },
        { id: 'demo2', sub_name: 'Morgan Diaz', day: day(-21), class_ids: ids, message: '', opened_at: day(-21), starts_at: day(-21) + 'T00:00', expires_at: day(-20) + 'T00:00', notes_at: day(-21) + 'T15:10',
          notes: [{ class_id: null, class_name: '', text: 'Great day overall. The projector took a few minutes to warm up.' }, { class_id: ids[0], class_name: name, text: 'Everyone finished the warm-up. Three students still need time on their posters.' }] },
      ],
    };
  };

  async function load() {
    if (loading) return;
    loading = true;
    try {
      const r = h.live ? await window.CB.loadSubs() : sample();
      st.passes = r.passes;
      if (!dirty && !saving) st.plan = r.plan;   // never drop what the teacher is typing
      st.phase = 'ready'; st.error = '';
    } catch (e) {
      if (st.phase === 'ready') h.toast(e.message);
      else { st.phase = 'error'; st.error = e.message; }
    }
    loading = false;
    redraw();
  }
  const onTab = () => ['subplans', 'subs'].includes(location.hash.slice(1));
  const redraw = () => { if (onTab()) h.render(); };
  function gate() {
    if (st.phase === 'ready') return '';
    if (st.phase === 'error') return `<div class="box pad"><h2>Couldn’t load your subs</h2><p>${h.esc(st.error)}</p><button class="btn y" data-sub="retry">Try again</button></div>`;
    if (st.phase === 'new') setTimeout(load);
    return '<p style="font-weight:700">Loading…</p>';
  }

  const longDay = (d) => new Date(d + 'T12:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const chip = (t, bg) => `<span class="chip" style="background:${bg};color:var(--k)">${t}</span>`;
  const ended = (p) => new Date(p.expires_at) <= new Date();
  const working = (p) => !ended(p) && !p.revoked_at && new Date(p.starts_at) <= new Date();
  const classNames = (p) => {
    const all = h.classes(), mine = all.filter((c) => p.class_ids.includes(c.id));
    return mine.length === all.length ? 'All classes' : mine.map((c) => c.name).join(', ') || 'Deleted classes';
  };

  // ------------------------------------------------------------- Sub Plans

  const field = (scope, [key, label, hint], value) => `<div class="box pad"><label style="display:grid;gap:8px"><span style="font-family:'Papernotes';font-size:18px">${label}</span><textarea data-subplan="${scope}" data-key="${key}" rows="4" maxlength="4000" placeholder="${hint}">${h.esc(value || '')}</textarea></label></div>`;

  function planView() {
    const g = gate(), cls = h.classes(), c = cls.find((x) => x.id === h.current());
    const head = `<div class="head"><div><h1>Sub Plans</h1><p>Write it once and update it before you’re out. Subs always see the latest version.</p></div><button class="btn y" data-sub="new">Give a sub access</button></div>`;
    if (g) return head + g;
    const mine = (c && st.plan.classes[c.id]) || {};
    return `${head}
<p class="sub" id="subSave" role="status" style="font-weight:700;margin:0 0 14px">${status || 'Changes save as you type.'}</p>
<div class="sec"><h2>For the whole day</h2></div>
<div class="grid g2">${GENERAL.map((f) => field('general', f, st.plan.general[f[0]])).join('')}</div>
${c ? `<div class="sec" style="margin-top:26px"><div><h2>For ${h.esc(c.name)}</h2><p class="sub" style="margin:4px 0 0">${cls.length > 1 ? 'Pick another class at the top to write its plan.' : ''}</p></div>${cls.length > 1 ? `<button class="btn sm" data-sub="copyall">Use this plan for every class</button>` : ''}</div>
<div class="grid g3">${PER_CLASS.map((f) => field(c.id, f, mine[f[0]])).join('')}</div>` : '<p>Add a class in setup to write its plan.</p>'}
<p class="sub" style="margin-top:16px">Anyone with a sub link can read this. Share medical, IEP or custody details in person or through the office instead.</p>`;
  }

  // Saves run one at a time, so an older save can't land after a newer one.
  let timer = null, saving = false, dirty = false;
  function setStatus(t) { status = t; const el = document.getElementById('subSave'); if (el) el.textContent = t; }
  function queueSave() { dirty = true; setStatus('Saving…'); clearTimeout(timer); timer = setTimeout(savePlan, 700); }
  async function savePlan() {
    clearTimeout(timer);
    if (saving || !dirty) return;
    if (!h.live) { dirty = false; setStatus('Preview only: this isn’t saved.'); return; }
    saving = true; dirty = false;
    try { await window.CB.saveSubPlan(st.plan); if (!dirty) setStatus('Saved'); }
    catch (e) { setStatus('Not saved. ' + e.message); }
    saving = false;
    if (dirty) savePlan();
  }

  // ------------------------------------------------------------------ Subs

  function passRow(p) {
    const s = p.revoked_at ? chip('Turned off', '#E4DCC8') : working(p) ? chip('Works today', 'var(--m)') : chip('Works that day only', 'var(--y)');
    const extra = [p.show_grades && 'grades', p.show_points && 'points'].filter(Boolean);
    return `<div class="li" style="flex-wrap:wrap"><div class="nm" style="min-width:200px">${h.esc(p.sub_name)}<div class="sub">${longDay(p.day)} · ${h.esc(classNames(p))}${extra.length ? ' · can see ' + extra.join(' and ') : ''}${p.opened_at ? ' · opened' : ''}</div></div>${s}
<span style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn sm" style="color:inherit" href="/sub/?preview=${encodeURIComponent(p.id)}" target="_blank" rel="noopener">Preview</a><button class="btn sm" data-sub="renew" data-id="${h.esc(p.id)}">New link</button>${p.revoked_at ? '' : `<button class="btn sm" data-sub="revoke" data-id="${h.esc(p.id)}">Turn off</button>`}</span></div>`;
  }

  function noteCard(p) {
    return `<article class="box pad"><div class="sec"><div><h3>${h.esc(p.sub_name)}</h3><p class="sub" style="margin:4px 0 0">${longDay(p.day)} · ${h.esc(classNames(p))}</p></div><button class="btn sm" data-sub="delete" data-id="${h.esc(p.id)}" aria-label="Delete ${h.esc(p.sub_name)}, ${longDay(p.day)}">✕</button></div>
${p.notes.length ? p.notes.map((n) => `<div style="margin-top:10px"><b>${h.esc(n.class_id ? n.class_name : 'The whole day')}</b><p style="margin:2px 0 0;white-space:pre-wrap;overflow-wrap:anywhere">${h.esc(n.text)}</p></div>`).join('') : `<p class="sub" style="margin:0">${p.revoked_at ? 'You turned this link off. ' : ''}No note left.</p>`}</article>`;
  }

  function noteList() {
    const list = st.passes.filter((p) => p.notes.length || ended(p));
    const hit = list.filter((p) => !q || [p.sub_name, longDay(p.day), ...p.notes.flatMap((n) => [n.class_name, n.text])].join(' ').toLowerCase().includes(q));
    if (!list.length) return '<div class="box pad"><p style="margin:0">When a sub leaves a note at the end of the day, it’s saved here for the whole school year.</p></div>';
    return hit.length ? `<div class="grid g2">${hit.map(noteCard).join('')}</div>` : '<p>No notes match.</p>';
  }

  function view() {
    const g = gate();
    const head = `<div class="head"><div><h1>Subs</h1><p>Give a substitute a private link that works for one day. They can look but not change anything, and their notes are saved here.</p></div><button class="btn y" data-sub="new">Give a sub access</button></div>`;
    if (g) return head + g;
    const open = st.passes.filter((p) => !ended(p)).sort((a, b) => a.day.localeCompare(b.day));
    return `${head}
<div class="box pad"><div class="sec"><h2>Sub links</h2><a class="btn sm" style="color:inherit" href="#subplans">Edit sub plans</a></div>${open.length ? `<div class="list">${open.map(passRow).join('')}</div>` : '<p style="margin:0">No subs coming up.</p>'}</div>
<div class="sec" style="margin:26px 0 12px"><h2>Notes from subs</h2><input class="search" id="subQ" type="search" placeholder="Search notes" aria-label="Search notes from subs" value="${h.esc(q)}"></div>
<div id="subNotes">${noteList()}</div>`;
  }

  function newPass() {
    const cls = h.classes();
    if (!cls.length) { h.toast('Add a class first'); return; }
    const box = (id, label, on) => `<label style="display:flex;gap:10px;align-items:center;padding:5px 0;font-weight:700"><input type="checkbox" ${id} ${on ? 'checked' : ''} style="width:18px;height:18px;flex:none">${label}</label>`;
    h.modal(`<h2>Give a sub access</h2>
<label class="f" style="margin-top:14px">Sub’s name<input id="spName" maxlength="80" autocomplete="off" placeholder="e.g. Pat Lee"></label>
<label class="f">Day<input id="spDay" type="date" min="${h.today()}" value="${h.today()}"></label>
<fieldset style="border:0;padding:0;margin:0 0 12px"><legend style="font-weight:700;font-size:14px;padding:0">Classes</legend>${cls.map((c) => box(`data-spclass="${h.esc(c.id)}"`, h.esc(c.name + (c.course ? ' · ' + c.course : '')), true)).join('')}</fieldset>
<fieldset style="border:0;padding:0;margin:0 0 12px"><legend style="font-weight:700;font-size:14px;padding:0">Also show</legend>${box('id="spLinks"', 'My Resources links', true)}${box('id="spGrades"', 'Grades and missing work', false)}${box('id="spPoints"', 'Praise and demerit points', false)}</fieldset>
<label class="f">Message for this sub (optional)<textarea id="spMsg" rows="3" maxlength="4000" placeholder="Anything special about this day"></textarea></label>
<p class="sub" style="margin:0 0 12px">They’ll also see your sub plan, bell schedule, seating charts, roster and assignments. They never see PINs, class codes or your account.</p>
<button class="btn y" data-sub="create">Make the link</button>`);
  }

  function showLink(p, token) {
    const url = location.origin + '/sub/#' + token;
    const mail = `mailto:?subject=${encodeURIComponent('Sub plans for ' + longDay(p.day))}&body=${encodeURIComponent(`Hi ${p.sub_name},\n\nHere is everything you need for ${longDay(p.day)}. The link works on that day only:\n${url}\n\nPlease leave a note at the end of the day.\n\nThank you!`)}`;
    h.closeModal();
    h.modal(`<h2>Link for ${h.esc(p.sub_name)}</h2><p>It works on <b>${longDay(p.day)}</b> only, from midnight to midnight. Copy it now, because it won’t be shown again. You can always make a new one.</p>
<label class="f">Private link<input id="spUrl" readonly value="${h.esc(url)}"></label>
<div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn y" data-sub="copy">Copy link</button><a class="btn" style="color:inherit" href="${h.esc(mail)}">Email it</a></div>
<p class="sub" style="margin:12px 0 0">Anyone with this link can open it that day, so send it only to your sub.</p>`);
  }

  async function act(b) {
    const a = b.dataset.sub, p = st.passes.find((x) => x.id === b.dataset.id);
    if (a === 'retry') { st.phase = 'new'; h.render(); return; }
    if (a === 'new') { newPass(); return; }
    if (a === 'copy') {
      const i = document.getElementById('spUrl'); i.select();
      navigator.clipboard?.writeText(i.value).then(() => h.toast('Link copied'), () => h.toast('Press Ctrl+C to copy'));
      return;
    }
    if (a === 'copyall') {
      const src = st.plan.classes[h.current()] || {};
      if (!confirm('Replace the plan for every class with this one?')) return;
      h.classes().forEach((c) => { st.plan.classes[c.id] = { ...src }; });
      queueSave(); h.toast('Copied to every class'); return;
    }
    if (a === 'create') {
      const v = (id) => document.getElementById(id);
      const req = {
        name: v('spName').value.trim(), day: v('spDay').value, tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        classes: [...document.querySelectorAll('[data-spclass]')].filter((e) => e.checked).map((e) => e.dataset.spclass),
        links: v('spLinks').checked, grades: v('spGrades').checked, points: v('spPoints').checked, message: v('spMsg').value.trim(),
      };
      if (!req.name) { h.toast('Type the sub’s name'); v('spName').focus(); return; }
      if (!req.day) { h.toast('Pick a day'); v('spDay').focus(); return; }
      if (!req.classes.length) { h.toast('Pick at least one class'); return; }
      if (!h.live) { h.closeModal(); h.toast('Sign in to make a sub link'); return; }
      b.disabled = true;
      try {
        await savePlan();
        const r = await window.CB.createSubPass(req);
        showLink({ sub_name: req.name, day: req.day }, r.token);
        load();
      } catch (e) { b.disabled = false; h.toast(e.message); }
      return;
    }
    if (!p) return;
    if (!h.live) { h.toast('Sign in to manage sub links'); return; }
    try {
      if (a === 'renew') {
        if (!confirm(`Make a new link for ${p.sub_name}? The old link stops working.`)) return;
        showLink(p, await window.CB.renewSubPass(p.id));
      } else if (a === 'revoke') {
        if (!confirm(`Turn off ${p.sub_name}’s link? They won’t be able to open it.`)) return;
        await window.CB.revokeSubPass(p.id); h.toast('Link turned off');
      } else if (a === 'delete') {
        if (!confirm(`Delete ${p.sub_name}’s record and notes for ${longDay(p.day)}? This can’t be undone.`)) return;
        await window.CB.deleteSubPass(p.id); h.toast('Deleted');
      } else return;
      load();
    } catch (e) { h.toast(e.message); }
  }

  document.addEventListener('click', (e) => { const b = e.target.closest('[data-sub]'); if (b && h) act(b); });
  document.addEventListener('input', (e) => {
    const d = e.target.dataset;
    if (e.target.id === 'subQ') { q = e.target.value.trim().toLowerCase(); document.getElementById('subNotes').innerHTML = noteList(); return; }
    if (!d.subplan) return;
    const to = d.subplan === 'general' ? st.plan.general : (st.plan.classes[d.subplan] = st.plan.classes[d.subplan] || {});
    to[d.key] = e.target.value;
    queueSave();
  });
  // Pick up new notes when the teacher opens the tab again.
  addEventListener('hashchange', () => { if (location.hash === '#subs' && st.phase === 'ready' && h.live) load(); });
  addEventListener('beforeunload', (e) => { if (h && h.live && (dirty || saving)) e.preventDefault(); });

  window.Subs = { init(helpers) { h = helpers; }, view, planView };
})();
