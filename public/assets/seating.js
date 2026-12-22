/* Omnichalk seating charts: room geometry, templates and drawing.
   Shared by the Teacher Hub (editable) and the substitute page (read-only).

   layout = { items: [{ id, kind, x, y, r, n }] }
     The room is 100 units wide and 70 tall; 1 unit = 1% of the room's width.
     x, y: the item's center in room units. r: rotation in degrees, clockwise.
     n: seats (round, square, rect, row) or length in tens of units (board).
     kind: round | square | rect | desk | row | teacher | door | board
   seats = { "<itemId>.<seatIndex>": "<student id>" }

   roomHTML(layout, seats, namesById, opts) returns the room's HTML. Seats show numbers 1, 2, 3 in layout order. Put it inside an element
   with a width: everything is sized in container-query units (cqw) of the .oc-room element.
   opts: { readOnly, selected (item id), pick (seat key), arrange (bool) } */
(function () {
  const SEAT = 6;
  const W = 100, H = 70;
  const KINDS = {
    round: { label: 'Round table', min: 2, max: 10, n: 6 },
    square: { label: 'Square table', min: 4, max: 12, n: 4 },
    rect: { label: 'Long table', min: 2, max: 14, n: 6 },
    desk: { label: 'Desk', min: 1, max: 1, n: 1 },
    row: { label: 'Row of desks', min: 2, max: 12, n: 5 },
    teacher: { label: 'Teacher desk', min: 0, max: 0, n: 0 },
    door: { label: 'Door', min: 0, max: 0, n: 0 },
    board: { label: 'Board', min: 1, max: 8, n: 4 }
  };
  const seatsOf = it => (['round', 'square', 'rect', 'row'].includes(it.kind) ? it.n : it.kind === 'desk' ? 1 : 0);

  // Item geometry in room units, relative to the item's top-left corner.
  function geom(it) {
    const n = Math.max(0, it.n | 0), S = SEAT;
    if (it.kind === 'round') {
      const D = Math.max(10, n * 2.4 + 2), B = D + S * 1.4;
      return { w: B, h: B, tables: [{ x: (B - D) / 2, y: (B - D) / 2, w: D, h: D, round: true }],
        seats: Array.from({ length: n }, (_, i) => { const a = (-90 + i * 360 / n) * Math.PI / 180, R = D / 2 + S * 0.45; return { x: B / 2 + R * Math.cos(a), y: B / 2 + R * Math.sin(a) }; }) };
    }
    if (it.kind === 'square') {
      const per = Math.ceil(n / 4), T = Math.max(10, per * (S + 1) + 1), pad = S * 1.1, B = T + 2 * pad, seats = [];
      [0, 1, 2, 3].forEach(side => {
        const c = Math.floor(n / 4) + (side < n % 4 ? 1 : 0);
        for (let k = 0; k < c; k++) {
          const t = pad + (k + 0.5) / c * T;
          if (side === 0) seats.push({ x: t, y: pad - S * 0.45 });
          if (side === 1) seats.push({ x: t, y: pad + T + S * 0.45 });
          if (side === 2) seats.push({ x: pad - S * 0.45, y: t });
          if (side === 3) seats.push({ x: pad + T + S * 0.45, y: t });
        }
      });
      return { w: B, h: B, tables: [{ x: pad, y: pad, w: T, h: T }], seats };
    }
    if (it.kind === 'rect') {
      const k = Math.ceil(n / 2), m = n - k, L = Math.max(10, k * (S + 1) + 1), Dp = 7, pad = S * 1.1;
      const seats = [];
      for (let i = 0; i < k; i++) seats.push({ x: 1 + (i + 0.5) * L / k, y: pad - S * 0.45 });
      for (let i = 0; i < m; i++) seats.push({ x: 1 + (i + 0.5) * L / m, y: pad + Dp + S * 0.45 });
      return { w: L + 2, h: Dp + 2 * pad, tables: [{ x: 1, y: pad, w: L, h: Dp }], seats };
    }
    if (it.kind === 'desk') return { w: 8, h: 6, tables: [], seats: [{ x: 4, y: 3, desk: true }] };
    if (it.kind === 'row') return { w: n * 8, h: 6, tables: [], seats: Array.from({ length: n }, (_, i) => ({ x: 4 + i * 8, y: 3, desk: true })) };
    if (it.kind === 'teacher') return { w: 15, h: 7, tables: [{ x: 0, y: 0, w: 15, h: 7, label: 'Teacher' }], seats: [] };
    if (it.kind === 'door') return { w: 10, h: 2.4, tables: [{ x: 0, y: 0, w: 10, h: 2.4, label: 'Door', cls: 'door' }], seats: [] };
    if (it.kind === 'board') { const L = Math.max(1, n || 4) * 10; return { w: L, h: 3.6, tables: [{ x: 0, y: 0, w: L, h: 3.6, label: 'Board', cls: 'board' }], seats: [] }; }
    return { w: 8, h: 6, tables: [], seats: [] };
  }

  let uid = 0;
  const newId = () => 't' + Date.now().toString(36) + (uid++).toString(36);

  // Starting layouts sized for the class.
  function template(kind, students) {
    const N = Math.max(students | 0, 12), items = [];
    const front = (tx = 88) => { items.push({ id: newId(), kind: 'board', x: 50, y: 3, r: 0, n: 4 }); items.push({ id: newId(), kind: 'teacher', x: tx, y: 6, r: 0, n: 0 }); items.push({ id: newId(), kind: 'door', x: 2, y: 62, r: 90, n: 0 }); };
    const grid = (k, count, n, cols) => {
      const rows = Math.ceil(count / cols);
      for (let i = 0; i < count; i++) {
        const c = i % cols, r = Math.floor(i / cols);
        items.push({ id: newId(), kind: k, x: Math.round(W * (c + 0.5) / cols * 10) / 10, y: Math.round((14 + (H - 14) * (r + 0.5) / rows) * 10) / 10, r: 0, n });
      }
    };
    if (kind === 'blank') { front(); return items; }
    front(kind === 'ushape' ? 74 : 88);
    if (kind === 'pods') { const c = Math.min(Math.ceil(N / 4), 12); grid('square', c, 4, Math.min(4, c)); }
    else if (kind === 'groups') { const c = Math.min(Math.ceil(N / 6), 9); grid('rect', c, 6, Math.min(3, c)); }
    else if (kind === 'round') { const c = Math.min(Math.ceil(N / 6), 12); grid('round', c, 6, c > 6 ? 4 : Math.min(3, c)); }
    else if (kind === 'ushape') {
      const side = Math.max(2, Math.min(7, Math.ceil((N - 10) / 2)));
      items.push({ id: newId(), kind: 'row', x: 50, y: 66.5, r: 0, n: Math.max(4, Math.min(12, N - 2 * side)) });
      items.push({ id: newId(), kind: 'row', x: 6, y: 35, r: 90, n: side });
      items.push({ id: newId(), kind: 'row', x: 94, y: 35, r: 90, n: side });
    } else { // rows
      const per = 6, rows = Math.min(Math.ceil(N / per), 6);
      for (let r = 0; r < rows; r++) items.push({ id: newId(), kind: 'row', x: 50, y: Math.round((16 + r * (48 / Math.max(rows - 1, 1))) * 10) / 10, r: 0, n: per });
    }
    return items;
  }

  // All seat keys in layout order.
  const seatKeys = layout => (layout.items || []).flatMap(it => Array.from({ length: seatsOf(it) }, (_, i) => it.id + '.' + i));

  // Drop seats that point at removed items, missing seats or students not in the roster.
  function prune(layout, seats, ids) {
    const ok = new Set(seatKeys(layout)), roster = ids ? new Set(ids) : null, used = new Set(), out = {};
    Object.entries(seats || {}).forEach(([k, v]) => { if (ok.has(k) && v && (!roster || roster.has(v)) && !used.has(v)) { out[k] = v; used.add(v); } });
    return out;
  }

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const short = name => { const p = String(name || '').trim().split(/\s+/); return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0] + '.' : p[0] || ''; };
  const u = v => (Math.round(v * 100) / 100) + 'cqw';

  function itemHTML(it, seats, names, opts, first) {
    const g = geom(it), r = it.r || 0;
    const tables = g.tables.map(t => `<div class="oc-table${t.round ? ' round' : ''}${t.cls ? ' ' + t.cls : ''}" style="left:${u(t.x)};top:${u(t.y)};width:${u(t.w)};height:${u(t.h)}">${t.label ? `<span style="transform:rotate(${-r}deg)">${t.label}</span>` : ''}</div>`).join('');
    const ss = g.seats.map((s, i) => {
      const k = it.id + '.' + i, sid = seats[k], nm = sid ? names[sid] || '' : '';
      const w = s.desk ? 7.2 : SEAT, h = s.desk ? 5.4 : SEAT;
      const cls = 'oc-seat' + (s.desk ? ' desk' : '') + (sid ? ' on' : '') + (opts.pick === k ? ' pick' : '');
      const tag = opts.readOnly ? 'div' : 'button';
      return `<${tag} ${tag === 'button' ? 'type="button" ' : ''}class="${cls}" data-seatk="${k}" style="left:${u(s.x - w / 2)};top:${u(s.y - h / 2)};width:${u(w)};height:${u(h)}" ${nm ? `title="${esc(nm)}"` : ''} aria-label="Seat ${first + i}${nm ? ': ' + esc(nm) : ', empty'}"><b class="oc-num">${first + i}</b><span style="transform:rotate(${-r}deg)">${esc(short(nm))}</span></${tag}>`;
    }).join('');
    return `<div class="oc-item k-${it.kind}${opts.selected === it.id ? ' sel' : ''}" data-it="${esc(it.id)}" style="left:${u(it.x - g.w / 2)};top:${u(it.y - g.h / 2)};width:${u(g.w)};height:${u(g.h)};transform:rotate(${r}deg)">${tables}${ss}</div>`;
  }

  function roomHTML(layout, seats, names, opts = {}) {
    const items = (layout && layout.items) || [];
    let n = 1; // seats are numbered 1, 2, 3 in layout order, the same order as seatKeys()
    return `<div class="oc-room${opts.arrange ? ' arrange' : ''}${opts.readOnly ? ' ro' : ''}" id="${opts.id || ''}">${items.map(it => { const h = itemHTML(it, seats || {}, names || {}, opts, n); n += seatsOf(it); return h; }).join('')}</div>`;
  }

  // Move an item's element without redrawing the room (used while dragging).
  function place(el, it) { const g = geom(it); el.style.left = u(it.x - g.w / 2); el.style.top = u(it.y - g.h / 2); }

  window.OCSeating = { W, H, SEAT, KINDS, geom, template, seatKeys, seatsOf, prune, roomHTML, place, newId, short };
})();
