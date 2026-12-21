// Sign up, log in (teacher and student) and password reset, once Supabase is configured.
// site.js validates the form first, then fires "cb:submit" here.
(function () {
  const CB = window.CB;
  if (!CB || !CB.live) return;
  document.documentElement.classList.add('is-live');

  const params = new URLSearchParams(location.search);
  const safeNext = (n) => (n && /^\/(teacher|setup|admin)\b/.test(n) ? n : null);

  function msg(form, text, ok) {
    const el = form.querySelector('.form-msg');
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
    if (text) el.focus?.();
  }
  function busy(form, on) {
    const b = form.querySelector('button[type=submit]');
    if (!b) return;
    if (on) { b.dataset.label = b.textContent; b.textContent = 'One moment…'; b.disabled = true; }
    else { b.textContent = b.dataset.label || b.textContent; b.disabled = false; }
  }
  const val = (form, name) => (form.querySelector(`[name=${name}]`)?.value || '').trim();

  // Google buttons: hidden until Google sign-in is switched on in Supabase.
  CB.providers().then((p) => {
    if (p.google) return;
    document.querySelectorAll('[data-google]').forEach((b) => {
      b.hidden = true;
      const or = b.nextElementSibling;
      if (or && or.classList.contains('or')) or.hidden = true;
    });
  });
  document.querySelectorAll('[data-google]').forEach((b) => b.addEventListener('click', async () => {
    const form = b.closest('form');
    if (form && form.dataset.auth === 'signup' && !form.querySelector('[name=terms]').checked) {
      msg(form, 'Tick the box to agree to the Terms and Privacy policy first.');
      return;
    }
    try { await CB.google(safeNext(params.get('next')) || '/teacher/'); }
    catch (e) { msg(form, e.message); }
  }));

  // Already signed in teachers skip the forms.
  CB.session().then((s) => {
    if (s && document.getElementById('loginForm') && params.get('role') !== 'student') location.href = safeNext(params.get('next')) || '/teacher/';
  });

  document.addEventListener('cb:submit', async (e) => {
    const form = e.target;
    msg(form, '');
    busy(form, true);
    try {
      if (form.dataset.auth === 'signup') {
        const email = val(form, 'email');
        const r = await CB.signUp({ email, password: form.querySelector('[name=password]').value,
          first: val(form, 'first'), last: val(form, 'last'), grade: val(form, 'grade') });
        if (r.needsConfirm) {
          const done = document.querySelector(form.dataset.success);
          done.querySelector('[data-email]').textContent = email;
          form.style.display = 'none'; done.style.display = 'block'; done.focus();
        } else {
          location.href = '/setup/';
        }
        return;
      }
      if (form.dataset.auth === 'login') {
        const student = document.querySelector('.role-toggle [data-role=student][aria-pressed=true]');
        if (student) {
          const r = await CB.studentSignIn(val(form, 'code'), val(form, 'sname'), val(form, 'spin'));
          if (!r.ok) { msg(form, r.message); if (r.error === 'need_initial') form.querySelector('[name=sname]').focus(); return; }
          location.href = '/student/';
          return;
        }
        await CB.signIn(val(form, 'email'), form.querySelector('[name=lpass]').value);
        location.href = safeNext(params.get('next')) || '/teacher/';
        return;
      }
      if (form.dataset.auth === 'reset') {
        const pw = form.querySelector('[name=password]').value;
        await CB.updatePassword(pw);
        msg(form, 'Password updated. Opening your Teacher Hub…', true);
        setTimeout(() => { location.href = '/teacher/'; }, 900);
      }
    } catch (err) {
      msg(form, err.message || String(err));
    } finally {
      busy(form, false);
    }
  });

  // Forgot password
  const forgot = document.getElementById('forgot');
  if (forgot) forgot.addEventListener('click', async (e) => {
    e.preventDefault();
    const form = forgot.closest('form');
    const email = val(form, 'email');
    if (!/^\S+@\S+\.\S+$/.test(email)) { msg(form, 'Type your email above first, then click Forgot password.'); form.querySelector('[name=email]').focus(); return; }
    try { await CB.resetPassword(email); msg(form, 'Check your email for a link to set a new password.', true); }
    catch (err) { msg(form, err.message); }
  });
})();
