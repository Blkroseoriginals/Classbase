/* Omnichalk support chat widget + announcement banner.
 *
 * Teacher Hub: <script src="/assets/support-chat.js" defer></script>
 * Admin console preview: <script src="/assets/support-chat.js" data-preview defer></script>
 *   (no launcher until window.CBChat.open() is called)
 *
 * PREVIEW MODE: everything lives in this browser's localStorage, shared with
 * the admin console at /admin/ on the same origin:
 *   cb-support   { convos: [ { id, teacherId, teacher:{name,email,school}, status, adminUnread, teacherUnread, msgs:[{from,text,at}] } ] }
 *   cb-bot       { on, name, owner, greeting, hours, faq:[{q,keys:[],a}] }
 *   cb-announce  { id, on, text, tone, link, linkText }
 * In production these become backend tables (see docs/admin-console.md); the
 * bot reply moves to a server endpoint that calls an AI model with the FAQ as context.
 */
(function () {
  if (window.CBChat) return;
  var me = document.currentScript;
  var PREVIEW = !!(me && me.hasAttribute('data-preview'));

  var DEFAULT_BOT = {
    on: true,
    name: 'Omnichalk helper',
    owner: 'Tyler',
    greeting: "Hi! I'm the Omnichalk helper. Ask me anything about your hub, or tap a question below. I can pass you to Tyler any time.",
    hours: 'Tyler usually answers within a few hours on school days.',
    faq: [
      { q: 'How does the free trial work?', keys: ['trial', 'free', 'month', 'days left'], a: 'Your first 30 days are free with every feature. You only add a card if you decide to stay, then it is $25/month. If you do nothing, your account pauses and your classes stay saved.' },
      { q: 'How do I add a card or change billing?', keys: ['card', 'billing', 'pay', 'payment', 'invoice', 'receipt', 'charge'], a: 'Open Plan & billing in the left menu (under Account). You can add or change a card there and download receipts for reimbursement.' },
      { q: 'How do students join my class?', keys: ['student', 'join', 'code', 'roster', 'add student'], a: 'Each period has a class code. Students open the Student Hub, choose Join a class and type the code. They never need an email or a payment.' },
      { q: 'How do I hide or rename tabs?', keys: ['tab', 'hide', 'rename', 'menu', 'sidebar', 'my tabs'], a: 'Open My tabs under Account. Switch any tab off to hide it, or type a new name to rename it. Changes save right away.' },
      { q: 'Can my school pay for Omnichalk?', keys: ['school', 'district', 'admin', 'reimburse', 'purchase order'], a: 'Yes. We offer school and district plans with one invoice, or you can send your admin a receipt for reimbursement. I can pass you to Tyler for a quote.' },
      { q: 'How do I cancel?', keys: ['cancel', 'stop', 'unsubscribe', 'refund'], a: 'You can cancel from Plan & billing in two clicks and keep access until the end of the month you paid for. If something is not working, tell me first and I will get Tyler to help.' },
      { q: 'How do I launch a game?', keys: ['game', 'arcade', 'play', 'quiz game'], a: 'Open Arcade, pick a game or build one from the Question Bank, then press Host. Students join from their Student Hub with the code on your screen.' }
    ]
  };

  function load(k, d) { try { var v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v } catch (e) { return d } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch (e) {} }
  function bot() { var b = load('cb-bot', null); if (!b) return DEFAULT_BOT; var o = {}; for (var k in DEFAULT_BOT) o[k] = b[k] != null ? b[k] : DEFAULT_BOT[k]; return o }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] }) }
  function now() { return Date.now() }

  function teacher() {
    var s = load('cb-setup', null);
    if (PREVIEW) return { id: 'local-preview', name: 'Preview teacher', email: 'preview@classbase.app', school: 'Admin preview' };
    if (!s) return { id: 'local-farias', name: 'Mr. Farias', email: 'sample teacher', school: 'Sample school' };
    var name = ((s.title ? s.title + ' ' : '') + (s.last || s.first || 'Teacher')).trim();
    return { id: s.accountId || 'local-' + (s.email || name).toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: name, email: s.email || '', school: s.school || '' };
  }

  function store() { var s = load('cb-support', null); return s && s.convos ? s : { convos: [] } }
  function myConvo(create) {
    var t = teacher(), s = store();
    var c = s.convos.filter(function (x) { return x.teacherId === t.id })[0];
    if (!c && create) {
      c = { id: 'c' + now(), teacherId: t.id, teacher: { name: t.name, email: t.email, school: t.school }, status: 'bot', adminUnread: false, teacherUnread: false, msgs: [{ from: 'bot', text: bot().greeting, at: now() }] };
      s.convos.unshift(c); save('cb-support', s);
    }
    return c;
  }
  function update(fn) { var s = store(), t = teacher(); var c = s.convos.filter(function (x) { return x.teacherId === t.id })[0]; if (!c) return; fn(c); s.convos = [c].concat(s.convos.filter(function (x) { return x !== c })); save('cb-support', s) }

  function answer(text) {
    var b = bot(), t = text.toLowerCase(), best = null, score = 0;
    b.faq.forEach(function (f) { var n = 0; (f.keys || []).forEach(function (k) { k = String(k || '').toLowerCase().trim(); if (!k) return; var re = new RegExp('(^|[^a-z0-9])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(s|es)?($|[^a-z0-9])'); if (re.test(t)) n += k.length > 4 ? 2 : 1 }); if (n > score) { score = n; best = f } });
    if (/\b(human|person|tyler|owner|real|talk to|someone)\b/.test(t)) return { handoff: true };
    return best ? { text: best.a } : { text: "I'm not sure about that one. Want me to pass it to " + b.owner + '? You will get the answer right here.', offer: true };
  }

  /* ---------- UI (shadow DOM so the hub's CSS and ours never collide) ---------- */
  var host = document.createElement('div'); host.id = 'cb-support-root';
  var root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<style>' +
    ':host{--y:#FFC83D;--r:#F2542D;--b:#2F4BF0;--k:#141414;--c:#FBF3E4;--card:#fff;--ink:#141414;--line:#141414;--soft:#F3E8D2;font:15px/1.45 "Space Grotesk",system-ui,sans-serif}' +
    '@media (prefers-color-scheme:dark){:host(:not(.light)){--card:#1E1E1E;--ink:#FBF3E4;--line:#FBF3E4;--soft:#2A2A2A}}:host(.dark){--card:#1E1E1E;--ink:#FBF3E4;--line:#FBF3E4;--soft:#2A2A2A}' +
    '*{box-sizing:border-box;min-width:0}button,input,textarea{font:inherit;color:inherit}' +
    '.fab{position:fixed;right:20px;bottom:20px;z-index:2147483000;width:62px;height:62px;border-radius:50%;background:var(--y);color:var(--k);border:3px solid var(--k);box-shadow:4px 4px 0 var(--k);display:grid;place-items:center;cursor:pointer;transition:transform .1s}' +
    '.fab:hover{transform:translate(-1px,-1px) rotate(-6deg)}.fab svg{width:30px;height:30px}.fab .dot{position:absolute;top:-4px;right:-4px;min-width:22px;height:22px;border-radius:11px;background:var(--r);color:#fff;border:2.5px solid var(--k);font-weight:700;font-size:12px;display:none;place-items:center;padding:0 5px}.fab .dot.on{display:grid}' +
    '.panel{position:fixed;right:20px;bottom:96px;z-index:2147483000;width:min(380px,calc(100vw - 24px));height:min(560px,calc(100vh - 120px));background:var(--card);color:var(--ink);border:3px solid var(--line);border-radius:20px;box-shadow:6px 6px 0 var(--line);display:none;flex-direction:column;overflow:hidden}.panel.on{display:flex}' +
    '.hd{background:var(--k);color:var(--c);padding:12px 14px;display:flex;gap:10px;align-items:center}.hd .mk{width:38px;height:38px;border-radius:11px;background:var(--y);border:2.5px solid var(--c);display:grid;place-items:center;transform:rotate(-6deg);flex:none;color:var(--k)}.hd b{font-family:"Archivo Black",sans-serif;font-weight:400;font-size:16px;display:block;line-height:1.1}.hd small{opacity:.8;font-size:12.5px}.hd .x{margin-left:auto;background:none;border:2px solid #555;color:var(--c);border-radius:10px;width:36px;height:36px;cursor:pointer;font-size:18px;flex:none}' +
    '.log{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:10px;background:var(--soft)}' +
    '.m{max-width:85%;padding:9px 13px;border:2.5px solid var(--line);border-radius:16px;white-space:pre-wrap;overflow-wrap:anywhere}.m.teacher{align-self:flex-end;background:var(--b);color:#fff;border-bottom-right-radius:4px}.m.bot{align-self:flex-start;background:var(--card);border-bottom-left-radius:4px}.m.owner{align-self:flex-start;background:var(--y);color:var(--k);border-bottom-left-radius:4px}.m.sys{align-self:center;border-style:dashed;font-size:13px;background:transparent}.who{font-size:11.5px;font-weight:700;opacity:.75;display:block;margin-bottom:2px}' +
    '.chips{display:flex;flex-wrap:wrap;gap:6px}.chip{border:2.5px solid var(--line);background:var(--card);border-radius:999px;padding:5px 11px;font-weight:700;font-size:13px;cursor:pointer;min-height:36px}.chip.y{background:var(--y);color:var(--k)}' +
    'form{display:flex;gap:8px;padding:10px;border-top:3px solid var(--line);background:var(--card)}textarea{flex:1;resize:none;height:44px;border:2.5px solid var(--line);border-radius:14px;padding:9px 12px;background:var(--card);font-size:16px}.send{border:3px solid var(--line);background:var(--r);color:#fff;border-radius:14px;font-weight:700;padding:0 14px;cursor:pointer;box-shadow:2px 2px 0 var(--line)}' +
    ':focus-visible{outline:3px solid var(--b);outline-offset:2px}.typing{font-size:13px;opacity:.7;align-self:flex-start}' +
    '@media (max-width:520px){.panel{right:12px;bottom:88px}.fab{right:14px;bottom:14px}}' +
    '@media (prefers-reduced-motion:reduce){*{transition:none!important}}' +
    '</style>' +
    '<button class="fab" aria-label="Help and support chat" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.8A8 8 0 1 1 21 12z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/></svg><span class="dot"></span></button>' +
    '<section class="panel" role="dialog" aria-label="Omnichalk support"><div class="hd"><span class="mk"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M4 7h16M4 12h10M4 17h13"/></svg></span><div><b class="ttl">Omnichalk help</b><small class="sub"></small></div><button class="x" aria-label="Close chat">✕</button></div><div class="log" aria-live="polite"></div><form><textarea placeholder="Type a question…" aria-label="Message"></textarea><button class="send" type="submit">Send</button></form></section>';

  var $ = function (s) { return root.querySelector(s) };
  var fab = $('.fab'), panel = $('.panel'), log = $('.log'), ta = $('textarea');
  if (PREVIEW) fab.style.display = 'none';
  var typing = false;

  function syncTheme() { var t = document.documentElement.getAttribute('data-theme'); host.classList.toggle('dark', t === 'dark'); host.classList.toggle('light', t === 'light') }
  syncTheme(); new MutationObserver(syncTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  function render() {
    var b = bot(), c = myConvo(false);
    $('.ttl').textContent = b.on ? b.name : 'Message ' + b.owner;
    $('.sub').textContent = c && c.status === 'open' ? 'Passed to ' + b.owner + '. ' + b.hours : 'Instant answers, or reach ' + b.owner;
    var msgs = c ? c.msgs : [{ from: 'bot', text: b.on ? b.greeting : 'Send a message and ' + b.owner + ' will reply here.', at: now() }];
    var html = msgs.map(function (m) {
      var who = m.from === 'owner' ? b.owner : m.from === 'bot' ? b.name : m.from === 'sys' ? '' : 'You';
      return '<div class="m ' + m.from + '">' + (who && m.from !== 'teacher' ? '<span class="who">' + esc(who) + '</span>' : '') + esc(m.text) + '</div>';
    }).join('');
    if (typing) html += '<div class="typing">' + esc(b.name) + ' is typing…</div>';
    var last = msgs[msgs.length - 1];
    if (!typing && b.on && (!c || c.status === 'bot')) {
      var quick = b.faq.slice(0, 4).map(function (f, i) { return '<button class="chip" data-q="' + i + '">' + esc(f.q) + '</button>' }).join('');
      html += '<div class="chips">' + quick + '<button class="chip y" data-handoff>Talk to ' + esc(b.owner) + '</button></div>';
    }
    log.innerHTML = html; log.scrollTop = log.scrollHeight;
    var unread = c && c.teacherUnread && !panel.classList.contains('on');
    var dot = $('.dot'); dot.classList.toggle('on', !!unread); dot.textContent = unread ? '1' : '';
  }

  function open() { fab.style.display = ''; panel.classList.add('on'); fab.setAttribute('aria-expanded', 'true'); var c = myConvo(false); if (c && c.teacherUnread) update(function (x) { x.teacherUnread = false }); render(); setTimeout(function () { ta.focus() }, 50) }
  function close() { panel.classList.remove('on'); fab.setAttribute('aria-expanded', 'false'); if (PREVIEW) fab.style.display = 'none'; render() }

  function handoff(reason) {
    var b = bot();
    myConvo(true);
    update(function (c) { c.status = 'open'; c.adminUnread = true; c.msgs.push({ from: 'sys', text: (reason || 'Passed to ' + b.owner) + '. You will see the reply here and by email.', at: now() }) });
    render();
  }

  function send(text) {
    text = text.trim(); if (!text) return;
    myConvo(true);
    var c0 = myConvo(false);
    update(function (c) { c.msgs.push({ from: 'teacher', text: text, at: now() }); if (c.status !== 'bot') c.adminUnread = true; if (c.status === 'closed') c.status = 'open' });
    render();
    var b = bot();
    if (!b.on || c0.status === 'open') return;
    typing = true; render();
    setTimeout(function () {
      typing = false;
      var r = answer(text);
      if (r.handoff) { handoff('Passed to ' + b.owner) ; return }
      update(function (c) { c.msgs.push({ from: 'bot', text: r.text, at: now(), offer: !!r.offer }); c.lastBotMiss = !!r.offer });
      render();
    }, 650);
  }

  fab.addEventListener('click', function () { panel.classList.contains('on') ? close() : open() });
  $('.x').addEventListener('click', close);
  $('form').addEventListener('submit', function (e) { e.preventDefault(); var v = ta.value; ta.value = ''; send(v) });
  ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('form').requestSubmit() } });
  log.addEventListener('click', function (e) {
    var q = e.target.closest('[data-q]'); if (q) { send(bot().faq[+q.dataset.q].q); return }
    if (e.target.closest('[data-handoff]')) { myConvo(true); update(function (c) { c.msgs.push({ from: 'teacher', text: 'I would like to talk to ' + bot().owner + '.', at: now() }) }); handoff() }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && panel.classList.contains('on')) close() });
  window.addEventListener('storage', function (e) { if (e.key === 'cb-support' || e.key === 'cb-bot') { if (panel.classList.contains('on')) { var c = myConvo(false); if (c && c.teacherUnread) update(function (x) { x.teacherUnread = false }) } render() } if (e.key === 'cb-announce') banner() });

  /* ---------- Announcement banner (set from the admin console) ---------- */
  var bar = null;
  function banner() {
    if (PREVIEW) return;
    var a = load('cb-announce', null), gone = load('cb-announce-dismissed', '');
    if (bar) { bar.remove(); bar = null }
    if (!a || !a.on || !a.text || gone === a.id) return;
    bar = document.createElement('div');
    var bg = a.tone === 'r' ? '#F2542D' : a.tone === 'b' ? '#2F4BF0' : '#FFC83D', fg = a.tone === 'y' || !a.tone ? '#141414' : '#fff';
    bar.setAttribute('role', 'status');
    bar.style.cssText = 'position:sticky;top:0;z-index:50;display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap;padding:10px 16px;background:' + bg + ';color:' + fg + ';border-bottom:3px solid #141414;font:700 15px/1.4 "Space Grotesk",system-ui,sans-serif;text-align:center';
    bar.innerHTML = '<span>' + esc(a.text) + '</span>' + (a.link ? '<a href="' + esc(a.link) + '" style="color:inherit;text-decoration:underline">' + esc(a.linkText || 'Learn more') + '</a>' : '') + '<button aria-label="Dismiss announcement" style="background:none;border:2px solid currentColor;color:inherit;border-radius:8px;width:30px;height:30px;cursor:pointer;font:inherit">✕</button>';
    bar.querySelector('button').onclick = function () { save('cb-announce-dismissed', a.id); bar.remove(); bar = null };
    document.body.prepend(bar);
  }

  function mount() { document.body.appendChild(host); render(); banner() }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);

  window.CBChat = { open: open, close: close, render: render, DEFAULT_BOT: DEFAULT_BOT };
})();
