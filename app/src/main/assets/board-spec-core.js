/* Board spec: the card guide an AI assistant follows, and the code that turns its JSON reply into Boards.
   The AI may use the person's book passages (by ref), the web, or its own knowledge. Every card carries a source
   badge and tag so web and AI-written content is never mistaken for a quote from the person's own sources.
   Nothing here touches the workspace: build() returns new boards for the person to approve. */
(function (root) {
  'use strict';
  const need = (name, file) => root[name] || (typeof module !== 'undefined' ? require('./' + file) : null);
  const F = () => need('SilverlightFindBoard', 'find-board-core.js');
  const FT = () => need('SilverlightFamilyTree', 'family-tree-core.js');
  const PREFIX = 'silverlight-rich-v1:', COL = 320, GAP = 24, X0 = 40, Y0 = 40, MAX_CARDS = 200, MAX_DEPTH = 1;
  const LAYOUTS = ['profile', 'grid', 'mindmap', 'list', 'free'];
  const TYPES = ['heading', 'note', 'quote', 'link', 'image', 'tasks', 'table', 'family_tree', 'board'];
  const COLORS = { yellow: '#fff3bf', blue: '#d8e7ff', green: '#cce5d0', pink: '#f8d7e3', purple: '#e2d5ee', orange: '#ffe0b8', grey: '#eeeeee', gray: '#eeeeee', white: '#ffffff' };
  const RELATIONS = ['biological', 'adoptive', 'step', 'guardian', 'partner', 'chosen', 'custom'];
  const SOURCES = {
    book: { tag: 'From your sources', badge: '📖 From your sources' },
    web: { tag: 'From the web', badge: '🌐 From the web' },
    ai: { tag: 'AI knowledge', badge: '✨ AI knowledge, not from your sources' }
  };

  const GUIDE = [
    'CARD GUIDE',
    'The app draws a Board from your JSON. You choose the cards and the layout; the app places and sizes them so the Board stays tidy.',
    '',
    'Layouts ("layout"):',
    '- profile: a page about one person, place or thing. A wide header, a side column (put "area": "side" on portrait, quick facts and family tree cards) and a main area of sections.',
    '- grid: sections in order, each a heading then cards in rows of up to 4. Good for lists, collections and quote boards.',
    '- mindmap: the title in the centre, each section around it, joined by lines.',
    '- list: one column in order, like a document.',
    '- free: you place every card yourself with "row" and "col" (both start at 0; col 0 to 5).',
    '',
    'Card types ("type") and their fields:',
    '- heading: "text". Starts a new section; cards after it belong to it until the next heading.',
    '- note: "title" (optional), "text". Plain text; a blank line starts a new paragraph, lines starting "- " become bullets, **double stars** make bold.',
    '- quote: "ref" (a paragraph ref you were given, like S1-12 or p3), "note" (optional). The app fills in the exact text and a link back to the book. Only use refs you were given.',
    '- link: "title", "url", "text" (optional). A web page.',
    '- image: "url" (a direct https image address), "title" (optional). The app tries to download it; if it cannot, it shows a link instead.',
    '- tasks: "title", "items": [{"text": "...", "done": false}].',
    '- table: "title", "rows": [["Header", "Header"], ["cell", "cell"]]. At most 50 rows and 12 columns.',
    '- family_tree: "title", "people": [{"id": "short-id", "name": "...", "about": "optional"}], "relationships": [{"from": "id", "to": "id", "type": "biological|adoptive|step|guardian|partner|chosen|custom", "label": "optional"}]. For parent types "from" is the parent and "to" is the child. partner and chosen go either way.',
    '- board: "title", "summary" (optional), "layout", "cards": [...]. A sub-board the person opens from this one. Sub-boards cannot contain further sub-boards.',
    '',
    'Optional on every card: "id" (to draw lines to it), "color" (yellow, blue, green, pink, purple, orange, grey, white), "size" (small, wide or large), "area" (side or main, profile only), "row" and "col" (free only).',
    'Lines: "lines": [{"from": "card id", "to": "card id", "label": "optional"}].',
    '',
    'Source on every card except heading and quote: "source": {"kind": "web", "url": "https://..."} for something you looked up, or {"kind": "ai"} for your own knowledge. Quotes are always from the person\'s sources. Never present web or AI content as a quote, and never invent refs.'
  ].join('\n');

  const EXAMPLE = {
    title: 'Jane Doe', layout: 'profile', summary: 'One or two sentences shown in the header.',
    cards: [
      { type: 'image', area: 'side', url: 'https://example.com/portrait.jpg', title: 'Portrait', source: { kind: 'web', url: 'https://example.com/jane' } },
      { type: 'table', area: 'side', title: 'Quick facts', rows: [['Born', '1990'], ['Home', 'Springfield']], source: { kind: 'ai' } },
      { type: 'family_tree', area: 'side', title: 'Family', people: [{ id: 'jane', name: 'Jane Doe' }, { id: 'mum', name: 'Mary Doe' }], relationships: [{ from: 'mum', to: 'jane', type: 'biological' }], source: { kind: 'ai' } },
      { type: 'heading', text: 'Biography' },
      { id: 'bio', type: 'note', text: 'A short biography.', source: { kind: 'ai' } },
      { type: 'quote', ref: 'S1-12', note: 'First appearance' }
    ],
    lines: []
  };

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  const safeUrl = u => { try { const url = new URL(String(u || '').trim()); return /^https?:$/.test(url.protocol) ? url.href : ''; } catch { return ''; } };
  // Plain text to the note format: paragraphs, "- " bullets and **bold**.
  function richText(text) {
    const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    return String(text || '').replace(/\r\n?/g, '\n').split(/\n\s*\n/).map(block => {
      const lines = block.split('\n').filter(l => l.trim());
      if (!lines.length) return '';
      if (lines.every(l => /^\s*[-•*]\s+/.test(l))) return '<ul>' + lines.map(l => '<li>' + inline(l.replace(/^\s*[-•*]\s+/, '')) + '</li>').join('') + '</ul>';
      return '<p>' + lines.map(inline).join('<br>') + '</p>';
    }).join('');
  }
  const estimate = (chars, cols = 1) => Math.min(640, Math.max(150, 110 + Math.ceil(chars / (36 * cols)) * 21));

  function source(raw, warnings, where) {
    const kind = raw && typeof raw === 'object' ? String(raw.kind || '').toLowerCase() : '';
    if (kind === 'web') { const url = safeUrl(raw.url); return url ? { kind: 'web', url } : { kind: 'web' }; }
    if (kind && kind !== 'ai') warnings.push(where + ': unknown source "' + kind + '", marked as AI knowledge.');
    return { kind: 'ai' };
  }

  /* Checks and tidies the AI's JSON. resolveRef(ref) returns a Find to Board item for a quote ref, or null.
     Returns {title, summary, layout, cards, lines, warnings}; cards that cannot be used are dropped with a warning. */
  function normalize(reply, { resolveRef = () => null, depth = 0 } = {}) {
    if (!reply || typeof reply !== 'object' || !Array.isArray(reply.cards)) throw Error('The reply has no "cards" list.');
    const warnings = [], ids = new Map(), cards = [];
    const layout = LAYOUTS.includes(reply.layout) ? reply.layout : 'grid';
    if (reply.layout && reply.layout !== layout) warnings.push('Unknown layout "' + str(reply.layout, 40) + '", used grid.');
    for (const [i, c] of reply.cards.slice(0, MAX_CARDS).entries()) {
      const where = 'Card ' + (i + 1);
      if (!c || typeof c !== 'object') { warnings.push(where + ' is not an object.'); continue; }
      const type = String(c.type || '').toLowerCase().replace(/[\s-]+/g, '_');
      if (!TYPES.includes(type)) { warnings.push(where + ': unknown type "' + str(c.type, 40) + '".'); continue; }
      const out = { type, key: 'k' + i, color: COLORS[String(c.color || '').toLowerCase()] || (/^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : ''), size: ['small', 'wide', 'large'].includes(c.size) ? c.size : '', area: c.area === 'side' ? 'side' : 'main' };
      if (Number.isInteger(c.row) && c.row >= 0 && c.row < 200) out.row = c.row;
      if (Number.isInteger(c.col) && c.col >= 0 && c.col < 6) out.col = c.col;
      if (type === 'heading') { out.text = str(c.text || c.title, 200); if (!out.text) { warnings.push(where + ': empty heading.'); continue; } }
      else if (type === 'quote') {
        const ref = String(c.ref || '').replace(/^\[|\]$/g, '').trim(), item = ref && resolveRef(ref);
        if (!item) { warnings.push(where + ': ref ' + (ref || '(none)') + ' is not in the request.'); continue; }
        out.item = item; out.ref = ref; out.note = str(c.note, 300); out.source = { kind: 'book' };
      } else {
        out.title = str(c.title, 200); out.source = source(c.source, warnings, where);
        if (type === 'note') { out.text = str(c.text, 20000); if (!out.text && !out.title) { warnings.push(where + ': empty note.'); continue; } }
        if (type === 'link' || type === 'image') { out.url = safeUrl(c.url); out.text = str(c.text, 2000); if (!out.url) { warnings.push(where + ': missing or unsafe web address.'); continue; } }
        if (type === 'tasks') { out.items = (Array.isArray(c.items) ? c.items : []).slice(0, 100).map(t => typeof t === 'string' ? { text: str(t, 500), done: false } : { text: str(t?.text, 500), done: !!t?.done }).filter(t => t.text); if (!out.items.length) { warnings.push(where + ': no tasks.'); continue; } }
        if (type === 'table') {
          out.rows = (Array.isArray(c.rows) ? c.rows : []).slice(0, 50).map(r => (Array.isArray(r) ? r : [r]).slice(0, 12).map(v => str(v, 1000).replace(/[\t\r\n]+/g, ' ')));
          if (!out.rows.length) { warnings.push(where + ': empty table.'); continue; }
        }
        if (type === 'family_tree') {
          const tree = familyTree(c, warnings, where); if (!tree) continue; out.tree = tree;
        }
        if (type === 'board') {
          if (depth >= MAX_DEPTH) { warnings.push(where + ': sub-boards inside sub-boards are not supported; left out.'); continue; }
          try { out.board = normalize({ ...c, title: c.title }, { resolveRef, depth: depth + 1 }); }
          catch (e) { warnings.push(where + ': ' + e.message); continue; }
          out.summary = str(c.summary, 600); out.board.summary = out.summary;
          if (!out.title) out.title = 'Sub-board';
          for (const w of out.board.warnings) warnings.push(out.title + ' · ' + w);
        }
      }
      if (c.id != null && String(c.id).trim()) ids.set(String(c.id).trim(), out.key);
      cards.push(out);
    }
    if (reply.cards.length > MAX_CARDS) warnings.push('Only the first ' + MAX_CARDS + ' cards were used.');
    const lines = [];
    for (const l of Array.isArray(reply.lines) ? reply.lines.slice(0, 500) : []) {
      const from = ids.get(String(l?.from ?? '').trim()), to = ids.get(String(l?.to ?? '').trim());
      if (!from || !to || from === to) { warnings.push('A line from ' + str(l?.from, 40) + ' to ' + str(l?.to, 40) + ' was left out: unknown card id.'); continue; }
      lines.push({ from, to, label: str(l.label, 120) });
    }
    if (!cards.some(c => c.type !== 'heading')) throw Error('The reply has no cards the app can use.' + (warnings.length ? ' ' + warnings.slice(0, 3).join(' ') : ''));
    return { title: str(reply.title, 100) || 'Assistant board', summary: str(reply.summary, 600), layout, cards, lines, warnings };
  }

  function familyTree(c, warnings, where) {
    const people = [], byId = new Map(), relationships = [], seen = new Set();
    for (const p of (Array.isArray(c.people) ? c.people : []).slice(0, 300)) {
      const key = String(p?.id ?? p?.name ?? '').trim(), name = str(p?.name || p?.id, 500);
      if (!key || !name || byId.has(key)) continue;
      const id = 'person-' + (people.length + 1); byId.set(key, id);
      people.push({ id, name, body: p.about ? PREFIX + richText(str(p.about, 5000)) : '' });
    }
    if (!people.length) { warnings.push(where + ': family tree has no people.'); return null; }
    for (const r of (Array.isArray(c.relationships) ? c.relationships : []).slice(0, 1000)) {
      const from = byId.get(String(r?.from ?? '').trim()), to = byId.get(String(r?.to ?? '').trim());
      let type = String(r?.type || '').toLowerCase(); if (type === 'parent') type = 'biological'; if (['spouse', 'married', 'partners'].includes(type)) type = 'partner';
      if (!RELATIONS.includes(type)) type = 'custom';
      const key = from + '>' + to + ':' + type, back = to + '>' + from + ':' + type;
      if (!from || !to || from === to || seen.has(key) || (['partner', 'chosen', 'custom'].includes(type) && seen.has(back))) continue;
      seen.add(key); relationships.push({ id: 'rel-' + (relationships.length + 1), from, to, type, label: str(r.label, 200) });
    }
    const tree = { version: 1, people, relationships };
    try { FT()?.validate(tree); }
    catch (e) {
      // A cycle in parent links: keep the people and turn the parent links into labelled custom links.
      for (const r of tree.relationships) if (FT().TYPES[r.type]?.ancestry) { r.label = r.label || FT().TYPES[r.type].label; r.type = 'custom'; }
      try { FT().validate(tree); warnings.push(where + ': parent links formed a loop, so they are shown as plain links.'); }
      catch (e2) { warnings.push(where + ': ' + e2.message); return null; }
    }
    return tree;
  }

  // Card size in grid columns and an estimated height.
  function dims(c) {
    const cols = c.size === 'wide' || c.size === 'large' || c.type === 'table' && (c.rows[0]?.length || 0) > 3 || c.type === 'family_tree' && c.tree.people.length > 3 || c.type === 'heading' ? 2 : 1;
    const w = cols * COL + (cols - 1) * GAP;
    let h;
    if (c.type === 'heading') h = 64;
    else if (c.type === 'note') h = estimate((c.title?.length || 0) + c.text.length + 60, cols);
    else if (c.type === 'quote') h = estimate(c.item.passage.end - c.item.passage.start + 120 + (c.note?.length || 0), cols) + 50;
    else if (c.type === 'link') h = 250;
    else if (c.type === 'image') h = 260;
    else if (c.type === 'tasks') h = Math.min(640, 90 + c.items.length * 30);
    else if (c.type === 'table') h = Math.min(700, 110 + c.rows.length * 31);
    else if (c.type === 'family_tree') { let levels = 1; try { levels = Math.max(...FT().generations(c.tree).values()) + 1; } catch { } h = Math.min(760, 150 + levels * 150); }
    else h = 170;
    if (c.size === 'large') h = Math.min(800, Math.round(h * 1.4));
    if (c.source && ['note', 'quote', 'tasks'].includes(c.type)) h += 40;
    return { w, h, cols };
  }

  function sectionsOf(cards) {
    const out = []; let cur = { heading: null, cards: [] };
    for (const c of cards) { if (c.type === 'heading') { if (cur.heading || cur.cards.length) out.push(cur); cur = { heading: c, cards: [] }; } else cur.cards.push(c); }
    if (cur.heading || cur.cards.length) out.push(cur);
    return out;
  }
  // Places cards in rows of `cols` columns starting at x, y. Returns the y below the last row.
  function flow(cards, x, y, cols, place) {
    let used = 0, rowH = 0;
    for (const c of cards) {
      const d = dims(c), span = Math.min(d.cols, cols);
      if (used + span > cols) { y += rowH + GAP; used = 0; rowH = 0; }
      place(c, x + used * (COL + GAP), y, span * COL + (span - 1) * GAP, d.h);
      used += span; rowH = Math.max(rowH, d.h);
    }
    return cards.length ? y + rowH + GAP : y;
  }

  /* Positions for every card key, plus the header card size. Layouts never overlap cards. */
  function arrange(spec) {
    const pos = new Map(), place = (c, x, y, w, h) => pos.set(c.key, { x, y, w, h }), auto = [];
    const header = { x: X0, y: Y0, w: 2 * COL + GAP, h: estimate(spec.title.length * 1.6 + spec.summary.length, 2) - 20 };
    let y = Y0 + header.h + GAP * 2;
    if (spec.layout === 'profile') {
      const side = spec.cards.filter(c => c.area === 'side' && c.type !== 'heading'), main = spec.cards.filter(c => !side.includes(c));
      header.w = side.length ? 400 + GAP + 3 * COL + 2 * GAP : 4 * COL + 3 * GAP;
      const SIDE = 400; let sy = y; for (const c of side) { const d = dims(c); place(c, X0, sy, SIDE, c.type === 'image' ? 320 : d.h); sy += pos.get(c.key).h + GAP; }
      let my = y; const mx = X0 + (side.length ? SIDE + GAP : 0), mcols = side.length ? 3 : 4;
      for (const s of sectionsOf(main)) { if (s.heading) { place(s.heading, mx, my, mcols * COL + (mcols - 1) * GAP, 64); my += 64 + GAP; } my = flow(s.cards, mx, my, mcols, place) + GAP; }
    } else if (spec.layout === 'list') {
      for (const c of spec.cards) { const d = dims(c), w = 2 * COL + GAP; place(c, X0, y, w, c.type === 'heading' ? 64 : Math.max(150, Math.round(d.h * (d.cols === 1 ? 0.7 : 1)))); y += pos.get(c.key).h + GAP; }
    } else if (spec.layout === 'mindmap') {
      const sections = sectionsOf(spec.cards), n = sections.length, R = 520 + n * 40, cx = X0 + R + COL, cy = Y0 + R + 200;
      header.x = cx - header.w / 2; header.y = cy - header.h / 2;
      sections.forEach((s, i) => {
        const a = -Math.PI / 2 + (2 * Math.PI * i) / n, hx = cx + Math.cos(a) * R - COL / 2, hy = cy + Math.sin(a) * R * 0.8 - 45;
        const head = s.heading || { key: 'auto' + i, type: 'heading', text: 'More', auto: true };
        if (!s.heading) { auto.push(head); }
        place(head, hx, hy, COL, 90);
        let iy = hy + 90 + GAP; const right = Math.cos(a) >= -0.01, ix = hx + (Math.abs(Math.cos(a)) < 0.3 ? 0 : right ? COL / 2 : -COL / 2);
        if (Math.sin(a) < -0.3) { let total = s.cards.reduce((t, c) => t + dims(c).h + GAP, 0); iy = hy - total; }
        for (const c of s.cards) { const d = dims(c); place(c, ix, iy, COL, d.h); iy += d.h + GAP; }
      });
    } else if (spec.layout === 'free') {
      const rows = new Map();
      for (const c of spec.cards) { const r = c.row ?? (rows.size ? Math.max(...rows.keys()) + 1 : 0); if (!rows.has(r)) rows.set(r, []); rows.get(r).push(c); }
      for (const r of [...rows.keys()].sort((a, b) => a - b)) {
        let rowH = 0, nextCol = 0; const taken = new Set();
        for (const c of rows.get(r)) {
          const d = dims(c); let col = c.col ?? nextCol;
          while ([...Array(d.cols).keys()].some(k => taken.has(col + k))) col++;
          for (let k = 0; k < d.cols; k++) taken.add(col + k);
          place(c, X0 + col * (COL + GAP), y, d.w, d.h); nextCol = col + d.cols; rowH = Math.max(rowH, d.h);
        }
        y += rowH + GAP;
      }
    } else {
      for (const s of sectionsOf(spec.cards)) { if (s.heading) { place(s.heading, X0, y, 4 * COL + 3 * GAP, 64); y += 64 + GAP; } y = flow(s.cards, X0, y, 4, place) + GAP; }
    }
    return { pos, header, auto };
  }

  function badge(src) {
    // The source tag on the card names the kind; the body only adds where a web fact came from.
    return src.kind === 'web' && src.url ? '<p><em>Source: <a href="' + esc(src.url) + '">' + esc(new URL(src.url).hostname) + '</a></em></p>' : '';
  }

  /* Turns a normalized spec into boards. keep(key) decides which cards stay (the person's checkboxes).
     Returns {board, boards} where boards lists the main board and any sub-boards, all new. */
  function build(spec, { keep = () => true, uid = () => crypto.randomUUID(), now = Date.now(), headerHtml = '', meta = {} } = {}) {
    const boards = [];
    function make(spec, isSub) {
      const cards0 = spec.cards.filter(c => c.type === 'heading' || isSub || keep(c.key));
      const used = sectionsOf(cards0).filter(s => s.cards.length || !s.heading).flatMap(s => s.heading ? [s.heading, ...s.cards] : s.cards);
      const view = { ...spec, cards: used }, { pos, header, auto } = arrange(view);
      if (!isSub && headerHtml) { const extra = 60; header.h += extra; for (const p of pos.values()) if (spec.layout !== 'mindmap') p.y += extra; }
      const board = { id: uid(), title: spec.title, cards: [], connections: [], unsorted: [], stickyLayoutVersion: 1, assistantBoard: { version: 1, layout: spec.layout, ...(isSub ? {} : meta), created: now }, updated: now, created: now };
      boards.push(board);
      const ids = new Map(), text = (c, body, bg, extra = {}) => ({ id: uid(), kind: 'text', title: '', hideTitle: true, stickyLayoutVersion: 1, body: PREFIX + body, color: bg, ...extra });
      board.cards.push({ ...text(null, '<h2>' + esc(spec.title) + '</h2>' + (spec.summary ? richText(spec.summary) : '') + (isSub ? '' : headerHtml), '#d8e7ff'), x: header.x, y: header.y, width: header.w, height: header.h });
      const headerId = board.cards[0].id;
      for (const c of [...auto, ...used]) {
        const p = pos.get(c.key); if (!p) continue;
        const tags = c.source ? '#' + SOURCES[c.source.kind].tag : '';
        let card;
        if (c.type === 'heading') card = text(c, '<h3>' + esc(c.text) + '</h3>', c.color || '#d8e7ff');
        else if (c.type === 'note') card = text(c, (c.title ? '<h3>' + esc(c.title) + '</h3>' : '') + richText(c.text) + badge(c.source), c.color || '#fff3bf');
        else if (c.type === 'quote') {
          const it = c.item, P = F(), body = (c.note ? '<p><strong>' + esc(c.note) + '</strong></p>' : '') + '<p><strong>' + esc(it.label) + ' · ¶' + it.paragraph + '</strong></p><p>' + P.highlighted(String(it.text), { ...it.passage, matches: it.matches || [] }) + '</p><p><em>' + esc(it.cite) + '</em></p>' + badge(c.source);
          card = text(c, body, c.color || '#fff3bf', it.citation ? { citation: it.citation } : {});
        } else if (c.type === 'link') card = { id: uid(), kind: 'link', title: c.title || new URL(c.url).hostname, url: c.url, body: [c.text, c.source.url && c.source.url !== c.url ? 'Source: ' + c.source.url : ''].filter(Boolean).join('\n\n'), color: c.color || '#ffffff', sizeMode: 'auto' };
        else if (c.type === 'image') card = { id: uid(), kind: 'link', title: c.title || 'Image', url: c.url, body: c.source.url && c.source.url !== c.url ? 'Source: ' + c.source.url : '', color: c.color || '#ffffff', sizeMode: 'auto', pendingImage: { url: c.url } };
        else if (c.type === 'tasks') { const items = c.items.map(t => ({ id: uid(), text: t.text, checked: t.done })); card = { id: uid(), kind: 'task', title: c.title, hideTitle: false, sizeMode: 'auto', checklist: { version: 1, items }, body: items.map(i => (i.checked ? '☑ ' : '☐ ') + i.text).join('\n'), color: c.color || '#cce5d0' }; }
        else if (c.type === 'table') {
          const cols = Math.max(...c.rows.map(r => r.length)), cells = {};
          c.rows.forEach((r, y) => r.forEach((v, x) => { if (v !== '') { let n = x + 1, col = ''; while (n) { n--; col = String.fromCharCode(65 + n % 26) + col; n = Math.floor(n / 26); } cells[col + (y + 1)] = { value: v }; } }));
          card = { id: uid(), kind: 'spreadsheet', title: c.title, body: '', color: c.color || '#ffffff', sizeMode: 'auto', sheet: { version: 1, rows: c.rows.length, cols: Math.max(cols, 1), cells, widths: {}, heights: {} } };
        } else if (c.type === 'family_tree') card = { id: uid(), kind: 'familyTree', title: c.title || 'Family tree', body: 'Family tree · ' + c.tree.people.length + ' ' + (c.tree.people.length === 1 ? 'person' : 'people'), color: c.color || '#ffffff', sizeMode: 'auto', familyTree: JSON.parse(JSON.stringify(c.tree)) };
        else if (c.type === 'board') { const sub = make({ ...c.board, title: c.title }, true); card = { id: uid(), kind: 'nested', title: c.title, body: c.summary || '', boardId: sub.id, color: c.color || '#e2d5ee', sizeMode: 'auto' }; }
        if (!card) continue;
        if (tags) card.tags = tags;
        Object.assign(card, { x: Math.round(p.x), y: Math.round(p.y), width: Math.round(p.w), height: Math.round(p.h) });
        board.cards.push(card); ids.set(c.key, card.id);
      }
      for (const l of spec.lines || []) { const from = ids.get(l.from), to = ids.get(l.to); if (from && to) board.connections.push({ id: uid(), from, to, ...(l.label ? { label: l.label } : {}) }); }
      if (spec.layout === 'mindmap') for (const s of sectionsOf(used).map((s, i) => s.heading || auto.find(a => a.key === 'auto' + i)).filter(Boolean)) { const to = ids.get(s.key); if (to && !board.connections.some(e => e.to === to)) board.connections.push({ id: uid(), from: headerId, to }); }
      return board;
    }
    const board = make(spec, false);
    return { board, boards };
  }

  // Every card the person can keep or leave out, in order, for the review list. Sub-board cards are listed under their board.
  function review(spec) {
    const label = c => c.type === 'quote' ? (c.note || c.item.text.slice(c.item.passage.start, c.item.passage.start + 140)) : c.title || c.text?.slice(0, 140) || c.type;
    return spec.cards.filter(c => c.type !== 'heading').map(c => ({ key: c.key, type: c.type, label: label(c), source: c.source.kind, sub: c.type === 'board' ? c.board.cards.filter(x => x.type !== 'heading').length : 0 }));
  }
  const count = spec => spec.cards.filter(c => c.type !== 'heading').length;

  const api = { GUIDE, EXAMPLE, LAYOUTS, TYPES, SOURCES, COLORS, normalize, build, arrange, review, count, richText };
  if (typeof module !== 'undefined') module.exports = api; else root.ArcanumBoardSpec = api;
})(globalThis);
