// Contact form: saves the message to Supabase through submit_contact_message().
(function () {
  const form = document.getElementById('contactForm');
  if (!form) return;
  const status = form.querySelector('.form-status');
  const btn = form.querySelector('button[type=submit]');
  const cfg = window.CLASSBASE_CONFIG || {};
  const sb = cfg.supabaseUrl && cfg.supabaseKey && window.supabase
    ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: false } })
    : null;
  const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

  function check(id, ok) {
    const f = document.getElementById(id).closest('.field');
    f.classList.toggle('invalid', !ok);
    return ok;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = (n) => (form.elements[n].value || '').trim();
    const ok = [check('c-name', !!v('name')), check('c-email', EMAIL.test(v('email'))), check('c-msg', !!v('message'))].every(Boolean);
    if (!ok) { form.querySelector('.invalid input, .invalid textarea').focus(); return; }
    if (v('website')) return; // bots fill the hidden field
    status.textContent = '';
    if (!sb) {
      status.textContent = 'The form can\u2019t send from this preview. Email hello@omnichalk.com instead.';
      return;
    }
    btn.disabled = true; btn.textContent = 'Sending\u2026';
    const { error } = await sb.rpc('submit_contact_message', {
      p_name: v('name'), p_email: v('email'), p_role: v('role'), p_topic: v('topic'), p_school: v('school'), p_message: v('message'),
    });
    btn.disabled = false; btn.textContent = 'Send message \u2192';
    if (error) {
      const m = /Too many/i.test(error.message) ? error.message : 'That didn\u2019t send. Try again, or email hello@omnichalk.com.';
      status.textContent = m;
      return;
    }
    document.getElementById('doneEmail').textContent = v('email');
    form.hidden = true;
    const done = document.getElementById('contactDone');
    done.hidden = false;
    done.querySelector('h2').setAttribute('tabindex', '-1');
    done.querySelector('h2').focus();
  });
})();
