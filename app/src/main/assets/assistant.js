/* Board assistant panel. Two ways to run it:
   - Your Claude or ChatGPT app (no API key): copy or save a request packet, paste it into the chat app you already pay
     for, then paste the reply back. Uses your subscription, not API credits.
   - An API key: the assistant runs inside the app and searches your sources itself (billed by the provider).
   Either way the result is a proposed Board you review before anything is created. */
window.installAssistant = function (app) {
  'use strict';
  const A = ArcanumAssistant, L = SilverlightCodexLibrary, C = SilverlightCodex, esc = app.esc;
  const B = new Proxy({}, { get: (_, k) => window.ArcanumBoardSpec[k] });
  const read = b => SilverlightAssets.inspectBoard(b);
  const PREFS = 'arcanum-assistant', KEYS = 'arcanum-assistant-keys', PACKET = 'arcanum-assistant-packet';
  const load = name => { try { return JSON.parse(localStorage.getItem(name) || '{}') || {}; } catch { return {}; } };
  const prefs = load(PREFS), sessionKeys = {};
  let scopeValue = 'all', documents = [], conv = null, convSig = '', log = [], lastRequest = '', controller = null, selected = null;
  let plan = { packet: null, manifest: load(PACKET).id ? load(PACKET) : null, proposal: null, message: '' };

  function books() {
    const boards = app.state().boards;
    return L.books(boards).sort((a, b) => a.title.localeCompare(b.title)).map(book => {
      const data = read(book), ids = (data.cards || []).filter(c => c.codexEntryLink).map(c => c.boardId);
      const chapters = L.chapterBoards(boards, { kind: 'book', id: book.id }).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)).map(read);
      return { id: book.id, title: book.title, author: data.codexBook?.book?.author || '', chapters };
    });
  }
  const docSources = () => documents.flatMap((d, i) => A.documentSources(d.name, d.text, C, i + 1));
  const sources = () => [...A.codexSources(books(), C), ...docSources()];
  const keyFor = p => sessionKeys[p] || load(KEYS)[p] || '';
  const savePrefs = () => localStorage.setItem(PREFS, JSON.stringify(prefs));
  const mode = () => prefs.mode === 'api' ? 'api' : 'plan';
  const currentProposal = () => mode() === 'plan' ? plan.proposal : conv?.proposal() || null;
  const $ = s => document.querySelector(s);

  function stepText(s) {
    if (s.kind === 'tool' && s.name === 'search_text') return 'Searching for ' + (s.input?.query || '') + '…';
    if (s.kind === 'tool' && s.name === 'read_chapter') return 'Reading ' + (s.input?.source_id || '') + ' from ¶' + (s.input?.from_paragraph || 1) + '…';
    if (s.kind === 'tool' && s.name === 'list_sources') return 'Looking at your books and documents…';
    if (s.kind === 'tool' && s.name === 'propose_board') return 'Preparing a Board proposal…';
    if (s.kind === 'result' && s.name === 'search_text') return s.output.total + ' matching paragraph' + (s.output.total === 1 ? '' : 's') + '.';
    if (s.kind === 'web') return 'Searching the web for ' + s.query + '…';
    if (s.kind === 'note') return s.text;
    return '';
  }
  function renderLog() {
    const host = $('#assistantLog'); if (!host) return;
    const style = { user: 'font-weight:600', assistant: '', step: 'color:#6b6577;font-size:13px', error: 'color:#a33' };
    host.innerHTML = log.map(m => '<div class="assistantMsg assistant-' + m.role + '" style="' + (style[m.role] || '') + '">' + (m.role === 'step' ? '<em>' + esc(m.text) + '</em>' : esc(m.text).replace(/\n/g, '<br>')) + '</div>').join('');
    host.scrollTop = host.scrollHeight;
  }
  function renderProposal() {
    const host = $('#assistantProposal'), p = currentProposal();
    if (!host) return;
    if (!p) { host.hidden = true; host.innerHTML = ''; return; }
    if (p.kind === 'spec') return renderSpec(host, p);
    if (!selected || selected.proposal !== p) selected = { proposal: p, keep: new Set(p.sections.flatMap((s, i) => s.items.map((_, j) => i + ':' + j))) };
    host.hidden = false;
    host.innerHTML = '<h3>' + esc(p.title) + '</h3>' + (p.summary ? '<p>' + esc(p.summary) + '</p>' : '') +
      p.sections.map((s, i) => '<details open><summary><strong>' + esc(s.label) + '</strong> · ' + s.items.length + '</summary>' +
        s.items.map((it, j) => '<label class="pdfPage" style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" data-assistant-item="' + i + ':' + j + '"' + (selected.keep.has(i + ':' + j) ? ' checked' : '') + '><span>' + (it.note ? '<strong>' + esc(it.note) + '</strong><br>' : '') + esc(it.text.slice(it.passage.start, Math.min(it.passage.end, it.passage.start + 280))) + (it.passage.end - it.passage.start > 280 ? '…' : '') + '<br><small>' + esc(it.label) + ' · ¶' + it.paragraph + '</small></span></label>').join('') + '</details>').join('') +
      '<p class="pdfStat">Nothing is created until you press Create board. Uncheck passages you don\'t want.</p>';
    host.querySelectorAll('[data-assistant-item]').forEach(box => box.onchange = () => { box.checked ? selected.keep.add(box.dataset.assistantItem) : selected.keep.delete(box.dataset.assistantItem); });
  }
  function syncButtons(busy) {
    if ($('#assistantSend')) $('#assistantSend').disabled = busy;
    if ($('#assistantStop')) $('#assistantStop').hidden = !busy;
    if ($('#assistantCreate')) $('#assistantCreate').disabled = busy || !currentProposal();
  }
  function modelOptions(provider) {
    const chosen = prefs.models?.[provider] || A.PROVIDERS[provider].models[0][0];
    return A.PROVIDERS[provider].models.map(([id, label]) => '<option value="' + esc(id) + '"' + (id === chosen ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
  }
  function planScopes() {
    return [{ id: 'all', title: 'All Codex books and attached documents' }, ...books().map(b => ({ id: b.id, title: 'Codex · ' + b.title })), { id: 'docs', title: 'Attached documents only' }, { id: 'none', title: 'No books (web and AI knowledge only)' }];
  }
  function planSources(scope) {
    if (scope === 'none') return [];
    if (scope === 'docs') return docSources();
    if (scope === 'all') return sources();
    return A.codexSources(books().filter(b => b.id === scope), C);
  }
  function setPlanStatus(text, error = false) { const el = $('#planStatus'); if (el) { el.textContent = text; el.style.color = error ? '#a33' : ''; } }

  function open() {
    const provider = prefs.provider in A.PROVIDERS ? prefs.provider : 'claude';
    const radio = (value, label, sub) => '<label style="display:flex;gap:8px;align-items:flex-start;margin:4px 0"><input type="radio" name="assistantMode" value="' + value + '"' + (mode() === value ? ' checked' : '') + '><span><strong>' + label + '</strong><br><small>' + sub + '</small></span></label>';
    app.modal('Board assistant',
      '<div class="assistantPanel">' +
      '<fieldset style="border:0;padding:0;margin:0 0 8px">' +
      radio('plan', 'Use my Claude or ChatGPT app', 'No API key. Uses the plan you already pay for: copy a request into the chat, then paste the reply back here.') +
      radio('api', 'Use an API key', 'The assistant works inside this app. Billed by Anthropic or OpenAI as API credits, separate from Pro or Plus plans.') +
      '</fieldset>' +
      '<label>About my books (optional)<input class="field" id="assistantContext" maxlength="' + A.CONTEXT_MAX + '" autocomplete="off" placeholder="For example: Brandon Sanderson\'s Cosmere novels" value="' + esc(prefs.context || '') + '"></label>' +
      '<p class="pdfStat">Leave blank and the assistant assumes nothing about your books. Anything you write here is sent with each request.</p>' +
      '<label>Attach documents (.txt, .md)<input class="field" id="assistantFiles" type="file" multiple accept=".txt,.md,.markdown,text/plain,text/markdown"></label><p class="pdfStat" id="assistantSources"></p>' +
      '<label>Search in<select class="field" id="planScope">' + planScopes().map(s => '<option value="' + esc(s.id) + '">' + esc(s.title) + '</option>').join('') + '</select></label>' +
      '<label style="display:block;margin:4px 0 8px"><input type="checkbox" id="planWeb"' + (prefs.web === false ? '' : ' checked') + '> Let the AI use the web and its own knowledge (marked on each card)</label>' +
      '<div id="assistantPlan"' + (mode() === 'plan' ? '' : ' hidden') + '>' +
      '<label>What should the Board show?<textarea class="field" id="planRequest" rows="3" placeholder="A profile page for Kaladin, or every scene where he is angry."></textarea></label>' +
      '<label>Only paragraphs that mention (recommended for whole books)<input class="field" id="planFilter" placeholder="Kaladin, Kal" autocomplete="off"></label>' +
      '<label style="display:block;margin:4px 0 8px"><input type="checkbox" id="planWhole" checked> Whole words only</label>' +
      '<p><button class="outline" id="planPrepare">1. Prepare request</button></p><p class="pdfStat" id="planStatus" role="status"></p>' +
      '<p id="planOut" hidden><button class="outline" id="planCopy">2. Copy request</button> <button class="outline" id="planSave">or save as file</button></p>' +
      '<p class="pdfStat">Paste it into a new chat in the Claude or ChatGPT app (or attach the saved file) and send. Then copy the whole reply.</p>' +
      '<label>3. Paste the reply<textarea class="field" id="planReply" rows="4" placeholder="Paste the reply, including the JSON block"></textarea></label>' +
      '<p><button class="outline" id="planRead">4. Read reply</button></p>' +
      '</div>' +
      '<div id="assistantApi"' + (mode() === 'api' ? '' : ' hidden') + '><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
      '<label>Assistant<select class="field" id="assistantProvider">' + Object.entries(A.PROVIDERS).map(([id, p]) => '<option value="' + id + '"' + (id === provider ? ' selected' : '') + '>' + esc(p.label) + '</option>').join('') + '</select></label>' +
      '<label>Model<select class="field" id="assistantModel">' + modelOptions(provider) + '</select></label></div>' +
      '<label>API key <a id="assistantKeyLink" target="_blank" rel="noopener noreferrer" href="' + esc(A.PROVIDERS[provider].keyUrl) + '">Get a key</a><input class="field" id="assistantKey" type="password" autocomplete="off" placeholder="' + esc(A.PROVIDERS[provider].keyHint) + '" value="' + esc(keyFor(provider)) + '"></label>' +
      '<label style="display:block;margin:4px 0 10px"><input type="checkbox" id="assistantRemember"' + (load(KEYS)[provider] ? ' checked' : '') + '> Remember this key on this device (never synced or backed up)</label>' +
      '<div id="assistantLog" class="assistantLog" style="max-height:30vh;overflow:auto;display:grid;gap:6px;margin:8px 0"></div>' +
      '<label>What should the Board show?<textarea class="field" id="assistantPrompt" rows="3" placeholder="A profile page for Kaladin, or every scene where he is angry in The Way of Kings."></textarea></label>' +
      '</div>' +
      '<div class="pdfNotice" id="assistantNotice"></div>' +
      '<div id="assistantProposal" hidden></div></div>',
      '<button class="outline" id="assistantClose">Close</button><button class="outline" id="assistantNew">Start over</button><button class="outline" id="assistantStop" hidden>Stop</button><button class="outline" id="assistantSend"' + (mode() === 'api' ? '' : ' hidden') + '>Send</button><button class="primary" id="assistantCreate" disabled>Create board</button>');
    const describeSources = () => { const b = books(); $('#assistantSources').textContent = 'Available: ' + b.length + ' Codex book' + (b.length === 1 ? '' : 's') + (documents.length ? ' and ' + documents.map(d => d.name).join(', ') : '') + '.'; };
    const notice = () => { $('#assistantNotice').textContent = mode() === 'plan' ? 'You choose what to paste into your chat app. Nothing changes in your workspace until you approve the Board.' : 'Your request and the passages the assistant reads are sent to the provider you choose, using your key and billed to your account.' + ($('#planWeb').checked ? ' Web searches are billed by the provider on top of normal use.' : '') + ' Your workspace is never uploaded as a whole and nothing changes until you approve.'; };
    describeSources(); notice(); renderLog(); renderProposal(); syncButtons(false);
    if (plan.message) setPlanStatus(plan.message);
    if (plan.packet) $('#planOut').hidden = false;
    document.querySelectorAll('input[name=assistantMode]').forEach(r => r.onchange = () => {
      prefs.mode = r.value; savePrefs(); $('#assistantPlan').hidden = mode() !== 'plan'; $('#assistantApi').hidden = mode() !== 'api'; $('#assistantSend').hidden = mode() !== 'api'; notice(); renderProposal(); syncButtons(false);
    });
    $('#assistantProvider').onchange = () => {
      const p = $('#assistantProvider').value; prefs.provider = p; savePrefs();
      $('#assistantModel').innerHTML = modelOptions(p); $('#assistantKey').value = keyFor(p); $('#assistantKey').placeholder = A.PROVIDERS[p].keyHint;
      $('#assistantKeyLink').href = A.PROVIDERS[p].keyUrl; $('#assistantRemember').checked = !!load(KEYS)[p];
    };
    $('#assistantModel').onchange = () => { prefs.models = { ...(prefs.models || {}), [$('#assistantProvider').value]: $('#assistantModel').value }; savePrefs(); };
    $('#planWeb').onchange = () => { prefs.web = $('#planWeb').checked; savePrefs(); notice(); };
    $('#planScope').value = planScopes().some(s => s.id === scopeValue) ? scopeValue : 'all'; $('#planScope').onchange = () => { scopeValue = $('#planScope').value; };
    $('#assistantContext').oninput = () => { prefs.context = $('#assistantContext').value; savePrefs(); };
    $('#assistantFiles').onchange = async () => {
      for (const file of $('#assistantFiles').files) {
        if (file.size > 32 * 1024 * 1024) { alert(file.name + ' is larger than 32 MiB.'); continue; }
        documents = documents.filter(d => d.name !== file.name).concat({ name: file.name, text: await file.text() });
      }
      describeSources();
      const scope = $('#planScope'), value = scope.value;
      scope.innerHTML = planScopes().map(s => '<option value="' + esc(s.id) + '">' + esc(s.title) + '</option>').join(''); scope.value = value;
    };
    $('#assistantClose').onclick = () => { controller?.abort(); app.close(); };
    $('#assistantNew').onclick = () => {
      controller?.abort(); selected = null;
      if (mode() === 'api') { conv = null; convSig = ''; log = []; renderLog(); }
      else { plan = { packet: null, manifest: null, proposal: null, message: '' }; localStorage.removeItem(PACKET); $('#planOut').hidden = true; $('#planReply').value = ''; setPlanStatus(''); }
      renderProposal(); syncButtons(false);
    };
    $('#assistantStop').onclick = () => controller?.abort();
    $('#assistantSend').onclick = send;
    $('#assistantPrompt').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } };
    $('#assistantCreate').onclick = create;
    $('#planPrepare').onclick = prepare;
    $('#planCopy').onclick = copy;
    $('#planSave').onclick = save;
    $('#planRead').onclick = readReply;
    (mode() === 'plan' ? $('#planRequest') : $('#assistantPrompt')).focus();
  }

  function prepare() {
    try {
      const pk = A.packet(planSources($('#planScope').value), $('#planRequest').value, { web: $('#planWeb').checked, context: prefs.context || '', filter: $('#planFilter').value, whole: $('#planWhole').checked });
      plan = { packet: pk, manifest: pk.manifest, proposal: null, message: '' }; selected = null;
      localStorage.setItem(PACKET, JSON.stringify(pk.manifest));
      const words = Math.round(pk.stats.chars / 5.7), long = pk.stats.tokens > 150000;
      plan.message = 'Request ' + pk.id + ' is ready: ' + pk.stats.paragraphs.toLocaleString() + ' paragraph' + (pk.stats.paragraphs === 1 ? '' : 's') + ', about ' + words.toLocaleString() + ' words.' +
        (long ? ' That may be too long for one chat. Add words to "Only paragraphs that mention" or search one book.' : '');
      setPlanStatus(plan.message, long);
      $('#planOut').hidden = false; renderProposal(); syncButtons(false);
    } catch (e) { setPlanStatus(e.message, true); }
  }
  async function copy() {
    if (!plan.packet) return;
    const text = plan.packet.text;
    try {
      if (window.SilverlightClipboard && app.clipboard) {
        if (new TextEncoder().encode(text).length > 500 * 1024) throw Error('This request is too long for the phone clipboard. Use "save as file" and attach the file in the chat app.');
        await app.clipboard('write', null, null, text);
      } else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else throw Error('Clipboard access is unavailable. Use "save as file" instead.');
      setPlanStatus('Copied. Paste it into a new chat in the Claude or ChatGPT app and send.');
    } catch (e) { setPlanStatus(e.message, true); }
  }
  async function save() {
    if (!plan.packet) return;
    const name = 'Archives board request ' + plan.packet.id + '.txt', bytes = new TextEncoder().encode(plan.packet.text);
    try {
      if (window.ArcanumBackup || window.chrome?.webview) {
        const sink = await ArcanumBackupFiles.open({ name, mime: 'text/plain' });
        try { await sink.write(bytes); await sink.commit(await ArcanumPackage.hash(bytes)); } catch (e) { await sink.abort().catch(() => { }); throw e; }
      } else {
        const url = URL.createObjectURL(new Blob([bytes], { type: 'text/plain' })), link = document.createElement('a');
        link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      setPlanStatus('Saved ' + name + '. Attach it in a new chat in the Claude or ChatGPT app and send.');
    } catch (e) { setPlanStatus('The file was not saved: ' + e.message, true); }
  }
  function readReply() {
    try {
      const manifest = plan.manifest || (load(PACKET).id ? load(PACKET) : null);
      if (!manifest) throw Error('Prepare a request first, then paste the reply to it.');
      const r = A.fromReply(A.parseReply($('#planReply').value), manifest, sources());
      plan.proposal = r.proposal; plan.manifest = manifest; lastRequest = manifest.request; selected = null;
      if (r.proposal.kind === 'spec') { setPlanStatus('Found ' + r.proposal.count + ' card' + (r.proposal.count === 1 ? '' : 's') + '.' + (r.warnings.length ? ' Left out or changed: ' + r.warnings.slice(0, 6).join(' ') + (r.warnings.length > 6 ? ' …and ' + (r.warnings.length - 6) + ' more.' : '') : ''), false); renderProposal(); syncButtons(false); return; }
      setPlanStatus('Found ' + r.proposal.count + ' passage' + (r.proposal.count === 1 ? '' : 's') + '.' + (r.unknown.length ? ' Skipped ' + r.unknown.length + ' ref' + (r.unknown.length === 1 ? '' : 's') + ' that were not in the request.' : '') + (r.missing.length ? ' Missing sources: ' + r.missing.join(', ') + '.' : ''));
      renderProposal(); syncButtons(false);
    } catch (e) { setPlanStatus(e.message, true); }
  }

  async function send() {
    const text = $('#assistantPrompt').value.trim();
    if (!text) return;
    const provider = $('#assistantProvider').value, model = $('#assistantModel').value, key = $('#assistantKey').value.trim();
    if (!key) { log.push({ role: 'error', text: 'Enter your ' + A.PROVIDERS[provider].label + ' API key first, or choose "Use my Claude or ChatGPT app".' }); renderLog(); return; }
    sessionKeys[provider] = key;
    const stored = load(KEYS); if ($('#assistantRemember').checked) stored[provider] = key; else delete stored[provider]; localStorage.setItem(KEYS, JSON.stringify(stored));
    const sig = provider + '|' + model + '|' + key;
    if (!conv || convSig !== sig) { conv = A.conversation({ provider, model, key, getSources: () => planSources(scopeValue), getContext: () => prefs.context || '', getWeb: () => prefs.web !== false, onStep: s => { const t = stepText(s); if (t) { log.push({ role: 'step', text: t }); renderLog(); } } }); convSig = sig; }
    if (!lastRequest || !conv.proposal()) lastRequest = text;
    log.push({ role: 'user', text }); $('#assistantPrompt').value = ''; renderLog();
    controller = new AbortController(); syncButtons(true);
    try {
      const r = await conv.ask(text, { signal: controller.signal });
      if (r.text) log.push({ role: 'assistant', text: r.text });
    } catch (e) {
      log.push({ role: 'error', text: controller.signal.aborted ? 'Stopped.' : e.message });
    } finally {
      controller = null; renderLog(); renderProposal(); syncButtons(false);
    }
  }

  const TYPE_LABEL = { note: 'Note', quote: 'Quote', link: 'Link', image: 'Image', tasks: 'Checklist', table: 'Table', family_tree: 'Family tree', board: 'Sub-board' };
  function renderSpec(host, p) {
    const items = B.review(p.spec);
    if (!selected || selected.proposal !== p) selected = { proposal: p, keep: new Set(items.map(i => i.key)) };
    host.hidden = false;
    host.innerHTML = '<h3>' + esc(p.title) + '</h3>' + (p.summary ? '<p>' + esc(p.summary) + '</p>' : '') + '<p class="pdfStat">Layout: ' + esc(p.spec.layout) + '</p>' +
      items.map(i => '<label class="pdfPage" style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" data-assistant-item="' + esc(i.key) + '"' + (selected.keep.has(i.key) ? ' checked' : '') + '><span><strong>' + esc(TYPE_LABEL[i.type] || i.type) + '</strong> · ' + esc(i.label) + (i.sub ? ' (' + i.sub + ' cards)' : '') + '<br><small>' + esc(B.SOURCES[i.source].badge) + '</small></span></label>').join('') +
      '<p class="pdfStat">Nothing is created until you press Create board. Uncheck cards you don\'t want.</p>';
    host.querySelectorAll('[data-assistant-item]').forEach(box => box.onchange = () => { box.checked ? selected.keep.add(box.dataset.assistantItem) : selected.keep.delete(box.dataset.assistantItem); });
  }
  // Best effort: a web image becomes an Image Sticky when the site allows downloading it; otherwise it stays a link card.
  async function fetchImages(boardIds) {
    for (const id of boardIds) {
      const board = app.state().boards.find(b => b.id === id); if (!board) continue;
      for (const c of board.cards.filter(c => c.pendingImage)) {
        const url = c.pendingImage.url;
        try {
          const response = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
          const blob = await response.blob();
          if (!response.ok || !/^image\/(png|jpeg|webp|gif)$/.test(blob.type) || blob.size > 8 * 1024 * 1024) throw Error('not an image');
          const data = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob); });
          const size = await new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = reject; im.src = data; });
          const scale = Math.min(c.width / size.w, c.height / size.h), w = Math.round(size.w * scale), h = Math.round(size.h * scale);
          app.mutate(() => { const live = app.state().boards.find(b => b.id === id)?.cards.find(x => x.id === c.id); if (!live) return; const keep = { id: live.id, x: live.x, y: live.y, tags: live.tags }; for (const k of Object.keys(live)) delete live[k]; Object.assign(live, keep, { kind: 'image', sizeMode: 'manual', title: c.title, body: c.body, imageData: data, imageMode: 'raw', width: w, height: h, imageWidth: w, imageHeight: h, imageOffsetX: 0, imageOffsetY: 0, keepAspect: true }); board.updated = Date.now(); });
        } catch { app.mutate(() => { const live = app.state().boards.find(b => b.id === id)?.cards.find(x => x.id === c.id); if (live) delete live.pendingImage; }); }
      }
    }
  }

  function create() {
    const p = currentProposal(); if (!p) return;
    if (p.kind === 'spec') {
      const kept = B.review(p.spec).filter(i => selected?.keep.has(i.key)).length;
      if (!kept) { alert('Select at least one card.'); return; }
      const by = mode() === 'plan' ? 'your Claude or ChatGPT app' : A.PROVIDERS[conv?.provider]?.label || 'the assistant';
      const legend = '<p><em>Made by ' + esc(by) + ' for: ' + esc(String(lastRequest).slice(0, 200)) + '</em></p><p><small>' + 'Each card is tagged with where it came from: ' + Object.values(B.SOURCES).map(s => esc(s.tag)).join(', ') + '.' + '</small></p>';
      const { board, boards } = B.build(p.spec, { keep: k => selected.keep.has(k), headerHtml: legend, meta: { request: String(lastRequest).slice(0, 500) } });
      app.mutate(() => app.state().boards.push(...boards));
      if (mode() === 'plan') { plan.proposal = null; selected = null; }
      app.close(); app.navigate(board.id);
      fetchImages(boards.map(b => b.id));
      return;
    }
    const sections = p.sections.map((s, i) => ({ ...s, items: s.items.filter((_, j) => selected?.keep.has(i + ':' + j)) })).filter(s => s.items.length);
    const count = sections.reduce((n, s) => n + s.items.length, 0);
    if (!count) { alert('Select at least one passage.'); return; }
    const board = A.board({ ...p, sections, count }, mode() === 'plan' ? 'your Claude or ChatGPT app' : conv.provider, lastRequest);
    app.mutate(() => app.state().boards.push(board));
    if (mode() === 'plan') { plan.proposal = null; selected = null; }
    app.close(); app.navigate(board.id);
  }

  function decorate() {
    for (const host of [document.querySelector('.libraryHead'), document.querySelector('#canvas .tagToolbar')]) {
      if (!host || host.querySelector('.assistantOpen')) continue;
      const b = document.createElement('button');
      b.className = 'outline assistantOpen'; b.textContent = 'Assistant';
      b.title = 'Ask Claude or ChatGPT to build a Board from your books and documents';
      b.onclick = open;
      host.insertBefore(b, host.querySelector('#findBoard') || host.querySelector('#newBoard') || null);
    }
  }
  return { open, decorate };
};
