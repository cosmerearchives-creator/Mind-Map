/* Conflict review: one Board at a time, newest version first, with matching previews
   that mark what differs. It only displays versions; auto-sync.js applies the choice. */
window.SilverlightConflictReview = (() => {
  'use strict';
  const PREFIX = 'silverlight-rich-v1:', MAX_RICH = 400, MAX_WORDS = 500, SVG = 'http://www.w3.org/2000/svg';
  const KINDS = {
    changed: { mark: '✎', one: 'edited differently', many: 'edited differently' },
    only: { mark: '+', one: 'only here', many: 'only here' },
    missing: { mark: '−', one: 'missing here', many: 'missing here' },
    moved: { mark: '↔', one: 'moved', many: 'moved' }
  };
  const FIELDS = [
    ['Text', ['title', 'body']],
    ['Checklist', ['checklist']],
    ['Color', ['color', 'textColor', 'transparent', 'alpha']],
    ['Size', ['width', 'height', 'sizeMode', 'imageWidth', 'imageHeight', 'imageOffsetX', 'imageOffsetY']],
    ['Picture', ['imageData', 'backgroundImageData', 'boardIconData', 'imageMode', 'imagePlaceholder', 'imageRegion']],
    ['Tags', ['tags']],
    ['Link', ['url', 'boardId', 'pinId']],
    ['Collection', ['collectionId', 'collapsed']],
    ['Layer order', ['layer']],
    ['Files', ['attachments']],
    ['Family Tree', ['familyTree', 'familyTreeDisplay']],
    ['Timeline', ['timeline', 'timelineLink']],
    ['Spreadsheet', ['sheet']]
  ];
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n };
  const button = (cls, text, onclick) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = onclick; return b };
  const same = (a, b) => SilverlightSync.canonical(a ?? null) === SilverlightSync.canonical(b ?? null);
  const number = (v, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;

  function plain(body) {
    body = String(body || '');
    const rich = body.startsWith(PREFIX);
    if (rich) body = body.slice(PREFIX.length);
    if (!rich && !/<\/?[a-z][^>]*>/i.test(body)) return body.trim();
    const doc = new DOMParser().parseFromString(body, 'text/html');
    doc.querySelectorAll('script,style').forEach(n => n.remove());
    doc.querySelectorAll('br').forEach(n => n.replaceWith('\n'));
    doc.querySelectorAll('p,div,li,tr,h1,h2,h3,h4,h5,h6').forEach(n => n.append('\n'));
    return (doc.body.textContent || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/ ?\n\s*/g, '\n').trim();
  }
  const cardText = c => [plain(c.title), plain(c.body), ...(c.checklist?.items || []).map(i => (i.checked ? '☑ ' : '☐ ') + i.text)].filter(Boolean).join('\n');
  const KIND_NAMES = { image: 'Picture', nested: 'Board', collection: 'Collection', link: 'Link', task: 'Checklist', familyTree: 'Family Tree', timeline: 'Timeline', spreadsheet: 'Spreadsheet' };
  function name(c) {
    const text = cardText(c).split('\n')[0];
    return text ? (text.length > 70 ? text.slice(0, 70) + '…' : text) : (KIND_NAMES[c.kind] || 'Sticky') + ' without text';
  }

  function ago(ms) {
    const units = [['day', 86400000], ['hour', 3600000], ['minute', 60000]];
    for (const [unit, size] of units) if (ms >= size) { const n = Math.floor(ms / size); return n + ' ' + unit + (n === 1 ? '' : 's') }
    return 'less than a minute';
  }
  function when(at) {
    const date = new Date(at), today = new Date(), yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (date.toDateString() === today.toDateString()) return 'today at ' + time;
    if (date.toDateString() === yesterday.toDateString()) return 'yesterday at ' + time;
    return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) }) + ' at ' + time;
  }

  // The device whose own counter is highest in this version, compared with the others, made its last edit.
  function author(versions, version) {
    const others = versions.filter(v => v !== version).map(v => new Map(v.clock));
    const ahead = version.clock.filter(([id, n]) => others.every(o => (o.get(id) || 0) < n)).map(([id]) => id);
    return ahead.length === 1 ? ahead[0] : null;
  }
  function describeVersions(record, options) {
    const seen = options.seen?.find(s => s.id === record.id)?.clock, current = options.boards.find(b => b.id === record.id) || null, C = SilverlightAuto;
    const list = record.versions.map((version, index) => {
      const at = Number.isFinite(version.edited?.at) && version.edited.at > 0 ? version.edited.at : null, id = version.edited?.device || author(record.versions, version);
      const platform = version.edited?.on || options.platforms?.get(id) || '', mine = !!id && id === options.device;
      return { version, index, at, mine, device: mine ? 'This device' + (platform ? ' (' + platform + ')' : '') : platform || 'Another device',
        shown: C.same(version.board, current) || !!seen && C.dominates(seen, version.clock) && C.dominates(version.clock, seen) };
    });
    const known = list.every(v => v.at !== null), times = new Set(list.map(v => v.at));
    list.sort((a, b) => known ? b.at - a.at : Number(b.shown) - Number(a.shown) || a.index - b.index);
    const ranked = known && times.size === list.length;
    list.forEach((v, i) => {
      v.newest = ranked && i === 0;
      v.label = ranked ? (i === 0 ? 'Newest' : list.length === 2 ? 'Older' : i === list.length - 1 ? 'Oldest' : ['2nd', '3rd'][i - 1] ? ['2nd', '3rd'][i - 1] + ' newest' : (i + 1) + 'th newest') : 'Version ' + String.fromCharCode(65 + i);
    });
    return { list, ranked };
  }

  // Each differing Sticky once, with the copy each version holds (or none).
  function compare(versions) {
    const boards = versions.map(v => v.version.board), maps = boards.map(b => new Map([...(b?.cards || []), ...(b?.unsorted || [])].map(c => [c.id, c])));
    const live = maps.filter((m, i) => boards[i]), rows = [], kinds = versions.map(() => new Map());
    const content = c => { const { x, y, collectionHidden, ...rest } = c; return rest };
    for (const id of new Set(live.flatMap(m => [...m.keys()]))) {
      const copies = live.map(m => m.get(id)).filter(Boolean), first = copies[0], absent = copies.length < live.length;
      const edited = copies.some(c => !same(content(c), content(first))), moved = copies.some(c => c.x !== first.x || c.y !== first.y);
      if (!absent && !edited && !moved) continue;
      maps.forEach((m, i) => { if (boards[i]) kinds[i].set(id, !m.has(id) ? 'missing' : edited ? 'changed' : absent ? 'only' : 'moved') });
      const fields = edited ? FIELDS.filter(([, keys]) => copies.some(c => keys.some(k => !same(c[k], first[k])))).map(([label]) => label) : [];
      if (edited && !fields.length) fields.push('Display settings');
      if (moved) fields.push('Position');
      rows.push({ id, kind: edited ? 'changed' : absent ? 'only' : 'moved', name: name(first), fields, copies: maps.map(m => m.get(id) || null) });
    }
    const order = { changed: 0, only: 1, moved: 2 };
    rows.sort((a, b) => order[a.kind] - order[b.kind]);
    const present = boards.filter(Boolean), extra = [];
    if (present.length > 1) {
      const differs = pick => present.some(b => !same(pick(b), pick(present[0])));
      const byId = list => [...(list || [])].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      if (differs(b => b.title)) extra.push('Board title');
      if (differs(b => [byId(b.connections), b.junctions || {}])) extra.push('connection lines');
      const rest = b => { const { title, cards, unsorted, connections, junctions, updated, ...other } = b; return other };
      if (differs(rest)) extra.push('Board settings');
    }
    return { rows, kinds, extra };
  }

  const words = text => text.match(/\s+|[^\s]+/g) || [];
  // Words of a that b does not have in the same order.
  function marked(a, b) {
    const A = words(a), B = words(b);
    if (A.length > MAX_WORDS || B.length > MAX_WORDS) return [{ text: a, changed: false }];
    const w = B.length + 1, table = new Uint16Array((A.length + 1) * w);
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--)
      table[i * w + j] = A[i] === B[j] ? table[(i + 1) * w + j + 1] + 1 : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
    const out = [], add = (text, changed) => { const last = out.at(-1); if (last && (last.changed === changed || !text.trim())) last.text += text; else out.push({ text, changed }) };
    for (let i = 0, j = 0; i < A.length;) {
      if (j < B.length && A[i] === B[j]) { add(A[i], false); i++; j++ }
      else if (j < B.length && table[i * w + j + 1] >= table[(i + 1) * w + j]) j++;
      else add(A[i++], true);
    }
    return out;
  }
  function textDiff(card, other) {
    const box = el('div', 'crText'), text = cardText(card);
    if (!text) { box.append(el('em', '', 'No text')); return box }
    if (!other || cardText(other) === text) { box.textContent = text.length > 280 ? text.slice(0, 280) + '…' : text; return box }
    const parts = marked(text, cardText(other));
    parts.forEach((p, i) => {
      if (p.changed) { box.append(el('mark', '', p.text)); return }
      const t = p.text, keep = 60;
      // Unchanged stretches are shortened so the changed words stay in view.
      box.append(t.length <= keep * 2 + 20 ? t : i === 0 && parts.length > 1 ? '…' + t.slice(-keep) : i === parts.length - 1 ? t.slice(0, keep * 2) + '…' : t.slice(0, keep) + ' … ' + t.slice(-keep));
    });
    return box;
  }

  function show(options) {
    options.modal('Choose which version to keep',
      '<p id="autoResolutionStatus" role="status" aria-live="polite"></p><div id="autoConflicts"></div>',
      '<button id="autoConflictClose" class="outline">Back</button>');
    const dialog = document.querySelector('#modalRoot .modal'), root = document.querySelector('#autoConflicts'), feedback = document.querySelector('#autoResolutionStatus');
    dialog.classList.add('conflictReview');
    feedback.textContent = options.notice || '';
    document.querySelector('#autoConflictClose').onclick = options.back;
    const records = options.records;
    let page = 0;

    function sizeOf(card, board) {
      if (card.kind === 'collection' && (card.sizeMode === 'auto' || !Number(card.height))) {
        const inside = board.cards.filter(c => c.collectionId === card.id);
        return { width: Math.max(320, ...inside.map(c => number(c.x) - number(card.x) + number(c.width, 220) + 18)), height: Math.max(150, ...inside.map(c => number(c.y) - number(card.y) + number(c.height, 140) + 18)) };
      }
      let s = null;
      try { s = options.cardSize?.(card) } catch {}
      return { width: Math.max(20, number(s?.width || card.width, 220)), height: Math.max(20, number(s?.height || card.height, 140)) };
    }
    const boxOf = (card, board) => ({ x: number(card.x), y: number(card.y), ...sizeOf(card, board) });

    function stickyNode(card, box, kind, rich) {
      const node = el('div', 'crCard' + (kind ? ' is-' + kind : ''));
      node.dataset.crCard = card.id;
      Object.assign(node.style, { left: box.x + 'px', top: box.y + 'px', width: box.width + 'px', height: box.height + 'px' });
      if (kind !== 'missing') {
        if (/^#[\da-f]{3,8}$/i.test(card.color || '')) node.style.backgroundColor = card.color;
        if (/^#[\da-f]{3,8}$/i.test(card.textColor || '')) node.style.color = card.textColor;
        if (card.kind === 'collection') node.classList.add('crCollection');
        if (card.kind === 'image' && card.imageData) {
          node.classList.add('crImage');
          const img = el('img');
          img.alt = card.title || 'Picture';
          img.dataset.displayImage = SilverlightImages.key(card.imageData);
          img.src = SilverlightImages.url(card.imageData, Math.min(512, Math.max(box.width, box.height)));
          node.append(img);
        } else if (rich || kind) {
          const title = plain(card.title);
          if (title) node.append(el('div', 'crCardTitle', title));
          if (card.checklist?.items) for (const i of card.checklist.items.slice(0, 30)) node.append(el('div', '', (i.checked ? '☑ ' : '☐ ') + i.text));
          else if (card.body) {
            const body = el('div', 'crCardBody');
            if (options.cardHTML && String(card.body).startsWith(PREFIX)) { body.innerHTML = options.cardHTML(card); body.querySelectorAll('a,button,input').forEach(n => { n.removeAttribute('href'); n.tabIndex = -1 }) }
            else body.textContent = plain(card.body);
            node.append(body);
          }
        }
      } else node.append(el('div', 'crCardTitle', name(card)));
      if (kind) node.append(el('span', 'crMark', KINDS[kind].mark));
      return node;
    }

    // One preview per version. They share a single view, so the same place on the Board lines up in each.
    function previews(versions, diff, choose) {
      const view = { x: 0, y: 0, scale: 1 }, panes = [], boxes = new Map();
      let whole = null, focus = null, fitted = '';
      const union = (a, b) => !a ? { ...b } : { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.max(a.x + a.width, b.x + b.width) - Math.min(a.x, b.x), height: Math.max(a.y + a.height, b.y + b.height) - Math.min(a.y, b.y) };
      versions.forEach((v, i) => {
        const board = v.version.board, pane = el('div', 'crPreview'), world = el('div', 'crWorld');
        pane.setAttribute('aria-label', 'Preview of the ' + v.label.toLowerCase() + ' version');
        panes.push({ pane, world });
        if (!board) { pane.classList.add('crDeleted'); pane.append(el('p', '', 'This Board was deleted in this version.')); return }
        pane.append(world);
        const collapsed = new Set(board.cards.filter(c => c.kind === 'collection' && c.collapsed).map(c => c.id)), placed = new Map(), nodes = document.createDocumentFragment();
        const place = (card, owner, kind) => {
          if (card.imageRegion) return;
          const box = boxOf(card, owner);
          whole = union(whole, box);
          if (kind) { focus = union(focus, box); boxes.set(card.id, union(boxes.get(card.id), box)) }
          else if (collapsed.has(card.collectionId)) return;
          if (kind !== 'missing') placed.set(card.id, box);
          nodes.append(stickyNode(card, box, kind, board.cards.length <= MAX_RICH));
        };
        for (const card of [...board.cards].sort((a, b) => (b.kind === 'collection') - (a.kind === 'collection') || (a.layer || 0) - (b.layer || 0))) place(card, board, diff.kinds[i].get(card.id));
        for (const row of diff.rows) if (!row.copies[i]) {
          const from = row.copies.findIndex((c, n) => c && versions[n].version.board.cards.includes(c));
          if (from >= 0) place(row.copies[from], versions[from].version.board, 'missing');
        }
        const wires = document.createElementNS(SVG, 'svg');
        wires.classList.add('crWires');
        for (const e of board.connections || []) {
          const a = placed.get(e.from), b = placed.get(e.to);
          if (!a || !b) continue;
          const line = document.createElementNS(SVG, 'line');
          for (const [k, n] of Object.entries({ x1: a.x + a.width / 2, y1: a.y + a.height / 2, x2: b.x + b.width / 2, y2: b.y + b.height / 2 })) line.setAttribute(k, n);
          wires.append(line);
        }
        world.append(wires, nodes);
        if (!board.cards.length) pane.append(el('p', 'crEmpty', 'This Board is empty in this version.'));
        let drag = null;
        pane.onpointerdown = e => { if (e.button) return; drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false, card: e.target.closest('[data-cr-card]')?.dataset.crCard }; pane.setPointerCapture(e.pointerId) };
        pane.onpointermove = e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 5) drag.moved = true; if (drag.moved) { fitted = ''; view.x = drag.vx + dx; view.y = drag.vy + dy; paint() } };
        pane.onpointerup = () => { if (drag && !drag.moved && drag.card && boxes.has(drag.card)) choose(drag.card, true); drag = null };
        pane.onpointercancel = () => { drag = null };
        pane.addEventListener('wheel', e => { e.preventDefault(); const r = pane.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * .0015), e.clientX - r.left, e.clientY - r.top) }, { passive: false });
      });
      const live = panes.find(p => p.world.isConnected || p.world.parentNode) || panes[0];
      function paint() { for (const p of panes) { p.world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.scale})`; p.world.style.setProperty('--cr-line', Math.max(2, 2.5 / view.scale) + 'px'); p.world.style.setProperty('--cr-mark', Math.max(16, 17 / view.scale) + 'px') } }
      function zoom(factor, x = live.pane.clientWidth / 2, y = live.pane.clientHeight / 2) {
        fitted = '';
        const scale = Math.max(.02, Math.min(2, view.scale * factor)), k = scale / view.scale;
        view.x = x - (x - view.x) * k; view.y = y - (y - view.y) * k; view.scale = scale; paint();
      }
      function fit(area, mode, limit = 1) {
        fitted = mode;
        if (!area || !live.pane.clientWidth) return;
        const pad = 26, w = live.pane.clientWidth, h = live.pane.clientHeight;
        view.scale = Math.max(.02, Math.min(limit, (w - pad * 2) / Math.max(1, area.width), (h - pad * 2) / Math.max(1, area.height)));
        view.x = (w - area.width * view.scale) / 2 - area.x * view.scale; view.y = (h - area.height * view.scale) / 2 - area.y * view.scale; paint();
      }
      const refit = () => { if (fitted === 'whole') fit(whole, 'whole'); else if (fitted === 'focus') fit(focus || whole, 'focus') };
      if (window.ResizeObserver) { const watch = new ResizeObserver(() => live.pane.isConnected ? refit() : watch.disconnect()); watch.observe(live.pane) }
      return { panes, zoom, whole: () => fit(whole, 'whole'), differences: () => fit(focus || whole, 'focus'), has: id => boxes.has(id),
        select(id) {
          for (const p of panes) for (const n of p.world.querySelectorAll('.crCard')) n.classList.toggle('crChosen', n.dataset.crCard === id);
          if (boxes.has(id)) { const b = boxes.get(id), m = 120; fit({ x: b.x - m, y: b.y - m, width: b.width + m * 2, height: b.height + m * 2 }, '', .9) }
        } };
    }

    function rowNode(row, versions, choose) {
      const item = el('div', 'crRow'), head = button('crRowHead', undefined, () => choose(row.id, false));
      item.dataset.crRow = row.id;
      const holders = versions.filter((v, i) => row.copies[i]), boards = versions.filter(v => v.version.board);
      const missingFrom = holders.length < boards.length;
      const say = row.kind === 'only' || missingFrom ? 'Only in ' + holders.map(v => /^Version/.test(v.label) ? v.label.toLowerCase().replace(/[a-z]$/, x => x.toUpperCase()) : 'the ' + v.label.toLowerCase() + ' version').join(' and ') + (row.kind === 'changed' ? ', and edited' : '') : row.kind === 'moved' ? 'Same content, different place' : 'Changed: ' + row.fields.join(', ').toLowerCase();
      head.append(el('span', 'crBadge is-' + row.kind, KINDS[row.kind].mark), el('strong', '', row.name), el('span', 'crSay', say));
      item.append(head);
      if (row.kind === 'changed' && holders.length > 1 && row.fields.some(f => f === 'Text' || f === 'Checklist')) {
        const grid = el('div', 'crTexts');
        const first = row.copies.find(Boolean);
        versions.forEach((v, i) => {
          if (!row.copies[i]) return;
          const col = el('div');
          const other = row.copies[i] === first ? row.copies.find(c => c && c !== first && cardText(c) !== cardText(first)) : first;
          col.append(el('small', '', v.label), textDiff(row.copies[i], other));
          grid.append(col);
        });
        item.append(grid);
      }
      return item;
    }

    function draw() {
      root.replaceChildren();
      const record = records[page];
      if (record) {
        const { list: versions, ranked } = describeVersions(record, options), diff = compare(versions);
        const parent = options.boards.find(b => b.id !== record.id && b.cards.some(c => c.kind === 'nested' && c.boardId === record.id)), title = versions.find(v => v.version.board)?.version.board.title || 'Deleted Board';
        const head = el('div', 'crHead');
        head.append(el('h3', '', parent ? parent.title + ' › ' + title : title));
        if (records.length > 1) {
          const pager = el('div', 'crPager'), go = n => { page = n; feedback.textContent = ''; draw(); root.scrollTop = 0 };
          const back = button('outline', '‹', () => go(page - 1)), next = button('outline', '›', () => go(page + 1));
          back.setAttribute('aria-label', 'Previous Board'); next.setAttribute('aria-label', 'Next Board');
          back.disabled = page === 0; next.disabled = page === records.length - 1;
          pager.append(back, el('span', '', 'Board ' + (page + 1) + ' of ' + records.length), next);
          head.append(pager);
        }
        const unknown = versions.filter(v => v.at === null).length;
        const start = 'This Board was edited in ' + versions.length + ' places before they could sync. ';
        const intro = el('p', 'crIntro', ranked
          ? start + 'The newest version is from ' + versions[0].device.replace(/^This/, 'this').replace(/^Another/, 'another') + (versions[0].version.board ? ', edited ' : ', which deleted the Board ') + ago(versions[0].at - versions[1].at) + ' after the ' + (versions.length === 2 ? 'other one.' : 'next one.')
          : unknown ? start + (unknown === versions.length ? 'These versions were' : unknown === 1 ? 'One version was' : unknown + ' versions were') + ' saved before the app kept edit times, so it can’t say which is newest. Use the previews to compare.'
          : 'These versions were edited at the same time.');
        const byRow = new Map();
        function choose(id, scroll) {
          view.select(id);
          for (const [key, node] of byRow) node.classList.toggle('crChosen', key === id);
          if (scroll) byRow.get(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          else if (view.has(id)) grid.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
        const view = previews(versions, diff, choose), grid = el('div', 'crVersions');
        grid.style.setProperty('--cr-columns', Math.min(3, versions.length));
        versions.forEach((v, i) => {
          const card = el('section', 'crVersion' + (v.newest ? ' crNewest' : '')), top = el('div', 'crTop'), board = v.version.board;
          top.append(el('span', 'crLabel', v.label));
          if (v.shown) top.append(el('span', 'crShown', 'On your screen now'));
          card.append(top, el('strong', 'crDevice', v.device), el('div', 'crWhen', v.at !== null ? (board ? 'Edited ' : 'Deleted ') + when(v.at) : 'Edit time not recorded'), view.panes[i].pane);
          const counts = el('div', 'crCounts');
          if (board) {
            counts.append(el('span', 'crTotal', board.cards.length + (board.cards.length === 1 ? ' Sticky' : ' Stickies')));
            for (const kind of ['changed', 'only', 'missing', 'moved']) {
              const n = [...diff.kinds[i].values()].filter(k => k === kind).length;
              if (n) counts.append(el('span', 'crCount is-' + kind, KINDS[kind].mark + ' ' + n + ' ' + (n === 1 ? KINDS[kind].one : KINDS[kind].many)));
            }
          }
          const keep = button(v.newest ? 'primary' : 'outline', board ? 'Keep ' + (ranked ? v.label.toLowerCase() + ' version' : v.label.toLowerCase().replace(/[a-z]$/, x => x.toUpperCase())) : 'Keep it deleted', () => options.keep(record, v.index));
          keep.classList.add('crKeep');
          card.append(counts, keep);
          grid.append(card);
        });
        const tools = el('div', 'crTools');
        const out = button('outline', '−', () => view.zoom(.75)), into = button('outline', '+', () => view.zoom(1.33));
        out.setAttribute('aria-label', 'Zoom out'); into.setAttribute('aria-label', 'Zoom in');
        tools.append(el('span', '', 'Both previews move together:'), button('outline', 'Show differences', view.differences), button('outline', 'Whole Board', view.whole), out, into);
        if (versions.length > 2) tools.firstChild.textContent = 'The previews move together:';
        root.append(head, intro, grid, tools);
        const details = el('div', 'crRows');
        details.append(el('h4', '', diff.rows.length ? diff.rows.length + (diff.rows.length === 1 ? ' Sticky is different' : ' Stickies are different') : 'The Stickies are the same'));
        for (const row of diff.rows.slice(0, 200)) { const node = rowNode(row, versions, choose); byRow.set(row.id, node); details.append(node) }
        if (diff.rows.length > 200) details.append(el('p', '', 'And ' + (diff.rows.length - 200) + ' more, marked in the previews.'));
        if (diff.extra.length) details.append(el('p', 'crExtra', 'Also different: ' + diff.extra.join(', ').replace(/^./, x => x.toUpperCase()) + '.'));
        root.append(details);
        const end = el('div', 'crEnd');
        end.append(el('p', '', 'The version you don’t keep is saved in Local recovery. If you want both, each can become its own Board.'), button('outline', 'Keep all as separate Boards', () => options.keepAll(record)));
        if (versions.length > 2) end.firstChild.textContent = 'The versions you don’t keep are saved in Local recovery. If you want them all, each can become its own Board.';
        root.append(end);
        view.differences();
      } else if (!options.missing.length) root.append(el('p', '', 'There are no conflicts left to review.'));
      if (page === 0) for (const m of options.missing) root.append(button('outline', 'Keep linked Board: ' + m.title, () => options.keepMissing(m.id)));
    }
    draw();
  }
  return { show, compare, describeVersions, plain, marked, when };
})();
