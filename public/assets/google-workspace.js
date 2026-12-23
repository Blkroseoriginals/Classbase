// Teacher Hub > Google Workspace: connect Classroom, Drive and Calendar.
// The hub calls GoogleWorkspace.init(helpers) once and draws the tab with .view().
// Talks to src/google.js through CB.googleApi. With no accounts (preview), it shows
// the same cards and explains what each button does.
(function () {
  const SERVICES = {
    classroom: {
      name: 'Google Classroom', bg: 'var(--m)',
      pitch: 'Bring your class rosters in from Google Classroom, so you don’t type names.',
      access: 'Omnichalk can see your classes and student names. It can’t change anything in Classroom.',
    },
    drive: {
      name: 'Google Drive', bg: 'var(--y)',
      pitch: 'Give each student their own copy of an assignment file, and save gradebooks as Google Sheets.',
      access: 'Omnichalk can only open files it made. It can’t see the rest of your Drive.',
    },
    calendar: {
      name: 'Google Calendar', bg: 'var(--l)',
      pitch: 'See what’s coming up and send assignment due dates to your calendar.',
      access: 'Omnichalk can see your events. It only adds to its own “Omnichalk due dates” calendar.',
    },
  };
  let h = null;            // helpers from the hub
  let st = { phase: 'new', ready: false, conns: {}, courses: null, files: null, events: null, errs: {} };
  let importing = null;    // { classId, courseId } while the import window is open

  const chip = (text, bg) => `<span class="chip"${bg ? ` style="background:${bg};color:var(--k)"` : ''}>${text}</span>`;
  const safeUrl = (u) => (/^https:\/\//.test(u || '') ? h.esc(u) : '#');
  const errBox = (id) => (st.errs[id] ? `<p role="alert" style="margin:12px 0 0;font-weight:700">${h.esc(st.errs[id].message)}</p>` : '');
  const day = (iso, allDay) => {
    const d = new Date(allDay ? iso + 'T12:00:00' : iso);
    const date = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    return allDay ? date : `${date}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
  };

  function classroomBody(conn) {
    if (st.errs.classroom) return '';
    if (!st.courses) return '<p>Loading your Google classes…</p>';
    if (!st.courses.length) return '<p>This Google account doesn’t teach any active classes in Classroom.</p>';
    const classes = h.classes();
    if (!classes.length) return '<p>Add a class first, then import its roster here. <a href="/setup/">Add a class</a></p>';
    return `<div class="list">${classes.map((c) => {
      const linked = st.courses.find((g) => g.id === conn.links[c.id]);
      return `<div class="li"><span class="nm">${h.esc(c.name)}${c.course ? ' · ' + h.esc(c.course) : ''}<div class="sub">${c.names.length} student${c.names.length === 1 ? '' : 's'}${linked ? ' · linked to ' + h.esc(linked.name) : ''}</div></span><button class="btn sm" data-gw="pick" data-id="${h.esc(c.id)}">${linked ? 'Check for new students' : 'Import roster'}</button></div>`;
    }).join('')}</div>`;
  }

  function driveBody() {
    const cls = h.gradebook();
    const files = st.files && st.files.files;
    return `<button class="btn y" data-gw="save"${cls ? '' : ' disabled'}>Save ${h.esc(cls ? cls.name : '')} gradebook</button>
      <p class="sub" style="margin:8px 0 0">Saves a new Google Sheet each time. Switch classes at the top of the page.</p>
      ${files && files.length ? `<div class="list" style="margin-top:10px">${files.map((f) => `<div class="li"><span class="nm">${h.esc(f.name)}<div class="sub">${day(f.createdTime)}</div></span><a class="btn sm" style="color:inherit;text-decoration:none" href="${safeUrl(f.webViewLink)}" target="_blank" rel="noopener">Open</a></div>`).join('')}</div>` : ''}`;
  }

  function calendarBody() {
    const n = h.dueItems().length;
    const ev = st.events;
    return `<button class="btn y" data-gw="due"${n ? '' : ' disabled'}>${n ? `Send ${n} due date${n === 1 ? '' : 's'}` : 'No upcoming due dates'}</button>
      <h3 style="margin:18px 0 0">Next two weeks</h3>
      ${st.errs.calendar ? '' : !ev ? '<p>Loading your events…</p>' : ev.length ? `<div class="list">${ev.map((e) => `<div class="li"><span class="nm">${h.esc(e.title)}<div class="sub">${h.esc(day(e.start, e.allDay))}</div></span></div>`).join('')}</div>` : '<p>Nothing on your calendar.</p>'}`;
  }

  function card(id) {
    const s = SERVICES[id];
    const conn = st.conns[id];
    const broken = conn && st.errs[id] && st.errs[id].code === 'reconnect';
    const state = broken ? chip('Reconnect', 'var(--p)') : conn ? chip('Connected', 'var(--m)') : chip('Not connected');
    const canConnect = !h.live || st.ready;
    let body;
    if (conn && !broken) {
      body = `<p style="margin:0 0 12px">${conn.email ? `As <b>${h.esc(conn.email)}</b>` : 'Connected'}</p>
        ${{ classroom: () => classroomBody(conn), drive: driveBody, calendar: calendarBody }[id]()}${errBox(id)}
        <div style="margin-top:16px"><button class="btn sm" data-gw="off" data-id="${id}">Disconnect</button></div>`;
    } else {
      body = `<p style="margin:0 0 8px">${s.pitch}</p><p class="sub" style="margin:0 0 14px">${s.access}</p>
        <button class="btn y" data-gw="on" data-id="${id}"${canConnect ? '' : ' disabled'}>${broken ? 'Reconnect' : 'Connect'} ${s.name}</button>${errBox(id)}
        ${broken ? `<button class="btn sm" data-gw="off" data-id="${id}" style="margin-top:12px">Disconnect</button>` : ''}`;
    }
    return `<section class="box pad" style="background:linear-gradient(${s.bg} 12px,var(--card) 12px);padding-top:32px"><div class="sec" style="flex-wrap:wrap"><h2>${s.name}</h2>${state}</div>${body}</section>`;
  }

  function view() {
    let note = '';
    if (h.live && st.phase === 'new') load();
    if (h.live && st.phase === 'loading') return head() + '<p style="font-weight:700">Checking your Google connections…</p>';
    if (h.live && st.phase === 'failed') return head() + `<div class="box pad"><p style="margin-top:0">${h.esc(st.errs.all.message)}</p><button class="btn y" data-gw="retry">Try again</button></div>`;
    if (h.live && !st.ready) note = '<div class="box pad" style="margin-bottom:22px;border-style:dashed"><b>Coming soon.</b> Google connections aren’t switched on yet.</div>';
    return `${head()}${note}<div class="grid g3" style="align-items:start">${Object.keys(SERVICES).map(card).join('')}</div>`;
  }
  const head = () => '<div class="head"><div><h1>Google Workspace</h1><p>Connect the Google tools you already use. Connect one or all three, and disconnect any time.</p></div></div>';

  // -------------------------------------------------------------- data

  const redraw = () => { if (location.hash === '#google') h.render(); };

  async function load() {
    st.phase = 'loading';
    try {
      const r = await CB.googleApi('status');
      st = { phase: 'ready', ready: r.ready, conns: Object.fromEntries(r.connections.map((c) => [c.service, c])), courses: null, files: null, events: null, errs: {} };
    } catch (e) {
      st.phase = 'failed';
      st.errs = { all: e };
    }
    redraw();
    Object.keys(st.conns).forEach(loadService);
  }

  async function loadService(id) {
    try {
      if (id === 'classroom') st.courses = (await CB.googleApi('courses')).courses;
      if (id === 'drive') st.files = await CB.googleApi('files');
      if (id === 'calendar') st.events = (await CB.googleApi('events')).events;
      delete st.errs[id];
    } catch (e) { st.errs[id] = e; }
    redraw();
  }

  // Runs an action from a button: disables it while working and shows any error.
  async function act(button, service, fn) {
    button.disabled = true;
    try {
      await fn();
    } catch (e) {
      if (e.code === 'reconnect' && st.conns[service]) { st.errs[service] = e; h.closeModal(); redraw(); }
      h.toast(e.message);
    }
    button.disabled = false;
  }

  // Back from Google's permission screen: /teacher/?g_code=...&g_state=...#google
  async function finishConnect() {
    const q = new URLSearchParams(location.search);
    if (!q.has('g_code') && !q.has('g_error')) return;
    const code = q.get('g_code'), state = q.get('g_state'), error = q.get('g_error');
    history.replaceState(null, '', location.pathname + '#google');
    if (error) { h.toast(error === 'access_denied' ? 'Nothing was connected. You can try again any time.' : 'Google couldn’t connect. Try again.'); return; }
    st.phase = 'loading';
    let msg;
    try {
      const r = await CB.googleApi('finish', { code, state });
      msg = `${SERVICES[r.service].name} is connected`;
    } catch (e) { msg = e.message; }
    await load();
    h.toast(msg);
  }

  // -------------------------------------------------------------- roster import

  const norm = (n) => n.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

  // Names in Google that the class doesn't have yet. Two students with the same name count as two.
  function newNames(google, existing) {
    const have = new Map();
    existing.forEach((n) => have.set(norm(n), (have.get(norm(n)) || 0) + 1));
    return google.filter((n) => {
      const left = have.get(norm(n)) || 0;
      if (left) have.set(norm(n), left - 1);
      return !left;
    });
  }

  function pickCourse(classId) {
    const c = h.classes().find((x) => x.id === classId);
    const linked = st.conns.classroom.links[classId];
    importing = { classId };
    h.modal(`<h2>Import a roster</h2><p>Which Google class goes with <b>${h.esc(c.name)}</b>?</p>
      <label class="f">Google class<select id="gwCourse" class="sel">${st.courses.map((g) => `<option value="${h.esc(g.id)}"${g.id === linked ? ' selected' : ''}>${h.esc(g.name)}${g.section ? ' · ' + h.esc(g.section) : ''}</option>`).join('')}</select></label>
      <button class="btn y" data-gw="preview">See students</button>`);
  }

  async function preview() {
    const courseId = document.getElementById('gwCourse').value;
    const c = h.classes().find((x) => x.id === importing.classId);
    const { names } = await CB.googleApi('students?course=' + encodeURIComponent(courseId));
    importing.courseId = courseId;
    const add = newNames(names, c.names);
    const have = names.length - add.length;
    h.closeModal();
    if (!add.length) {
      await saveLink();
      h.modal(`<h2>${names.length ? 'You’re up to date' : 'No students yet'}</h2><p>${names.length ? `All ${names.length} students in Google Classroom are already in ${h.esc(c.name)}.` : 'No students have joined that Google class yet.'}</p>`);
      return;
    }
    h.modal(`<h2>Add ${add.length} student${add.length === 1 ? '' : 's'} to ${h.esc(c.name)}</h2><p>${have ? `${have} already here. ` : ''}Untick anyone you don’t want. Only names are copied, and nobody is removed.</p>
      <div class="list" style="max-height:320px;overflow:auto">${add.map((n) => `<label class="li"><input type="checkbox" data-gwname="${h.esc(n)}" checked style="width:20px;height:20px"><span class="nm">${h.esc(n)}</span></label>`).join('')}</div>
      <button class="btn y" data-gw="add" style="margin-top:14px">Add students</button>`);
  }

  async function saveLink() {
    await CB.googleApi('link', importing);
    st.conns.classroom.links[importing.classId] = importing.courseId;
  }

  async function addStudents() {
    const names = [...document.querySelectorAll('[data-gwname]:checked')].map((i) => i.dataset.gwname);
    if (!names.length) { h.toast('Tick at least one student'); return; }
    const added = await CB.addStudents(importing.classId, names);
    h.closeModal();
    await saveLink().catch(() => {});   // the students are in; the link is only a shortcut
    await h.reload();
    h.toast(`${added.length} student${added.length === 1 ? '' : 's'} added. Print login cards next.`);
  }

  // -------------------------------------------------------------- buttons

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-gw]');
    if (!b || !h) return;
    const id = b.dataset.id, a = b.dataset.gw;
    if (a === 'on') {
      if (!h.live) { h.modal(`<h2>Connect ${SERVICES[id].name}</h2><p>On your own account this opens Google, where you choose your school account and approve the connection.</p><p>${SERVICES[id].access}</p>`); return; }
      act(b, id, async () => { location.href = (await CB.googleApi('start', { service: id })).url; });
    }
    if (a === 'off') {
      h.modal(`<h2>Disconnect ${SERVICES[id].name}?</h2><p>Omnichalk stops using it right away. Students, sheets and events you already made stay where they are.</p><button class="btn r" data-gw="offyes" data-id="${id}">Disconnect</button>`);
    }
    if (a === 'offyes') act(b, id, async () => { await CB.googleApi('disconnect', { service: id }); h.closeModal(); await load(); h.toast(SERVICES[id].name + ' is disconnected'); });
    if (a === 'retry') { st.phase = 'new'; h.render(); }
    if (a === 'pick') pickCourse(id);
    if (a === 'preview') act(b, 'classroom', preview);
    if (a === 'add') act(b, 'classroom', addStudents);
    if (a === 'save') act(b, 'drive', async () => {
      const g = h.gradebook();
      const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      await CB.googleApi('gradebook', { name: `${g.name} gradebook, ${today}`, rows: g.rows });
      await loadService('drive');
      h.toast('Gradebook saved to your Drive');
    });
    if (a === 'due') act(b, 'calendar', async () => {
      const items = h.dueItems();
      for (let i = 0; i < items.length; i += 20) await CB.googleApi('due-dates', { items: items.slice(i, i + 20) });
      h.toast(`${items.length} due date${items.length === 1 ? '' : 's'} sent to Google Calendar`);
    });
  });

  window.GoogleWorkspace = {
    init(helpers) { h = helpers; if (h.live) finishConnect(); },
    view,
    newNames,
  };
})();
