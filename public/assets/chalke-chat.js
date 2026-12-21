// Chalke, the chat helper in the bottom-right corner of every marketing page and the Teacher Hub.
// Talks to /api/chalke (src/chalke.js). The conversation is kept for this tab only.
(function () {
  if (document.getElementById('chalke-chat')) return;
  const KEY = 'chalke-chat-v1';
  // <script src="/assets/chalke-chat.js" data-context="teacher"> greets teachers inside the Teacher Hub.
  const TEACHER = (document.currentScript && document.currentScript.dataset.context) === 'teacher';
  const HELLO = TEACHER
    ? "Hi, I'm Chalke! 👋 Stuck on something in your Teacher Hub? Ask me how to use the gradebook, points, games, seating charts or anything else."
    : "Hi, I'm Chalke! 👋 Ask me anything about Omnichalk: features, pricing, games or how to get your class set up.";
  const SUGGEST = TEACHER
    ? ['How do I give points?', 'How do students log in?', 'How do I host a game?', 'How does billing work?']
    : ['How much does it cost?', 'How do students log in?', 'What games are there?', 'How do I add my class?'];
  if (!document.querySelector('link[href="/assets/chalke-chat.css"]')) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/assets/chalke-chat.css';
    document.head.appendChild(css);
  }
  let msgs = [];
  try { msgs = JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch (e) { msgs = []; }
  let busy = false;

  const root = document.createElement('div');
  root.id = 'chalke-chat';
  root.innerHTML = `
    <button class="cc-launch" type="button" aria-label="Chat with Chalke" title="Ask Chalke" aria-expanded="false" aria-controls="cc-panel">
      <img src="/assets/brand/chalke-face.webp" alt="" width="64" height="64">
    </button>
    <div class="cc-panel" id="cc-panel" role="dialog" aria-label="Chat with Chalke" hidden>
      <div class="cc-head">
        <img src="/assets/brand/chalke-face.webp" alt="" width="44" height="44">
        <div><b>Chalke</b><small>OmniChalk helper · AI</small></div>
        <button class="cc-close" type="button" aria-label="Close chat">✕</button>
      </div>
      <div class="cc-log" aria-live="polite"></div>
      <div class="cc-suggest"></div>
      <form class="cc-form">
        <label class="cc-sr" for="cc-input">Message Chalke</label>
        <textarea id="cc-input" rows="1" maxlength="2000" placeholder="Ask about Omnichalk…"></textarea>
        <button type="submit" aria-label="Send">➤</button>
      </form>
      <p class="cc-note">Chalke is an AI and can make mistakes. Don't share passwords or student info.</p>
    </div>`;
  document.body.appendChild(root);

  const launch = root.querySelector('.cc-launch');
  const panel = root.querySelector('.cc-panel');
  const log = root.querySelector('.cc-log');
  const suggest = root.querySelector('.cc-suggest');
  const form = root.querySelector('.cc-form');
  const input = root.querySelector('#cc-input');

  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // A small, safe Markdown subset: **bold**, [links](/path or https://), bullet lists, paragraphs.
  function md(text) {
    const lines = esc(text).split('\n');
    let html = '', list = false;
    for (const raw of lines) {
      let l = raw
        .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
        .replace(/\[([^\]]+)\]\(((?:\/|https:\/\/)[^)\s]*)\)/g, (m, t, u) => `<a href="${u}"${u.startsWith('/') ? '' : ' target="_blank" rel="noopener"'}>${t}</a>`);
      const item = /^\s*[-*•]\s+(.*)/.exec(l);
      if (item) { if (!list) { html += '<ul>'; list = true; } html += `<li>${item[1]}</li>`; continue; }
      if (list) { html += '</ul>'; list = false; }
      if (l.trim()) html += `<p>${l}</p>`;
    }
    if (list) html += '</ul>';
    return html;
  }

  function bubble(role, text) {
    const d = document.createElement('div');
    d.className = 'cc-msg ' + (role === 'user' ? 'me' : 'bot');
    d.innerHTML = role === 'user' ? `<p>${esc(text)}</p>` : md(text);
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
    return d;
  }

  function render() {
    log.innerHTML = '';
    bubble('assistant', HELLO);
    msgs.forEach((m) => bubble(m.role, m.content));
    suggest.innerHTML = msgs.length ? '' : SUGGEST.map((s) => `<button type="button">${esc(s)}</button>`).join('');
  }

  function save() { try { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-20))); } catch (e) {} }

  function open(state) {
    panel.hidden = !state;
    launch.setAttribute('aria-expanded', String(state));
    root.classList.toggle('open', state);
    if (state) { render(); setTimeout(() => input.focus(), 50); }
  }

  async function send(text) {
    text = text.trim();
    if (!text || busy) return;
    busy = true;
    suggest.innerHTML = '';
    msgs.push({ role: 'user', content: text });
    bubble('user', text);
    input.value = '';
    const out = bubble('assistant', '');
    out.classList.add('typing');
    out.innerHTML = '<span class="cc-dots"><i></i><i></i><i></i></span>';
    let reply = '';
    try {
      const res = await fetch('/api/chalke', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: msgs }),
      });
      if (!res.ok || !res.body) {
        reply = (await res.text()) || 'Oops, my chalk snapped. Try again in a moment.';
      } else {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          reply += dec.decode(value, { stream: true });
          out.classList.remove('typing');
          out.innerHTML = md(reply);
          log.scrollTop = log.scrollHeight;
        }
      }
    } catch (e) {
      reply = "I can't reach the board right now. Check your connection, or use the [Contact page](/contact.html).";
    }
    out.classList.remove('typing');
    out.innerHTML = md(reply);
    log.scrollTop = log.scrollHeight;
    msgs.push({ role: 'assistant', content: reply });
    save();
    busy = false;
  }

  launch.addEventListener('click', () => open(panel.hidden));
  root.querySelector('.cc-close').addEventListener('click', () => { open(false); launch.focus(); });
  suggest.addEventListener('click', (e) => { if (e.target.tagName === 'BUTTON') send(e.target.textContent); });
  form.addEventListener('submit', (e) => { e.preventDefault(); send(input.value); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input.value); }
  });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 120) + 'px'; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { open(false); launch.focus(); } });
})();
