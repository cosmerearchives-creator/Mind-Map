/* Chapter and episode lists for timelines. A list is an ordered array of {label, title, group}; an event stores the label. */
(function (root) {
  'use strict';
  const MAX_PARTS = 5000, TIMEOUT = 15000;
  const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const clean = v => String(v ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  const bare = v => clean(v).replace(/^["“](.*)["”]$/, '$1');

  function number(word) {
    word = String(word || '').toLowerCase();
    if (/^\d+(\.\d+)?$/.test(word)) return Number(word);
    if (UNITS.includes(word)) return UNITS.indexOf(word);
    const [ten, one] = word.split(/[\s-]/), t = TENS.indexOf(ten);
    if (t > 1 && (!one || UNITS.indexOf(one) > 0)) return t * 10 + (one ? UNITS.indexOf(one) : 0);
    if (/^(?=[ivxlc])c{0,3}(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/.test(word)) {
      const v = { i: 1, v: 5, x: 10, l: 50, c: 100 };
      return [...word].reduce((n, c, i) => n + (v[c] < (v[word[i + 1]] || 0) ? -v[c] : v[c]), 0);
    }
    return null;
  }
  const NUM = '(\\d+(?:\\.\\d+)?|[a-z]+(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?)';
  const NUMBERED = new RegExp('^(chapter|chap\\.?|ch\\.?|episode|ep\\.?|interlude)\\s+(?:i-)?' + NUM + '(?![a-z])\\s*[:.–—-]*\\s*(.*)$', 'i');

  /* Reads one line of a contents page. known is false for anything that isn't recognisably part of a story. */
  function read(text) {
    text = clean(text);
    if (!text) return null;
    if (/^#/.test(text)) return { heading: clean(text.replace(/^#+/, '')) };
    let m = /^(?:season\s*|s)(\d+)[\s,:-]*(?:episode\s*|ep?\.?\s*)(\d+)\s*[:.–—-]*\s*(.*)$/i.exec(text) || /^(\d+)x(\d+)\s*[:.–—-]*\s*(.*)$/i.exec(text);
    if (m) return { label: 'S' + Number(m[1]) + ' E' + Number(m[2]), title: bare(m[3]), group: 'Season ' + Number(m[1]), known: true };
    m = NUMBERED.exec(text);
    const n = m && number(m[2]);
    if (m && n !== null) return { label: (/^i/i.test(m[1]) ? 'Interlude ' : /^e/i.test(m[1]) ? 'Episode ' : 'Chapter ') + n, title: bare(m[3]), known: true };
    m = /^I-(\d+)\s*[:.–—-]*\s*(.*)$/.exec(text);
    if (m) return { label: 'Interlude ' + m[1], title: bare(m[2]), known: true };
    m = /^(\d+(?:\.\d+)?)(?:\s*[:.)–—-]+\s*(.*)|\s+(.+))?$/.exec(text);
    if (m) return { label: 'Chapter ' + Number(m[1]), title: bare(m[2] || m[3]), known: true };
    m = /^(?:part|book|section)\s+([a-z]+(?:-[a-z]+)?|\d+)(?![a-z])/i.exec(text);
    if (m && number(m[1]) !== null || /^interludes$/i.test(text)) return { heading: text };
    m = /^(prelude|prologue|epilogue|interlude|foreword|preface|introduction|afterword|postlude|postscript|coda|ars arcanum)\b\s*(?:[:–—-]\s*(.*))?$/i.exec(text);
    if (m) return { label: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase(), title: bare(m[2]), known: true };
    if (/^(prelude|epilogue|prologue) to\b/i.test(text)) return { label: text.split(' ')[0], title: text, known: true };
    const known = /^(prelude|prologue|epilogue|interlude)\b/i.test(text), split = /^([^:]{1,60}):\s+(.+)$/.exec(text);
    return split && !known ? { label: split[1], title: bare(split[2]), known } : { label: text, title: '', known };
  }
  const key = label => clean(label).toLowerCase();
  /* Labels identify a chapter, so a repeated one is numbered. */
  function tidy(items) {
    const used = new Set(), out = [];
    for (const x of items) {
      const base = clean(x.label).slice(0, 180);
      if (!base) continue;
      if (out.length >= MAX_PARTS) throw Error('A list can hold up to ' + MAX_PARTS.toLocaleString() + ' chapters or episodes.');
      let label = base;
      for (let n = 2; used.has(key(label)); n++) label = base + ' (' + n + ')';
      used.add(key(label));
      out.push({ label, title: clean(x.title).slice(0, 500), group: clean(x.group).slice(0, 200) });
    }
    return out;
  }
  function parse(lines, { only = false } = {}) {
    const items = [], headings = [];
    let group = '';
    for (const line of Array.isArray(lines) ? lines : String(lines || '').split(/\r?\n/)) {
      const x = read(String(line).replace(/^\s*[-*•]\s+/, ''));
      if (!x) continue;
      if (x.heading !== undefined) { group = x.heading; if (group) headings.push({ label: group, title: '' }); continue; }
      if (only && !x.known) continue;
      if (/^(prologue|epilogue|prelude)/i.test(x.label)) group = '';
      items.push({ ...x, group: x.group || group });
    }
    return tidy(items.length ? items : headings);
  }
  function text(parts) {
    const out = [];
    let group = '';
    for (const p of parts || []) {
      if ((p.group || '') !== group) { group = p.group || ''; if (!/^S\d+ E\d+$/.test(p.label) && (group || !/^(prologue|epilogue|prelude)/i.test(p.label))) out.push(group ? '# ' + group : '#'); }
      out.push(p.label + (p.title ? ': ' + p.title : ''));
    }
    return out.join('\n');
  }

  /* A list described by hand: how many chapters, and where the interludes fall. */
  function outline({ noun = 'Chapter', chapters = 0, prologue = false, epilogue = false, interludes = [] }) {
    chapters = Math.floor(Number(chapters) || 0);
    if (chapters < 0 || chapters > MAX_PARTS) throw Error('Enter how many there are, up to ' + MAX_PARTS.toLocaleString() + '.');
    const after = new Map();
    for (const x of interludes) {
      const count = Math.floor(Number(x.count) || 0), at = Math.floor(Number(x.after) || 0);
      if (!count) continue;
      if (count < 0 || count > 500) throw Error('Enter up to 500 interludes at a time.');
      if (at < 0 || at > chapters) throw Error('Interludes can come after chapter 0 to ' + chapters + '.');
      after.set(at, (after.get(at) || 0) + count);
    }
    const out = [];
    let n = 0;
    const between = at => { for (let i = 0; i < (after.get(at) || 0); i++) out.push({ label: 'Interlude ' + ++n }); };
    if (prologue) out.push({ label: 'Prologue' });
    between(0);
    for (let i = 1; i <= chapters; i++) { out.push({ label: (clean(noun) || 'Chapter') + ' ' + i }); between(i); }
    if (epilogue) out.push({ label: 'Epilogue' });
    return tidy(out);
  }
  function seasons(counts) {
    return tidy(counts.flatMap((count, s) => {
      count = Math.floor(Number(count) || 0);
      if (count < 0 || count > MAX_PARTS) throw Error('Check the number of episodes in season ' + (s + 1) + '.');
      return Array.from({ length: count }, (_, i) => ({ label: 'S' + (s + 1) + ' E' + (i + 1), group: 'Season ' + (s + 1) }));
    }));
  }

  /* Finding an event's place in a list. Someone may type "3" where the list says "Chapter 3". */
  const indexes = new WeakMap();
  function index(parts, label) {
    if (!Array.isArray(parts) || !parts.length || !clean(label)) return -1;
    let map = indexes.get(parts);
    if (!map) { map = new Map(parts.map((p, i) => [key(p.label), i])); indexes.set(parts, map); }
    return map.get(key(label)) ?? map.get(key(read(label)?.label)) ?? -1;
  }
  /* Keeps events on their chapter when a list is replaced and its labels change. */
  function relabel(before, after, label) {
    const at = index(before, label);
    if (at < 0) { const now = index(after, label); return now < 0 ? label : after[now].label; }
    const old = before[at], same = index(after, old.label);
    if (old.title && after[same]?.title !== old.title) { const moved = after.filter(p => p.title === old.title); if (moved.length === 1) return moved[0].label; }
    if (same >= 0) return after[same].label;
    return before.length === after.length ? after[at].label : label;
  }

  async function get(url, f) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), TIMEOUT);
    try {
      const r = await f(url, { signal: stop.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (r.status === 404) return null;
      if (!r.ok) throw Error('status ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }
  const fetcher = () => root.fetch.bind(root), year = v => /\b\d{4}\b/.exec(String(v || ''))?.[0] || '';

  /* Shows: TVmaze lists every season and episode, free and without an account (CC BY-SA, credit required). */
  async function findShows(name, f = fetcher()) {
    const rows = await get('https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(name), f) || [];
    return rows.map(r => r.show).filter(s => s?.id && s.name).slice(0, 8).map(s => ({ kind: 'show', id: s.id, title: clean(s.name), by: clean(s.network?.name || s.webChannel?.name), released: year(s.premiered) }));
  }
  async function episodes(show, f = fetcher()) {
    const rows = await get('https://api.tvmaze.com/shows/' + Number(show.id) + '/episodes', f) || [];
    const parts = tidy(rows.filter(e => Number.isFinite(e.season) && Number.isFinite(e.number)).map(e => ({ label: 'S' + e.season + ' E' + e.number, title: /^(episode\s*\d+|tba)$/i.test(clean(e.name)) ? '' : e.name, group: 'Season ' + e.season })));
    return { parts, source: 'TVmaze', url: 'https://www.tvmaze.com/shows/' + Number(show.id) };
  }

  /* Books: Open Library finds the book. Chapters come from the Coppermind for Brandon Sanderson's books, or from an Open Library edition that has its contents page. */
  async function findBooks(name, f = fetcher()) {
    const data = await get('https://openlibrary.org/search.json?limit=8&fields=key,title,author_name,first_publish_year&q=' + encodeURIComponent(name), f), seen = new Set();
    return (data?.docs || []).filter(d => /^\/works\/OL\d+W$/.test(d.key) && d.title).map(d => ({ kind: 'book', id: d.key, title: clean(d.title), by: clean(d.author_name?.[0]), released: year(d.first_publish_year) })).filter(b => { const k = key(b.title + '|' + b.by); if (seen.has(k)) return false; seen.add(k); return true; });
  }
  async function wiki(title, f) {
    const data = await get('https://coppermind.net/w/api.php?action=parse&format=json&prop=sections&redirects=1&origin=*&page=' + encodeURIComponent('Summary:' + title), f);
    return parse((data?.parse?.sections || []).map(s => s.line), { only: true });
  }
  async function contents(work, f) {
    const data = await get('https://openlibrary.org' + work + '/editions.json?limit=100', f);
    let best = [];
    for (const e of data?.entries || []) {
      if (!Array.isArray(e.table_of_contents) || e.languages?.length && !e.languages.some(l => l.key === '/languages/eng')) continue;
      const list = parse(e.table_of_contents.map(x => typeof x === 'string' ? x : [clean(x.label), clean(x.title || x.value)].filter(Boolean).join(' ')).filter(x => !/^(cover|title page|copyright|dedication|contents|table of contents|acknowledge?ments|about the author|index|also by|maps?|illustrations)\b/i.test(x)));
      if (list.length > best.length) best = list;
    }
    return best;
  }
  async function chapters(book, f = fetcher()) {
    const tries = [];
    if (/\bsanderson\b/i.test(book.by || '')) tries.push(['the Coppermind', () => wiki(book.title, f), 'https://coppermind.net/wiki/Summary:' + encodeURIComponent(book.title.replace(/ /g, '_'))]);
    if (/^\/works\/OL\d+W$/.test(book.id || '')) tries.push(['Open Library', () => contents(book.id, f), 'https://openlibrary.org' + book.id]);
    let failed = 0;
    for (const [source, run, url] of tries) {
      try { const parts = await run(); if (parts.length > 2) return { parts, source, url }; } catch { failed++; }
    }
    return { parts: [], source: '', url: '', failed: failed > 0 && failed === tries.length };
  }
  function prompt(kind, title, by = '') {
    const name = '"' + title + '"' + (by ? ' by ' + by : '');
    return kind === 'show'
      ? 'List every episode of the show ' + name + ' in order. Reply with only the list in one code block, one episode per line, like "S1 E1: Episode name". Look it up rather than guessing, and leave a name blank if you cannot confirm it.'
      : 'List every chapter of ' + name + ' in the order they appear, including any prologue, prelude, interludes and epilogue. Reply with only the list in one code block, one per line, like "Chapter 1: Chapter name" or "Interlude 1: Name". Put part headings on their own line starting with #. Look it up rather than guessing, and leave a name blank if you cannot confirm it.';
  }

  const api = { MAX_PARTS, read, parse, text, tidy, outline, seasons, index, relabel, findShows, episodes, findBooks, chapters, prompt };
  if (typeof module !== 'undefined') module.exports = api; else root.ArcanumChapters = api;
})(globalThis);
