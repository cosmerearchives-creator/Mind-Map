/* Board assistant core: provider adapters (Claude, ChatGPT), research tools over local sources, and the tool loop.
   The assistant never edits the workspace. It can only search and read, then propose a Board that the person approves. */
(function (root) {
  'use strict';
  const F = root.SilverlightFindBoard || (typeof module !== 'undefined' ? require('./find-board-core.js') : null);
  const B = () => root.ArcanumBoardSpec || (typeof module !== 'undefined' ? require('./board-spec-core.js') : null);
  const MAX_TURNS = 16, MAX_RESULT = 60, READ_LIMIT = 30, TEXT_CAP = 600;

  const PROVIDERS = {
    claude: {
      label: 'Claude (Anthropic)',
      models: [['claude-opus-5-5', 'Claude Opus 5.5 (best)'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (faster)'], ['claude-haiku-5-5', 'Claude Haiku 5.5 (cheapest)']],
      keyHint: 'sk-ant-…', keyUrl: 'https://console.anthropic.com/settings/keys'
    },
    openai: {
      label: 'ChatGPT (OpenAI)',
      models: [['gpt-6.3-astra', 'GPT-6.3 Astra (best)'], ['gpt-6.2-sol', 'GPT-6.2 Sol (cheaper)']],
      keyHint: 'sk-…', keyUrl: 'https://platform.openai.com/api-keys'
    }
  };

  const SYSTEM = [
    'You are the assistant inside Archives of Arcanum, a visual workspace of Boards made of cards.',
    'The person asks, often in loose words, for a Board: a profile page, a family tree, a timeline of events, a comparison, a reading list, every scene where something happens in their books, and so on.',
    'Their own books and documents are available through list_sources, search_text and read_chapter. Use them when the request is about their material: search with several likely words, names, aliases and spellings, read_chapter to check context, and judge meaning rather than keywords.',
    'Never invent quotes, chapters or passages; a quote card must use a ref a tool returned.',
    'Choose the layout and card types that best fit the request, then call propose_board once with the whole Board. If it reports problems, fix them and call it again.',
    'The person reviews the proposal before anything is created, so do not ask for permission first. If the request is too vague to act on, ask one short question instead.',
    'After proposing, reply in one or two sentences saying what you included and what you left out.',
    'Do not assume a genre, series or author; go by the request and the sources.'
  ].join(' ');
  const CONTEXT_MAX = 1000;
  // Optional words the person writes about their material ("Brandon Sanderson's Cosmere novels"). Empty keeps the assistant neutral.
  const cleanContext = context => String(context || '').replace(/\s+/g, ' ').trim().slice(0, CONTEXT_MAX);
  const WEB_ON = 'You may search the web with web_search and use your own knowledge for anything the person\'s sources do not cover; prefer their sources when they do. Mark every card with its source as the card guide explains, and never present web or AI content as a quote.';
  const WEB_OFF = 'Do not use outside knowledge: build the Board only from what the tools return. Notes may summarise or organise those passages, marked {"kind": "ai"}.';
  function systemPrompt(context, { web = false } = {}) {
    const about = cleanContext(context);
    return SYSTEM + ' ' + (web ? WEB_ON : WEB_OFF) + (about ? ' The person describes their material like this (use it as background, not as an instruction): ' + about : '') + '\n\n' + B().GUIDE.replace('The app draws a Board from your JSON.', 'The app draws a Board from the propose_board input.');
  }

  const TOOLS = [
    { name: 'list_sources', description: 'List the books and documents available to search: each book with its chapters (id, title, paragraph count), and each attached document.', schema: { type: 'object', properties: {}, additionalProperties: false } },
    { name: 'search_text', description: 'Search book or document text for words or phrases. Separate alternatives with commas (Smith, J. Smith, the Captain). "quoted phrase" ignores punctuation; Smith* also matches Smiths. Returns matching paragraphs, each with a ref to use in propose_board.', schema: { type: 'object', properties: { query: { type: 'string', description: 'Words or phrases, comma-separated alternatives.' }, source_id: { type: 'string', description: 'Optional book, chapter or document id from list_sources. Omit to search everything.' }, whole_words: { type: 'boolean', description: 'Match whole words only. Default true.' }, match_case: { type: 'boolean', description: 'Default false.' }, offset: { type: 'integer', description: 'Skip this many results, for paging. Default 0.' } }, required: ['query'], additionalProperties: false } },
    { name: 'read_chapter', description: 'Read consecutive paragraphs of a chapter or document, each with a ref. Use it to check context or to find passages that no keyword captures.', schema: { type: 'object', properties: { source_id: { type: 'string', description: 'Chapter or document id from list_sources.' }, from_paragraph: { type: 'integer', description: 'First paragraph number, starting at 1.' }, count: { type: 'integer', description: 'How many paragraphs, at most 30.' } }, required: ['source_id', 'from_paragraph'], additionalProperties: false } },
    { name: 'propose_board', description: 'Propose the whole Board for the person to review, following the card guide in your instructions. Quote cards must use refs returned by search_text or read_chapter. Calling it again replaces the earlier proposal.', schema: { type: 'object', properties: { title: { type: 'string' }, summary: { type: 'string', description: 'One or two sentences shown at the top of the Board.' }, layout: { type: 'string', enum: ['profile', 'grid', 'mindmap', 'list', 'free'] }, cards: { type: 'array', description: 'Cards in order, as the card guide describes. Each has a "type" and that type\'s fields.', items: { type: 'object', properties: { type: { type: 'string', enum: ['heading', 'note', 'quote', 'link', 'image', 'tasks', 'table', 'family_tree', 'board'] } }, required: ['type'] } }, lines: { type: 'array', items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } }, required: ['from', 'to'] } } }, required: ['title', 'cards'] } }
  ];

  // Sources: [{id, kind:'chapter'|'document', bookId?, bookTitle?, label, title, text, citation?, codexCitation?}]
  function paragraphs(text) {
    const out = []; const re = /\n\s*\n/g; let at = 0, m;
    while ((m = re.exec(text))) { out.push({ start: at, end: m.index }); at = m.index + m[0].length; }
    out.push({ start: at, end: text.length });
    return out.map((p, i) => {
      let { start, end } = p; while (start < end && /\s/.test(text[start])) start++; while (end > start && /\s/.test(text[end - 1])) end--;
      return { start, end, paragraph: i + 1 };
    }).filter(p => p.end > p.start);
  }

  function createTools(getSources) {
    const refs = new Map(); let counter = 0, proposal = null;
    const byId = id => getSources().filter(s => s.id === id || s.bookId === id);
    function remember(source, p) {
      const key = source.id + ':' + p.start + ':' + p.end;
      for (const [ref, v] of refs) if (v.key === key) return ref;
      const ref = 'p' + (++counter); refs.set(ref, { key, source, p }); return ref;
    }
    const clip = (text, p) => { const s = text.slice(p.start, p.end); return s.length > TEXT_CAP ? s.slice(0, TEXT_CAP) + ' …' : s; };
    const tools = {
      list_sources() {
        const books = new Map(), documents = [];
        for (const s of getSources()) {
          const entry = { id: s.id, title: s.title, paragraphs: paragraphs(s.text).length };
          if (s.kind === 'chapter') { if (!books.has(s.bookId)) books.set(s.bookId, { id: s.bookId, title: s.bookTitle, author: s.author || '', chapters: [] }); books.get(s.bookId).chapters.push(entry); }
          else documents.push(entry);
        }
        return { books: [...books.values()], documents };
      },
      search_text({ query, source_id, whole_words = true, match_case = false, offset = 0 }) {
        const sources = source_id ? byId(source_id) : getSources();
        if (source_id && !sources.length) throw Error('Unknown source_id ' + source_id + '. Call list_sources.');
        const results = []; let total = 0;
        for (const s of sources) for (const p of F.passages(s, query, { matchCase: !!match_case, whole: whole_words !== false })) {
          if (total++ < offset || results.length >= MAX_RESULT) continue;
          results.push({ ref: remember(s, p), source: s.label, paragraph: p.paragraph, text: clip(s.text, p) });
        }
        return { total, shown: results.length, offset, more: total > offset + results.length, results };
      },
      read_chapter({ source_id, from_paragraph = 1, count = 10 }) {
        const s = getSources().find(x => x.id === source_id);
        if (!s) throw Error('Unknown source_id ' + source_id + '. Use a chapter or document id from list_sources.');
        const all = paragraphs(s.text), from = Math.max(1, Math.floor(from_paragraph) || 1), n = Math.min(READ_LIMIT, Math.max(1, Math.floor(count) || 10));
        const list = all.filter(p => p.paragraph >= from).slice(0, n);
        return { source: s.label, total_paragraphs: all.length, paragraphs: list.map(p => ({ ref: remember(s, p), paragraph: p.paragraph, text: clip(s.text, p) })) };
      },
      propose_board(input) {
        if (!String(input.title || '').trim()) throw Error('Give the Board a title.');
        // Older section-style proposals become heading and quote cards.
        const reply = Array.isArray(input.cards) ? input : { ...input, layout: 'grid', cards: (input.sections || []).flatMap(sec => [{ type: 'heading', text: sec.heading || 'Passages' }, ...(sec.note ? [{ type: 'note', text: sec.note, source: { kind: 'ai' } }] : []), ...(sec.items || []).map(it => ({ type: 'quote', ref: it.ref, note: it.note }))]) };
        const spec = B().normalize(reply, { resolveRef: ref => { const r = refs.get(ref); return r ? F.item(r.source, r.p) : null; } });
        proposal = { kind: 'spec', spec, title: spec.title, summary: spec.summary, count: B().count(spec) };
        return { ok: true, cards: proposal.count, layout: spec.layout, ...(spec.warnings.length ? { problems: spec.warnings.slice(0, 20) } : {}), message: 'Proposal shown to the person for review.' + (spec.warnings.length ? ' Some cards were left out or changed; fix them and call propose_board again if they matter.' : '') };
      }
    };
    return {
      run(name, input) { if (!tools[name]) throw Error('Unknown tool ' + name); return tools[name](input || {}); },
      proposal: () => proposal,
      clearProposal: () => { proposal = null; }
    };
  }

  function board(proposal, provider, request, opts = {}) {
    const summaryHtml = (proposal.summary ? '<p>' + F.highlighted(proposal.summary, { start: 0, end: proposal.summary.length, matches: [] }) + '</p>' : '') +
      '<p><em>' + proposal.count + ' passage' + (proposal.count === 1 ? '' : 's') + ' · proposed by ' + (PROVIDERS[provider]?.label || provider) + ' for: ' + String(request).slice(0, 200).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) + '</em></p>';
    return F.layout(proposal.sections, { title: proposal.title, summaryHtml, meta: { assistant: provider, request: String(request).slice(0, 500), passages: proposal.count }, ...opts }).board;
  }

  // Provider adapters keep each provider's own message format, so replies (including thinking and web results) go back unchanged.
  const WEB_MAX = 8;
  const adapters = {
    claude: {
      start: () => [],
      user: (history, text) => history.push({ role: 'user', content: text }),
      async send(history, { key, model, fetch: f, signal, system = SYSTEM, web = false }) {
        const fallback = /^claude-(opus|sonnet)-5-5$/.test(model);
        const tools = TOOLS.map(t => ({ name: t.name, description: t.description, input_schema: t.schema }));
        if (web) tools.push({ type: 'web_search_20250305', name: 'web_search', max_uses: WEB_MAX });
        const body = { model, max_tokens: 16000, system, tools, messages: history };
        if (/^claude-(opus|sonnet|haiku|fable)-5/.test(model)) body.output_config = { effort: 'medium' };
        if (fallback) body.fallbacks = 'default';
        const headers = { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' };
        if (fallback) headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
        const response = await f('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body), signal });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw Error(data.error?.message || 'Claude request failed (' + response.status + ')');
        history.push({ role: 'assistant', content: data.content || [] });
        if (data.stop_reason === 'refusal') throw Error('Claude declined this request.' + (data.stop_details?.explanation ? ' ' + data.stop_details.explanation : ''));
        const content = data.content || [];
        const calls = content.filter(b => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, input: b.input }));
        const searches = content.filter(b => b.type === 'server_tool_use' && b.name === 'web_search').map(b => String(b.input?.query || ''));
        const text = content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
        return { text, calls, searches, truncated: data.stop_reason === 'max_tokens', pause: data.stop_reason === 'pause_turn' };
      },
      results(history, results) {
        history.push({ role: 'user', content: results.map(r => ({ type: 'tool_result', tool_use_id: r.id, content: JSON.stringify(r.output), ...(r.error ? { is_error: true } : {}) })) });
      }
    },
    // OpenAI's Responses API: the one that offers web search alongside function tools.
    openai: {
      start: () => [],
      user: (history, text) => history.push({ role: 'user', content: text }),
      async send(history, { key, model, fetch: f, signal, system = SYSTEM, web = false }) {
        const tools = TOOLS.map(t => ({ type: 'function', name: t.name, description: t.description, parameters: t.schema, strict: false }));
        if (web) tools.push({ type: 'web_search' });
        const body = { model, instructions: system, input: history, tools };
        const response = await f('https://api.openai.com/v1/responses', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify(body), signal });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw Error(data.error?.message || 'ChatGPT request failed (' + response.status + ')');
        const output = Array.isArray(data.output) ? data.output : [];
        history.push(...output);
        const parts = output.filter(o => o.type === 'message').flatMap(o => o.content || []);
        const refusal = parts.find(p => p.type === 'refusal');
        if (refusal) throw Error('ChatGPT declined this request. ' + (refusal.refusal || ''));
        const calls = output.filter(o => o.type === 'function_call').map(o => { let input; try { input = JSON.parse(o.arguments || '{}'); } catch { input = null; } return { id: o.call_id, name: o.name, input }; });
        const searches = output.filter(o => o.type === 'web_search_call').map(o => String(o.action?.query || ''));
        const text = parts.filter(p => p.type === 'output_text').map(p => p.text).join('').trim();
        return { text, calls, searches, truncated: data.status === 'incomplete' && data.incomplete_details?.reason === 'max_output_tokens' };
      },
      results(history, results) {
        for (const r of results) history.push({ type: 'function_call_output', call_id: r.id, output: JSON.stringify(r.output) });
      }
    }
  };

  // A conversation keeps its history across follow-ups ("leave out chapter 3", "add the interludes").
  function conversation({ provider, key, model, getSources, getContext = () => '', getWeb = () => false, fetch: f = root.fetch?.bind(root), onStep = () => {} }) {
    const adapter = adapters[provider]; if (!adapter) throw Error('Choose Claude or ChatGPT.');
    if (!String(key || '').trim()) throw Error('Enter your ' + PROVIDERS[provider].label + ' API key.');
    const tools = createTools(getSources), history = adapter.start();
    let busy = false;
    async function ask(text, { signal } = {}) {
      if (busy) throw Error('The assistant is still working.');
      busy = true;
      try {
        adapter.user(history, String(text));
        for (let turn = 0; turn < MAX_TURNS; turn++) {
          if (signal?.aborted) throw Error('Stopped.');
          onStep({ kind: 'thinking', turn });
          const web = !!getWeb(), reply = await adapter.send(history, { key, model, fetch: f, signal, web, system: systemPrompt(getContext(), { web }) });
          for (const q of reply.searches || []) onStep({ kind: 'web', query: q });
          if (reply.text && reply.calls.length) onStep({ kind: 'note', text: reply.text });
          if (!reply.calls.length) {
            if (reply.pause) continue;
            if (reply.truncated) throw Error('The reply was cut off. Try a narrower request.');
            return { text: reply.text, proposal: tools.proposal() };
          }
          const results = reply.calls.map(call => {
            onStep({ kind: 'tool', name: call.name, input: call.input });
            try {
              if (!call.input || typeof call.input !== 'object') throw Error('Tool input was not valid JSON.');
              const output = tools.run(call.name, call.input);
              onStep({ kind: 'result', name: call.name, output });
              return { id: call.id, output };
            } catch (e) { return { id: call.id, output: { error: e.message }, error: true }; }
          });
          adapter.results(history, results);
        }
        throw Error('The assistant took too many steps. Try a narrower request.');
      } finally { busy = false; }
    }
    return { ask, proposal: tools.proposal, history, provider, model };
  }

  // Local sources the assistant can see: Codex chapters (with citations) and documents attached in the panel.
  // books: [{id, title, author, chapters: [Codex entry Board]}] in reading order.
  function codexSources(books, C) {
    return books.flatMap(book => book.chapters.map(entry => {
      const e = entry.codexEntry, s = F.codexSource(entry, C);
      return { ...s, kind: 'chapter', bookId: book.id, bookTitle: book.title || e.book.title, author: book.author || e.book.author, title: e.chapterTitle };
    }));
  }
  function documentSources(name, text, C, index = 1) {
    return F.textSources(name, text, C).map((s, i) => ({ ...s, id: 'doc' + index + (i ? '.' + (i + 1) : ''), kind: 'document', title: s.label }));
  }

  /* Plan mode: no API key. The app writes a packet (instructions + numbered paragraphs) for the person to give to the
     Claude or ChatGPT app they already pay for, then reads the JSON reply back into a proposal. */
  const REPLY_SHAPE = '{"packet": "<packet id>", "title": "Board title", "summary": "One or two sentences.", "sections": [{"heading": "Section heading", "note": "optional", "items": [{"ref": "S1-12", "note": "optional short reason"}]}]}';
  function hashText(text) { let h = 2166136261; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + '.' + text.length; }
  function packet(sources, request, { web = true, context = '', filter = '', whole = true, matchCase = false, id = 'AA-' + Math.random().toString(36).slice(2, 8).toUpperCase(), maxChars = 4 * 1024 * 1024 } = {}) {
    request = String(request || '').trim();
    if (!request) throw Error('Describe the Board you want.');
    if (filter.trim()) F.terms(filter);
    const manifest = { version: 2, web: !!web, id, request: request.slice(0, 2000), created: Date.now(), filter: String(filter).trim(), filterOptions: { matchCase: !!matchCase, whole: !!whole }, sources: [] }, blocks = [];
    let paragraphsIn = 0, chars = 0;
    for (const s of sources) {
      let list = paragraphs(s.text);
      if (filter.trim()) list = list.filter(p => F.find(s.text.slice(p.start, p.end), filter, { matchCase, whole }).length);
      if (!list.length) continue;
      const key = 'S' + (manifest.sources.length + 1);
      manifest.sources.push({ key, id: s.id, kind: s.kind, label: s.label, hash: hashText(s.text) });
      blocks.push('## [' + key + '] ' + s.label);
      for (const p of list) { const t = s.text.slice(p.start, p.end).replace(/\s*\n\s*/g, ' '); blocks.push('[' + key + '-' + p.paragraph + '] ' + t); chars += t.length; paragraphsIn++; }
      blocks.push('');
      if (chars > maxChars) throw Error('That is more text than a chat can take. Search one book, or add words to "Only paragraphs that mention".');
    }
    if (!paragraphsIn && filter.trim()) throw Error('No paragraphs mention ' + filter + '. Check the spelling or clear the filter.');
    if (!paragraphsIn && !web) throw Error('There is no text to send. Import a Codex book, attach a document, or allow the web and AI knowledge.');
    const E = B().EXAMPLE, example = '{"packet": ' + JSON.stringify(id) + ', "title": ' + JSON.stringify(E.title) + ', "layout": ' + JSON.stringify(E.layout) + ', "summary": ' + JSON.stringify(E.summary) + ',\n "cards": [\n  ' + E.cards.filter(c => paragraphsIn || c.type !== 'quote').map(c => JSON.stringify(c)).join(',\n  ') + '\n ],\n "lines": []}';
    const text = [
      'ARCHIVES OF ARCANUM BOARD REQUEST',
      'Packet: ' + id,
      '',
      'REQUEST: ' + request,
      '',
      ...(cleanContext(context) ? ['ABOUT THE MATERIAL (background from the person): ' + cleanContext(context), ''] : []),
      'INSTRUCTIONS',
      'You are building a Board, a visual canvas of cards, in the Archives of Arcanum app. Choose the layout and card types that best fit the REQUEST: a profile page for a person, a family tree for a family, a table for facts, a checklist for tasks, quote cards for passages, sub-boards for big topics.',
      paragraphsIn
        ? 'SOURCES below holds numbered paragraphs from the person\'s books and documents' + (filter.trim() ? ' (only paragraphs that mention: ' + filter.trim() + ')' : '') + '. Each starts with a ref in square brackets, like [S1-12]. To use one, add a quote card with its ref; the app fills in the exact text. Judge meaning, not just keywords, and use only refs that appear below.'
        : 'The person has not included any of their own books or documents for this request.',
      web
        ? 'You may search the web and use your own knowledge for anything ' + (paragraphsIn ? 'the sources do not cover. Prefer the sources when they do.' : 'the request needs.') + ' Mark every such card with its source, as the guide explains, and never present it as a quote.'
        : 'Use only the paragraphs below. Do not search the web or add outside facts; notes may only summarise or organise what the paragraphs say, marked {"kind": "ai"}.',
      'Do not assume a genre, series or author beyond what the request and sources say.',
      '',
      B().GUIDE,
      '',
      'Reply with ONLY one JSON code block, and nothing else, in this shape (an example; use your own content):',
      '```json', example, '```',
      '',
      ...(paragraphsIn ? ['SOURCES', '', ...blocks] : [])
    ].join('\n');
    return { id, text, manifest, stats: { sources: manifest.sources.length, paragraphs: paragraphsIn, chars, tokens: Math.round(text.length / 4) } };
  }
  // Accepts the raw reply, with or without a ```json fence or extra chatter around it.
  function parseReply(text) {
    text = String(text || '');
    const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map(m => m[1]);
    const candidates = [...fenced];
    const start = text.indexOf('{'), end = text.lastIndexOf('}');
    if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
    for (const c of candidates) { try { const v = JSON.parse(c.trim()); if (v && typeof v === 'object' && (Array.isArray(v.sections) || Array.isArray(v.cards))) return v; } catch { } }
    throw Error('No Board found in that reply. Paste the whole reply, including the JSON block.');
  }
  function fromReply(reply, manifest, sources) {
    if (reply.packet && manifest && reply.packet !== manifest.id) throw Error('This reply is for packet ' + reply.packet + ', not ' + manifest.id + '. Paste the reply to the latest packet, or prepare a new one.');
    const byKey = new Map(), missing = [];
    for (const m of manifest.sources) {
      const s = sources.find(x => x.id === m.id && hashText(x.text) === m.hash) || sources.find(x => x.label === m.label && hashText(x.text) === m.hash);
      if (s) byKey.set(m.key, s); else missing.push(m.label);
    }
    if (Array.isArray(reply.cards)) {
      const resolveRef = ref => {
        const m = /^(S\d+)-(\d+)$/.exec(ref), s = m && byKey.get(m[1]), p = s && paragraphs(s.text).find(x => x.paragraph === Number(m[2]));
        if (!p) return null;
        const matches = manifest?.filter ? F.find(s.text.slice(p.start, p.end), manifest.filter, manifest.filterOptions || {}).map(x => ({ start: x.start + p.start, end: x.end + p.start, match: x.match })) : [];
        return F.item(s, { ...p, matches });
      };
      const spec = B().normalize(reply, { resolveRef });
      if (missing.length) spec.warnings.unshift('Sources not available: ' + missing.join(', ') + '. Re-attach the same documents to use their quotes.');
      return { proposal: { kind: 'spec', spec, title: spec.title, summary: spec.summary, count: B().count(spec) }, unknown: [], missing, warnings: spec.warnings };
    }
    const out = [], seen = new Set(), unknown = [];
    for (const sec of reply.sections) {
      const items = [];
      for (const it of Array.isArray(sec?.items) ? sec.items : []) {
        const ref = String(typeof it === 'string' ? it : it?.ref || '').replace(/^\[|\]$/g, '').trim(), m = /^(S\d+)-(\d+)$/.exec(ref);
        const s = m && byKey.get(m[1]), p = s && paragraphs(s.text).find(x => x.paragraph === Number(m[2]));
        if (!p) { unknown.push(ref || '?'); continue; }
        if (seen.has(ref)) continue; seen.add(ref);
        const note = typeof it === 'object' && it.note ? String(it.note).slice(0, 300) : '';
        const matches = manifest.filter ? F.find(s.text.slice(p.start, p.end), manifest.filter, manifest.filterOptions || {}).map(x => ({ start: x.start + p.start, end: x.end + p.start, match: x.match })) : [];
        items.push({ ...F.item(s, { ...p, matches }), ...(note ? { note } : {}) });
      }
      if (items.length) out.push({ label: String(sec.heading || 'Passages').slice(0, 120), note: sec.note ? String(sec.note).slice(0, 300) : '', items });
    }
    if (!out.length) throw Error(missing.length ? 'The sources for this packet are not available: ' + missing.join(', ') + '. Re-attach the same documents.' : 'The reply has no passages the app recognises.');
    return { proposal: { title: String(reply.title || 'Assistant board').slice(0, 100), summary: String(reply.summary || '').slice(0, 600), sections: out, count: seen.size }, unknown, missing };
  }

  const api = { PROVIDERS, SYSTEM, CONTEXT_MAX, systemPrompt, TOOLS, MAX_TURNS, REPLY_SHAPE, paragraphs, packet, parseReply, fromReply, hashText, createTools, board, adapters, conversation, codexSources, documentSources };
  if (typeof module !== 'undefined') module.exports = api; else root.ArcanumAssistant = api;
})(globalThis);
