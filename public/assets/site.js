// Shared header, footer and small interactions for the Omnichalk marketing site.
(function () {
  const MARK = '<div class="mark"><svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><rect x="4" y="17" width="20" height="7" rx="2.5" fill="#2F4BF0" stroke="#141414" stroke-width="2.3"/><rect x="6" y="10" width="17" height="7" rx="2.5" fill="#F2542D" stroke="#141414" stroke-width="2.3"/><rect x="5" y="3" width="15" height="7" rx="2.5" fill="#fff" stroke="#141414" stroke-width="2.3"/></svg></div>';
  const STAR = '<svg width="22" height="22" viewBox="0 0 24 24" style="margin-left:-4px;margin-top:-18px" aria-hidden="true"><path d="M12 0l2.4 8.2L22 6l-5.8 6 5.8 6-7.6-2.2L12 24l-2.4-8.2L2 18l5.8-6L2 6l7.6 2.2z" fill="#F2542D"/></svg>';
  const LINKS = [
    ['index.html', 'Home'], ['features.html', 'Features'], ['students.html', 'For Students'],
    ['games.html', 'Games'], ['pricing.html', 'Pricing'], ['contact.html', 'Contact']
  ];
  const page = (location.pathname.split('/').pop() || 'index.html');
  const cur = (href) => (href === page ? ' aria-current="page"' : '');

  const header = document.getElementById('site-header');
  if (header) {
    header.innerHTML = `
      <a class="skip" href="#main">Skip to content</a>
      <div class="wrap">
        <nav class="site-nav" aria-label="Main">
          <a class="logo" href="index.html" aria-label="OmniChalk home"><img src="assets/brand/mark-180.png" alt="" width="180" height="180"><span>OmniChalk</span></a>
          <ul class="nav-links">${LINKS.map(([h, t]) => `<li><a href="${h}"${cur(h)}>${t}</a></li>`).join('')}</ul>
          <div class="navr">
            <a class="login" href="login.html"${cur('login.html')}>Log in</a>
            <a class="btn y" href="signup.html">Start free trial →</a>
            <button class="menu-btn" aria-expanded="false" aria-controls="mobile-menu" aria-label="Open menu">
              <svg width="22" height="18" viewBox="0 0 22 18"><path d="M2 2h18M2 9h18M2 16h18" stroke="#141414" stroke-width="3" stroke-linecap="round"/></svg>
            </button>
          </div>
        </nav>
        <div class="box mobile-menu" id="mobile-menu">
          ${LINKS.map(([h, t]) => `<a href="${h}"${cur(h)}>${t}</a>`).join('')}
          <a href="login.html">Log in</a>
          <a class="btn r" href="signup.html" style="margin-top:10px;border:3px solid #141414">Start free trial →</a>
        </div>
      </div>`;
    const btn = header.querySelector('.menu-btn');
    const menu = header.querySelector('.mobile-menu');
    btn.addEventListener('click', () => {
      const open = menu.classList.toggle('open');
      btn.setAttribute('aria-expanded', open);
      btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    });
  }

  const footer = document.getElementById('site-footer');
  if (footer) {
    footer.innerHTML = `
      <div class="wrap">
        <div class="fgrid">
          <div><a class="logo" href="index.html"><img src="assets/brand/mark-cream-180.png" alt="" width="180" height="180"><span>OmniChalk</span></a>
            <p style="margin-top:16px;max-width:320px;opacity:.8">Every teaching tool on one platform, for teachers who'd rather be teaching. Made by a teacher, for teachers.</p></div>
          <div><h5>Product</h5><ul><li><a href="features.html">Teacher Hub</a></li><li><a href="students.html">Student Hub</a></li><li><a href="games.html">Games library</a></li><li><a href="pricing.html">Pricing</a></li></ul></div>
          <div><h5>Get started</h5><ul><li><a href="signup.html">Start free trial</a></li><li><a href="login.html">Teacher log in</a></li><li><a href="login.html?role=student">Student log in</a></li><li><a href="pricing.html#faq">FAQ</a></li></ul></div>
          <div><h5>Help</h5><ul><li><a href="#">Help center</a></li><li><a href="privacy.html">Privacy &amp; student safety</a></li><li><a href="terms.html">Terms</a></li><li><a href="contact.html">Contact</a></li></ul></div>
        </div>
        <div class="fbottom"><span>© ${new Date().getFullYear()} Omnichalk. All rights reserved.</span><span>Made with ☕ and a red pen.</span></div>
      </div>`;
  }

  // Game library filters
  document.querySelectorAll('[data-filter]').forEach((b) => {
    b.addEventListener('click', () => {
      const f = b.dataset.filter;
      document.querySelectorAll('[data-filter]').forEach((x) => x.setAttribute('aria-pressed', x === b));
      document.querySelectorAll('[data-subject]').forEach((g) => {
        g.style.display = f === 'all' || g.dataset.subject === f ? '' : 'none';
      });
    });
  });

  // Teacher / student toggle on the log in page
  const toggle = document.querySelector('.role-toggle');
  if (toggle) {
    const setRole = (role) => {
      toggle.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x.dataset.role === role));
      document.querySelectorAll('[data-for-role]').forEach((el) => { el.hidden = el.dataset.forRole !== role; });
    };
    toggle.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setRole(b.dataset.role)));
    setRole(new URLSearchParams(location.search).get('role') === 'student' ? 'student' : 'teacher');
  }

  // Simple client-side validation. With Supabase configured, valid forms are handed to auth-pages.js.
  document.querySelectorAll('form[data-validate]').forEach((form) => {
    form.querySelector('[name=terms]')?.addEventListener('change', (e) => {
      if (e.target.checked) e.target.closest('.consent').classList.remove('invalid');
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      let ok = true;
      form.querySelectorAll('.field').forEach((f) => {
        const input = f.querySelector('input,select');
        if (!input || input.closest('[hidden]') || !input.getClientRects().length) return;
        let valid = input.checkValidity();
        if (input.name === 'confirm') valid = valid && input.value === form.querySelector('[name=password]').value;
        f.classList.toggle('invalid', !valid);
        if (!valid) ok = false;
      });
      const terms = form.querySelector('[name=terms]');
      if (terms) {
        terms.closest('.consent').classList.toggle('invalid', !terms.checked);
        if (!terms.checked) ok = false;
      }
      if (!ok) { form.querySelector('.invalid input, .invalid select')?.focus(); return; }
      // Live accounts: assets/auth-pages.js signs the teacher or student in.
      if (form.dataset.auth && window.CB && window.CB.live) {
        form.dispatchEvent(new CustomEvent('cb:submit', { bubbles: true }));
        return;
      }
      // Preview mode: no real accounts yet, so go straight to the hub prototypes.
      if (form.dataset.go) {
        const student = document.querySelector('.role-toggle [data-role=student][aria-pressed=true]');
        location.href = student ? 'student/' : form.dataset.go;
        return;
      }
      const done = document.querySelector(form.dataset.success);
      if (done) { form.style.display = 'none'; done.style.display = 'block'; done.focus(); }
    });
  });
})();

// Chalke walks and waves while the page is scrolling
(function(){
  var root=document.documentElement,t;
  window.addEventListener('scroll',function(){
    root.classList.add('is-scrolling');
    clearTimeout(t);t=setTimeout(function(){root.classList.remove('is-scrolling')},250);
  },{passive:true});
})();

// Chalke chat helper (bottom right)
(function () {
  const s = document.createElement('script');
  s.src = '/assets/chalke-chat.js';
  s.defer = true;
  document.body.appendChild(s);
})();
