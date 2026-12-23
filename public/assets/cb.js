// Omnichalk data layer: accounts, sign-in and the Supabase calls the pages make.
//
// Pages load, in order:
//   <script src="/config.js"></script>                      (served by src/worker.js)
//   <script src="/assets/vendor/supabase-2.120.1.js"></script>
//   <script src="/assets/cb.js"></script>
//
// When /config.js has no Supabase project (local preview, claude.ai artifact
// previews), CB.live is false and the pages keep their sample-data preview mode.
(function () {
  const cfg = window.CLASSBASE_CONFIG || {};
  const live = !!(cfg.supabaseUrl && cfg.supabaseKey && window.supabase && window.supabase.createClient);
  if (cfg.warning) console.warn('Omnichalk config:', cfg.warning);

  const sb = live
    ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storageKey: 'cb-auth' },
      })
    : null;

  const STUDENT_KEY = 'cb-student-session';
  const origin = location.origin;

  // Turn Supabase / Postgres errors into sentences a teacher can act on.
  function friendly(err) {
    if (!err) return 'Something went wrong. Try again.';
    const m = String(err.message || err.error_description || err);
    if (/Invalid login credentials/i.test(m)) return 'That email and password don\u2019t match. Try again or reset your password.';
    if (/Email not confirmed/i.test(m)) return 'Confirm your email first. We sent you a link when you signed up.';
    if (/User already registered/i.test(m)) return 'There\u2019s already an account with that email. Log in instead.';
    if (/Password should be/i.test(m)) return 'Pick a longer password (at least 8 characters).';
    if (/rate limit|too many/i.test(m)) return 'Too many tries. Wait a minute and try again.';
    if (/trial has ended|row-level security|42501/i.test(m + (err.code || ''))) return 'Your free trial has ended, so changes can\u2019t be saved. Pick a plan in Plan & billing to keep editing.';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Can\u2019t reach Omnichalk right now. Check your connection.';
    return m;
  }
  function check({ data, error }) {
    if (error) throw Object.assign(new Error(friendly(error)), { cause: error });
    return data;
  }

  // Supabase returns at most 1,000 rows per request, so page through bigger results.
  async function fetchAll(build, pageSize = 1000) {
    const out = [];
    for (let from = 0; ; from += pageSize) {
      const rows = check(await build().range(from, from + pageSize - 1));
      out.push(...rows);
      if (rows.length < pageSize) return out;
    }
  }

  const go = (path) => { location.href = path; };

  // ---------------------------------------------------------------- teachers

  async function session() {
    if (!sb) return null;
    const { data } = await sb.auth.getSession();
    return data.session || null;
  }

  async function signUp({ email, password, first, last, grade }) {
    const data = check(await sb.auth.signUp({
      email, password,
      options: {
        emailRedirectTo: origin + '/setup/',
        data: { first_name: first || '', last_name: last || '', grade_band: grade || '' },
      },
    }));
    return { needsConfirm: !data.session, user: data.user };
  }

  async function signIn(email, password) {
    return check(await sb.auth.signInWithPassword({ email, password }));
  }

  async function google(next) {
    check(await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: origin + (next || '/teacher/'), queryParams: { prompt: 'select_account' } },
    }));
  }

  // Which sign-in providers are switched on in Supabase (public endpoint).
  let providersP = null;
  function providers() {
    if (!live) return Promise.resolve({});
    providersP = providersP || fetch(cfg.supabaseUrl + '/auth/v1/settings', { headers: { apikey: cfg.supabaseKey } })
      .then((r) => (r.ok ? r.json() : {})).then((j) => j.external || {}).catch(() => ({}));
    return providersP;
  }

  async function resetPassword(email) {
    check(await sb.auth.resetPasswordForEmail(email, { redirectTo: origin + '/reset.html' }));
  }

  async function updatePassword(password) {
    check(await sb.auth.updateUser({ password }));
  }

  async function signOut() {
    if (sb) await sb.auth.signOut();
    go('/login.html');
  }

  async function account() {
    return check(await sb.rpc('my_account'));
  }

  // Use on teacher pages. Sends signed-out visitors to log in, and teachers who
  // haven't finished setup to the wizard (unless this is the wizard).
  async function requireTeacher({ allowUnonboarded = false } = {}) {
    const s = await session();
    if (!s) { go('/login.html?next=' + encodeURIComponent(location.pathname + location.hash)); return new Promise(() => {}); }
    const acct = await account();
    if (!acct) {
      // Signed in but no teacher row (for example a student device): start over.
      await sb.auth.signOut();
      go('/login.html'); return new Promise(() => {});
    }
    if (!acct.onboarded && !allowUnonboarded) { go('/setup/'); return new Promise(() => {}); }
    sb.rpc('touch_teacher').then(() => {}, () => {});
    return { session: s, account: acct };
  }

  async function requireOwner() {
    const r = await requireTeacher({ allowUnonboarded: true });
    if (r.account.role !== 'owner') { go('/teacher/'); return new Promise(() => {}); }
    return r;
  }

  async function teacherProfile() {
    const uid = (await session()).user.id;
    return check(await sb.from('teachers')
      .select('id,email,first_name,last_name,title,call_me,photo_url,avatar_color,school_name,district,grade_levels,subjects,onboarding_step,onboarded_at')
      .eq('id', uid).single());
  }

  async function saveSetup(d) {
    const payload = {
      first: d.first, last: d.last, title: d.title, callme: d.callme, photo: d.photo, color: d.color,
      school: d.school, district: d.district, grades: d.grades, subjects: d.subjects,
      periods: (d.periods || []).map((p) => ({ name: p.name, course: p.course, start: p.start, end: p.end, code: p.code, students: p.students })),
      hidden: d.hidden, scale: d.scale, cats: d.cats, points: d.points, ranks: d.ranks,
      feedApproval: d.feedApproval, parentReports: d.parentReports,
    };
    return check(await sb.rpc('save_setup', { p: payload }));
  }

  // Everything the Teacher Hub shows for the signed-in teacher's own classes.
  async function loadHub() {
    const s = await session();
    const uid = s.user.id;
    const [acct, me, settings, ranks, skills, classes, rewards, schedules, links, qcats, questions, cfas, seating] = await Promise.all([
      account(),
      teacherProfile(),
      sb.from('hub_settings').select('hidden_tabs,tab_names,grading_scale,points_on,ranks_on,feed_approval,parent_reports').eq('teacher_id', uid).maybeSingle().then(check),
      sb.from('rank_levels').select('level,title,threshold').eq('teacher_id', uid).order('threshold').then(check),
      sb.from('behavior_skills').select('id,name,points,sort_order').eq('teacher_id', uid).order('sort_order').then(check),
      sb.from('classes').select('id,name,course,join_code,sort_order,start_time,end_time').eq('teacher_id', uid).is('archived_at', null).order('sort_order').then(check),
      sb.from('rewards').select('id,points,title,sort_order').eq('teacher_id', uid).order('points').order('sort_order').then(check),
      sb.from('bell_schedules').select('id,name,is_main,weekdays,dates,off_dates,blocks,sort_order').eq('teacher_id', uid).order('sort_order').then(check),
      sb.from('teacher_links').select('id,title,url,category,sort_order').eq('teacher_id', uid).order('sort_order').then(check),
      sb.from('question_categories').select('id,name,sort_order').eq('teacher_id', uid).order('sort_order').order('created_at').then(check),
      sb.from('questions').select('id,category_id,type,prompt,data,sort_order').eq('teacher_id', uid).order('sort_order').order('updated_at').then(check),
      sb.from('cfas').select('id,class_id,title,given_on,state,grade,subject,course,course_file,standards').eq('teacher_id', uid).order('given_on', { nullsFirst: false }).order('created_at').then(check),
      sb.from('seating_charts').select('class_id,layout,seats').eq('teacher_id', uid).then(check),
    ]);
    const ids = classes.map((c) => c.id);
    let enrollments = [], categories = [], assignments = [], submissions = [], points = [], sections = [], copies = [], ratings = [], checks = [];
    if (ids.length) {
      [enrollments, categories, assignments, submissions, points, sections, copies, ratings, checks] = await Promise.all([
        fetchAll(() => sb.from('enrollments').select('class_id,seat_index,students(id,first_name,last_name,avatar_color,pin_set_at)').in('class_id', ids).eq('status', 'active').order('student_id')),
        fetchAll(() => sb.from('grade_categories').select('id,class_id,name,weight,sort_order').in('class_id', ids).order('sort_order')),
        fetchAll(() => sb.from('assignments').select('id,class_id,category_id,title,description,points_possible,due_at,kind,published,section_id,file,sort_order,created_at').in('class_id', ids).order('created_at')),
        fetchAll(() => sb.from('submissions').select('assignment_id,student_id,status,score,feedback,body,submitted_at,assignments!inner(class_id)').in('assignments.class_id', ids).order('id')),
        fetchAll(() => sb.from('student_points').select('student_id,class_id,points,points_today').in('class_id', ids)),
        fetchAll(() => sb.from('course_sections').select('id,class_id,name,sort_order').in('class_id', ids).order('sort_order').order('created_at').order('id')),
        fetchAll(() => sb.from('assignment_copies').select('assignment_id,student_id,url,assignments!inner(class_id)').in('assignments.class_id', ids).order('assignment_id').order('student_id')),
        fetchAll(() => sb.from('skill_ratings').select('id,class_id,student_id,code,title,stars,note').in('class_id', ids).order('id')),
        // Null when Chalk Check's table can't be read, so the rest of the hub still opens without it.
        sb.from('class_checks').select('class_id,report,created_at').in('class_id', ids).then((r) => (r.error ? null : r.data)),
      ]);
    }
    return { account: acct, me, settings, ranks, rewards, schedules, links, qcats, questions, cfas, seating, skills, classes, enrollments, categories, assignments, submissions, points, sections, copies, ratings, checks };
  }

  // v: number = graded score, 'late', null = missing, '' = not graded yet
  // (work the student turned in goes back to waiting for a grade; otherwise the row is removed)
  async function saveScore(assignmentId, studentId, v, feedback) {
    if (v === '' || v === undefined) {
      check(await sb.from('submissions').update({ status: 'submitted', score: null, graded_at: null })
        .eq('assignment_id', assignmentId).eq('student_id', studentId).not('submitted_at', 'is', null));
      return check(await sb.from('submissions').delete().eq('assignment_id', assignmentId).eq('student_id', studentId).is('submitted_at', null));
    }
    const row = { assignment_id: assignmentId, student_id: studentId, status: 'graded', score: null, graded_at: new Date().toISOString() };
    if (v === null) Object.assign(row, { status: 'missing', graded_at: null });
    else if (v === 'late') Object.assign(row, { status: 'late', graded_at: null });
    else row.score = v;
    if (feedback !== undefined) row.feedback = feedback;
    return check(await sb.from('submissions').upsert(row, { onConflict: 'assignment_id,student_id' }));
  }

  // Assignments. due is 'YYYY-MM-DD' or empty. Unpublished ones are saved for later: only the teacher sees them.
  const dueAt = (day) => (day ? new Date(day + 'T23:59:00').toISOString() : null);
  async function addAssignment(classId, { title, description, categoryId, points, due, sectionId, published, file }) {
    return check(await sb.from('assignments').insert({
      class_id: classId, title, description: description || '', category_id: categoryId || null, points_possible: points,
      due_at: dueAt(due), section_id: sectionId || null, published: published !== false, file: file || null,
    }).select('id').single());
  }
  // Changes only the fields it is given.
  async function updateAssignment(id, f) {
    const row = {};
    if ('title' in f) row.title = f.title;
    if ('description' in f) row.description = f.description;
    if ('categoryId' in f) row.category_id = f.categoryId || null;
    if ('points' in f) row.points_possible = f.points;
    if ('sectionId' in f) row.section_id = f.sectionId || null;
    if ('due' in f) row.due_at = dueAt(f.due);
    if ('published' in f) row.published = f.published;
    if ('file' in f) row.file = f.file || null;
    return check(await sb.from('assignments').update(row).eq('id', id).select('id').single());
  }
  async function deleteAssignment(id) {
    check(await sb.from('assignments').delete().eq('id', id));
  }

  // Course Planner sections: a class's units or topics. Deleting one keeps its assignments.
  async function saveSection(x) {
    const row = { ...(x.id ? { id: x.id } : {}), class_id: x.classId, name: x.name, sort_order: x.sort || 0 };
    return check(await sb.from('course_sections').upsert(row).select('id').single());
  }
  async function sortSections(classId, list) {
    check(await sb.from('course_sections').upsert(list.map((x, i) => ({ id: x.id, class_id: classId, name: x.name, sort_order: i + 1 }))));
  }
  async function deleteSection(id) {
    check(await sb.from('course_sections').delete().eq('id', id));
  }

  // Rubrics: the weighted categories classes are graded on. plans: [{classId, rows: [{id, name, weight}], moves: [{from, to}], none}].
  // Assignments move to their new category before the old one is deleted. none is where work without a category goes, if anywhere.
  async function saveRubrics(plans) {
    check(await sb.from('grade_categories').upsert(plans.flatMap((p) => p.rows.map((r, i) => ({ id: r.id, class_id: p.classId, name: r.name, weight: r.weight, sort_order: i })))));
    const moves = plans.flatMap((p) => p.moves);
    for (const p of plans) {
      if (p.none) check(await sb.from('assignments').update({ category_id: p.none }).eq('class_id', p.classId).is('category_id', null));
    }
    for (const m of moves) check(await sb.from('assignments').update({ category_id: m.to }).eq('category_id', m.from));
    if (moves.length) check(await sb.from('grade_categories').delete().in('id', moves.map((m) => m.from)));
  }

  async function addStudents(classId, names) {
    return check(await sb.rpc('add_students', { p_class: classId, p_names: names }));
  }

  async function removeStudent(classId, studentId) {
    return check(await sb.from('enrollments').update({ status: 'removed' }).eq('class_id', classId).eq('student_id', studentId));
  }

  // The picture a student put across their Home. Only they and their teacher can open it.
  async function studentCover(studentId) {
    const row = check(await sb.from('student_covers').select('cover').eq('student_id', studentId).maybeSingle());
    return row && row.cover;
  }
  async function removeStudentCover(studentId) {
    check(await sb.from('student_covers').delete().eq('student_id', studentId));
  }
  // Photos students sent in: [{student_id, pending, updated_at}] from every class.
  async function pendingPhotos() {
    return check(await sb.from('student_photos').select('student_id,pending,updated_at').not('pending', 'is', null).order('updated_at').limit(60));
  }
  async function approvedPhotos(classId) {
    return check(await sb.from('student_photos').select('student_id,approved,students!inner(enrollments!inner(class_id))').eq('students.enrollments.class_id', classId).not('approved', 'is', null));
  }
  // False when the student changed or removed the photo after the teacher saw it.
  async function reviewPhoto(p, ok) {
    return check(await sb.rpc('review_student_photo', { p_student: p.student_id, p_seen: p.updated_at, p_ok: ok }));
  }
  async function setStudentPhoto(studentId, photo) {
    if (!check(await sb.rpc('teacher_set_student_photo', { p_student: studentId, p_photo: photo }))) throw new Error('That student is not in your classes.');
  }
  async function removeStudentPhoto(studentId) {
    check(await sb.from('student_photos').delete().eq('student_id', studentId));
  }
  async function resetPins(classId, studentIds, onlyMissing) {
    return check(await sb.rpc('reset_student_pins', { p_class: classId, p_students: studentIds || null, p_only_missing: !!onlyMissing }));
  }

  async function givePoints(classId, studentIds, skill) {
    const rows = studentIds.map((id) => ({ class_id: classId, student_id: id, skill_id: skill.id || null, label: skill.name, points: skill.points }));
    return check(await sb.from('behavior_events').insert(rows));
  }

  async function saveTabs(hidden, names) {
    const uid = (await session()).user.id;
    return check(await sb.from('hub_settings').update({ hidden_tabs: hidden, tab_names: names, updated_by: 'teacher' }).eq('teacher_id', uid));
  }

  async function saveRanks(ranks) {
    const uid = (await session()).user.id;
    // ranks: [[threshold, title], ...] sorted by threshold. Levels past the end are removed.
    const rows = ranks.map((r, i) => ({ teacher_id: uid, level: i + 1, title: r[1], threshold: r[0] }));
    check(await sb.from('rank_levels').upsert(rows, { onConflict: 'teacher_id,level' }));
    return check(await sb.from('rank_levels').delete().eq('teacher_id', uid).gt('level', rows.length));
  }

  // rewards: [[points, title, id?], ...]. Saves the whole list: kept rows are updated, new ones added, missing ones deleted.
  async function saveRewards(rewards) {
    const uid = (await session()).user.id;
    const keep = rewards.filter((r) => r[2]).map((r) => r[2]);
    let del = sb.from('rewards').delete().eq('teacher_id', uid);
    if (keep.length) del = del.not('id', 'in', `(${keep.join(',')})`);
    check(await del);
    const rows = rewards.map((r, i) => ({ ...(r[2] ? { id: r[2] } : {}), teacher_id: uid, points: r[0], title: r[1], sort_order: i + 1 }));
    const upd = rows.filter((r) => r.id), add = rows.filter((r) => !r.id);
    if (upd.length) check(await sb.from('rewards').upsert(upd));
    return add.length ? check(await sb.from('rewards').insert(add).select('id,points,title,sort_order')) : [];
  }

  // Google Classroom, Drive and Calendar (src/google.js). Errors carry .code, e.g. 'reconnect'.
  async function googleApi(path, body) {
    const s = await session();
    let r;
    try {
      r = await fetch('/api/google/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + (s ? s.access_token : ''), ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body && JSON.stringify(body),
      });
    } catch (e) { throw new Error(friendly(e)); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || friendly()), { code: data.code });
    return data;
  }

  // Sends a file to the teacher's Google Drive as a Doc, Sheet or Slides. Returns { id, name, url }.
  async function uploadAssignmentFile(file) {
    const s = await session();
    let r;
    try {
      r = await fetch('/api/google/assignment-file', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + (s ? s.access_token : ''), 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) },
        body: file,
      });
    } catch (e) { throw new Error(friendly(e)); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || friendly()), { code: data.code });
    return data.file;
  }

  // schedules: [{ id?, name, main, days: [weekday 0-6], dates: ['YYYY-MM-DD'], blocks: [[label, start, end, what]] }].
  // Saves the whole list like saveRewards and returns the rows it added, with their new ids.
  async function saveSchedules(list) {
    const uid = (await session()).user.id;
    const keep = list.filter((x) => x.id).map((x) => x.id);
    let del = sb.from('bell_schedules').delete().eq('teacher_id', uid);
    if (keep.length) del = del.not('id', 'in', `(${keep.join(',')})`);
    check(await del);
    const rows = list.map((x, i) => ({
      ...(x.id ? { id: x.id } : {}), teacher_id: uid, name: x.name, is_main: !!x.main, weekdays: x.days, dates: x.dates, off_dates: x.main ? (x.off || []) : [],
      blocks: x.blocks.map((b) => ({ label: b[0], start: b[1], end: b[2], what: b[3] })), sort_order: i + 1,
    }));
    const upd = rows.filter((r) => r.id), add = rows.filter((r) => !r.id);
    if (upd.length) check(await sb.from('bell_schedules').upsert(upd));
    return add.length ? check(await sb.from('bell_schedules').insert(add).select('id,name')) : [];
  }

  // Resources: the teacher's links to outside tools. Same save pattern as schedules.
  async function saveLinks(list) {
    const uid = (await session()).user.id;
    const keep = list.filter((x) => x.id).map((x) => x.id);
    let del = sb.from('teacher_links').delete().eq('teacher_id', uid);
    if (keep.length) del = del.not('id', 'in', `(${keep.join(',')})`);
    check(await del);
    const rows = list.map((x, i) => ({
      ...(x.id ? { id: x.id } : {}), teacher_id: uid, title: x.title, url: x.url, category: x.cat || '', sort_order: i + 1,
    }));
    const upd = rows.filter((r) => r.id), add = rows.filter((r) => !r.id);
    if (upd.length) check(await sb.from('teacher_links').upsert(upd));
    return add.length ? check(await sb.from('teacher_links').insert(add).select('id,url,title')) : [];
  }

  // Question Bank. Saved one item at a time, since a question can carry a picture.
  async function saveQCategory(c) {
    const uid = (await session()).user.id;
    const row = { ...(c.id ? { id: c.id } : {}), teacher_id: uid, name: c.name, sort_order: c.sort || 0 };
    return check(await sb.from('question_categories').upsert(row).select('id,name,sort_order').single());
  }
  async function deleteQCategory(id) {
    check(await sb.from('question_categories').delete().eq('id', id));
  }
  async function saveQuestion(q) {
    const uid = (await session()).user.id;
    const row = { ...(q.id ? { id: q.id } : {}), teacher_id: uid, category_id: q.cat, type: q.type, prompt: q.prompt, data: q.data, sort_order: q.sort || 0, updated_at: new Date().toISOString() };
    return check(await sb.from('questions').upsert(row).select('id').single());
  }
  async function deleteQuestion(id) {
    check(await sb.from('questions').delete().eq('id', id));
  }

  // Seating charts: one row per class (layout and seats are described in /assets/seating.js).
  async function saveSeating(classId, layout, seats) {
    const uid = (await session()).user.id;
    return check(await sb.from('seating_charts').upsert({ teacher_id: uid, class_id: classId, layout, seats, updated_at: new Date().toISOString() }, { onConflict: 'class_id' }));
  }

  // CFAs and the standards they measure.
  async function saveCfa(c) {
    const uid = (await session()).user.id;
    const row = { ...(c.id ? { id: c.id } : {}), teacher_id: uid, class_id: c.cls || null, title: c.title, given_on: c.date || null, state: c.state, grade: c.grade, subject: c.subject, course: c.course || '', course_file: c.courseFile || '', standards: c.standards };
    return check(await sb.from('cfas').upsert(row).select('id').single());
  }
  async function deleteCfa(id) {
    check(await sb.from('cfas').delete().eq('id', id));
  }

  // Star ratings (0 to 5) on standards and topics. student is empty for the whole class.
  async function saveRating(r) {
    const row = { ...(r.id ? { id: r.id } : {}), class_id: r.cls, student_id: r.student || null, code: r.code, title: r.title, stars: r.stars, note: r.note, updated_at: new Date().toISOString() };
    return check(await sb.from('skill_ratings').upsert(row).select('id').single());
  }
  async function deleteRating(id) {
    check(await sb.from('skill_ratings').delete().eq('id', id));
  }

  // Chalk Check (src/class-check.js): Chalke reads the class's work. Returns { report, created_at }.
  async function runClassCheck(classId) {
    let r, data;
    try {
      r = await fetch('/api/class-check', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + ((await accessToken()) || ''), 'content-type': 'application/json' },
        body: JSON.stringify({ class: classId }),
      });
      data = await r.json();
    } catch (e) { throw new Error('Chalke lost the connection. Try again in a minute.'); }
    if (!r.ok || data.error) throw new Error(data.error || friendly());
    return data;
  }
  async function deleteClassCheck(classId) {
    check(await sb.from('class_checks').delete().eq('class_id', classId));
  }

  // Substitutes: the teacher's sub plan, one-day links and the notes subs leave.
  // Subs have no account. subView and subSaveNote go by the token in their link.
  async function loadSubs() {
    const uid = (await session()).user.id;
    const [plan, passes] = await Promise.all([
      sb.from('sub_plans').select('general,classes').eq('teacher_id', uid).maybeSingle().then(check),
      fetchAll(() => sb.from('sub_passes').select('id,sub_name,day,starts_at,expires_at,class_ids,show_grades,show_points,show_links,message,revoked_at,opened_at,notes,notes_at')
        .eq('teacher_id', uid).order('day', { ascending: false }).order('created_at', { ascending: false }).order('id')),
    ]);
    return { plan: plan || { general: {}, classes: {} }, passes };
  }
  async function saveSubPlan(plan) {
    const uid = (await session()).user.id;
    return check(await sb.from('sub_plans').upsert({ teacher_id: uid, general: plan.general, classes: plan.classes }));
  }
  async function createSubPass(p) { return check(await sb.rpc('create_sub_pass', { p })); }
  async function renewSubPass(id) { return check(await sb.rpc('renew_sub_pass', { p_id: id })); }
  async function revokeSubPass(id) { return check(await sb.rpc('revoke_sub_pass', { p_id: id })); }
  async function deleteSubPass(id) { return check(await sb.from('sub_passes').delete().eq('id', id)); }
  async function subPreview(id) { return check(await sb.rpc('sub_preview', { p_id: id })); }
  let subClient = null;
  function subSb() {
    subClient = subClient || window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'cb-sub-auth' },
    });
    return subClient;
  }
  async function subView(token) { return check(await subSb().rpc('sub_view', { p_token: token })); }
  async function subSaveNote(token, notes) { return check(await subSb().rpc('sub_save_note', { p_token: token, p_notes: notes })); }

  // Hall passes. hallOpen: { now, passes } waiting or out right now. hallLog: every pass since a date, newest first.
  async function hallOpen() { return check(await sb.rpc('hall_pass_open')); }
  async function hallDecide(id, action) { return check(await sb.rpc('hall_pass_decide', { p_id: id, p_action: action })); }
  async function hallLog(since) {
    const uid = (await session()).user.id;
    return fetchAll(() => sb.from('hall_passes')
      .select('id,class_id,student_id,destination,status,requested_at,left_at,returned_at,returned_by,students(first_name,last_name,avatar_color),classes(name)')
      .eq('teacher_id', uid).gte('requested_at', since).in('status', ['out', 'returned', 'no_return', 'denied'])
      .order('requested_at', { ascending: false }).order('id'));
  }

  // Signed-in teacher's access token, for the Worker endpoints that need one.
  async function accessToken() {
    const s = await session();
    return s && s.access_token;
  }

  // ---------------------------------------------------------------- students

  function studentToken() {
    try {
      const s = JSON.parse(sessionStorage.getItem(STUDENT_KEY) || 'null');
      if (s && s.token && new Date(s.expires_at) > new Date()) return s;
    } catch (e) { /* ignore */ }
    return null;
  }

  let studentClient = null;
  function studentSb() {
    const s = studentToken();
    if (!live || !s) return null;
    if (!studentClient || studentClient._cbToken !== s.token) {
      studentClient = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'cb-student-auth' },
        global: { headers: { 'x-student-token': s.token } },
      });
      studentClient._cbToken = s.token;
    }
    return studentClient;
  }

  // Returns { ok: true, student } or { ok: false, error, message }.
  async function studentSignIn(code, name, pin) {
    const anon = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'cb-student-auth' },
    });
    const { data, error } = await anon.rpc('student_sign_in', { p_code: code, p_name: name, p_pin: pin });
    if (error) return { ok: false, error: 'network', message: friendly(error) };
    if (data.error) return { ok: false, error: data.error, message: data.message };
    sessionStorage.setItem(STUDENT_KEY, JSON.stringify({ token: data.token, expires_at: data.expires_at, student: data.student }));
    return { ok: true, student: data.student };
  }

  async function studentMe() {
    const c = studentSb();
    if (!c) return null;
    const { data, error } = await c.rpc('student_me');
    if (error) throw new Error(friendly(error));
    if (!data) sessionStorage.removeItem(STUDENT_KEY);   // expired, removed, or teacher paused
    else {   // the student's own seat number from the teacher's seating chart, if they have one
      const seat = await c.rpc('student_seat').then(r => r.data, () => null);
      data.seat = seat && seat.seat ? seat.seat : null;
      data.seatKey = seat && seat.seat_key || null;
      data.room = seat && seat.room || null;   // tables only, no classmates
      data.cover = await c.rpc('student_cover').then(r => r.data, () => null) || null;
      data.photo = await c.rpc('student_photo').then(r => r.data, () => null) || null;
      data.colors = await c.rpc('student_colors').then(r => r.data, () => null) || null;
      data.files = await c.rpc('student_work').then(r => r.data, () => null) || {};   // by assignment id: directions, body, file
    }
    return data;
  }

  // Just the assignments, for a Student Hub that stays open: { id, work, files }, or null once signed out.
  async function studentRefresh() {
    const c = studentSb();
    if (!c) return null;
    const [me, files] = await Promise.all([c.rpc('student_me').then(check), c.rpc('student_work').then(check)]);
    return me && { id: me.student.id, work: me.work, files: files || {} };
  }

  // Hall pass from the student's side. Each call returns { on, now, pass }, or null once signed out.
  async function studentHall(action, destination) {
    const c = studentSb();
    if (!c) return null;
    const fn = { request: 'student_hall_request', cancel: 'student_hall_cancel', back: 'student_hall_return' }[action] || 'student_hall_pass';
    return check(await c.rpc(fn, action === 'request' ? { p_destination: destination } : {}));
  }

  // The teacher's read-only look at one student's hub, in the shape studentMe() returns. From here on
  // this page can't save anything as the student.
  async function viewAsStudent(studentId, classId) {
    const { session } = (await sb.auth.getSession()).data;
    if (!session) return null;
    const [v, classes] = await Promise.all([
      sb.rpc('view_as_student', { p_student: studentId, p_class: classId }).then(check),
      viewAsClasses(session.user.id).catch(() => []),   // without the lists the page still opens, just without the menus
    ]);
    if (!v || !v.me) return null;
    window.CB.studentRefresh = async () => null;
    const stop = async () => { throw new Error('You’re viewing as a student, so nothing is saved.'); };
    for (const k of ['studentTurnIn', 'studentTakeBack', 'studentSetCover', 'studentSetColors', 'studentSetPhoto', 'studentSignOut']) window.CB[k] = stop;
    window.CB.studentHall = async (action) => (action ? stop() : { ...v.hall, now: new Date().toISOString() });
    const seat = v.seat || {};
    return { ...v.me, seat: seat.seat || null, seatKey: seat.seat_key || null, room: seat.room || null, cover: v.cover, photo: v.photo, colors: v.colors, files: v.files || {}, classes };
  }
  // The teacher's classes with their students, for the menus: [{id, name, students: [{id, name}]}]
  async function viewAsClasses(uid) {
    const list = check(await sb.from('classes').select('id,name').eq('teacher_id', uid).is('archived_at', null).order('sort_order'));
    if (!list.length) return [];
    const rows = await fetchAll(() => sb.from('enrollments').select('class_id,students(id,first_name,last_name)').in('class_id', list.map((c) => c.id)).eq('status', 'active').order('class_id').order('student_id'));
    return list.map((c) => ({ ...c, students: rows.filter((r) => r.class_id === c.id && r.students)
      .map((r) => ({ id: r.students.id, name: [r.students.first_name, r.students.last_name].filter(Boolean).join(' ') }))
      .sort((a, b) => a.name.localeCompare(b.name)) })).filter((c) => c.students.length);
  }

  // Turn work in, or take it back to keep editing. studentTurnIn returns 'submitted' or 'late'.
  async function studentTurnIn(assignmentId, body) {
    const c = studentSb();
    const st = c && check(await c.rpc('student_turn_in', { p_assignment: assignmentId, p_body: body || '' }));
    if (!st) throw new Error('You were signed out. Sign in again.');
    return st;
  }
  // colors: {side, top, bg}, each '#rrggbb'. Leave one out to keep its original color.
  async function studentSetColors(colors) {
    const c = studentSb();
    if (!c || !check(await c.rpc('student_set_colors', { p_colors: colors }))) throw new Error('You were signed out. Sign in again.');
  }
  // Sends a photo to the teacher for approval, or removes it with null.
  async function studentSetPhoto(photo) {
    const c = studentSb();
    if (!c || !check(await c.rpc('student_set_photo', { p_photo: photo }))) throw new Error('You were signed out. Sign in again.');
  }
  // cover: 'preset:0', a JPEG data URL, or null for the default
  async function studentSetCover(cover) {
    const c = studentSb();
    if (!c || !check(await c.rpc('student_set_cover', { p_cover: cover }))) throw new Error('You were signed out. Sign in again.');
  }
  async function studentTakeBack(assignmentId) {
    const c = studentSb();
    if (!c || !check(await c.rpc('student_take_back', { p_assignment: assignmentId }))) throw new Error('This can\u2019t be taken back. Ask your teacher.');
  }

  async function studentSignOut() {
    const c = studentSb();
    if (c) await c.rpc('student_sign_out').then(() => {}, () => {});
    sessionStorage.removeItem(STUDENT_KEY);
    studentClient = null;
  }

  window.CB = {
    live, sb, friendly,
    session, signUp, signIn, google, providers, resetPassword, updatePassword, signOut,
    account, requireTeacher, requireOwner, teacherProfile, saveSetup,
    loadHub, saveScore, addAssignment, updateAssignment, deleteAssignment, saveSection, sortSections, deleteSection, saveRubrics, addStudents, removeStudent, studentCover, removeStudentCover, pendingPhotos, approvedPhotos, reviewPhoto, setStudentPhoto, removeStudentPhoto, resetPins, givePoints, saveTabs, saveRanks, saveRewards, saveSchedules, saveLinks, accessToken, saveQCategory, deleteQCategory, saveQuestion, deleteQuestion, saveCfa, deleteCfa, saveRating, deleteRating, runClassCheck, deleteClassCheck, saveSeating, googleApi, uploadAssignmentFile,
    loadSubs, saveSubPlan, createSubPass, renewSubPass, revokeSubPass, deleteSubPass, subPreview, subView, subSaveNote,
    hallOpen, hallDecide, hallLog,
    viewAsStudent, studentToken, studentSignIn, studentMe, studentRefresh, studentHall, studentTurnIn, studentTakeBack, studentSetCover, studentSetColors, studentSetPhoto, studentSignOut,
  };
})();
