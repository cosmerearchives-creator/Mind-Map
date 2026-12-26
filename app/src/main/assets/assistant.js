/* Board assistant: a column on the left with two tabs.
   - Prompts (no API key): turns a request into a prompt for the Claude or ChatGPT app the person already pays for, then
     builds a Board from the reply they paste back.
   - API: the assistant runs inside the app with the person's own key (billed by the provider) and proposes a Board to review.
   Either way the new Board goes in the Board where Assistant was pressed, or on Home when it was pressed there. */
window.installAssistant = function (app) {
  'use strict';
  const A = ArcanumAssistant, L = SilverlightCodexLibrary, C = SilverlightCodex, esc = app.esc;
  const B = new Proxy({}, { get: (_, k) => window.ArcanumBoardSpec[k] });
  const read = b => SilverlightAssets.inspectBoard(b);
  const PREFS = 'arcanum-assistant', KEYS = 'arcanum-assistant-keys', PACKET = 'arcanum-assistant-packet', DRAFT = 'arcanum-assistant-draft';
  const load = name => { try { return JSON.parse(localStorage.getItem(name) || '{}') || {}; } catch { return {}; } };
  const prefs = load(PREFS), sessionKeys = {};
  let documents = [], conv = null, convSig = '', log = [], lastRequest = '', controller = null, selected = null, target = null;
  // The request and name survive a restart, because phones often close this app while the chat app is in front.
  let draft = { request: '', filter: '', name: '', reply: '', ...load(DRAFT) }, prompt = null;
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
  const currentProposal = () => conv?.proposal() || null;
  const saveDraft = () => { try { localStorage.setItem(DRAFT, JSON.stringify({ request: draft.request, filter: draft.filter, name: draft.name })); } catch { } };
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
    renderSpec(host, p);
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
  const scopeId = () => planScopes().some(s => s.id === prefs.scope) ? prefs.scope : 'all';
  function planSources(scope) {
    if (scope === 'none') return [];
    if (scope === 'docs') return docSources();
    if (scope === 'all') return sources();
    return A.codexSources(books().filter(b => b.id === scope), C);
  }
  function setPlanStatus(text, error = false) { const el = $('#planStatus'); if (el) { el.textContent = text; el.style.color = error ? '#a33' : ''; } }
  function setCreateStatus(text) { const el = $('#promptCreateStatus'); if (el) el.textContent = text; }

  const style = document.createElement('style');
  style.textContent = `#assistantColumn{flex:none;width:min(390px,45%);display:flex;flex-direction:column;min-height:0;background:#fcfbf8;border-right:1px solid var(--line);z-index:6}#assistantColumn[hidden],#assistantColumn [hidden]{display:none!important}
.assistantHead{display:flex;align-items:center;gap:8px;padding:12px 14px 4px}.assistantHead h2{flex:1;margin:0;font-size:19px}.assistantTabs{display:flex;gap:4px;padding:6px 14px 0;border-bottom:1px solid var(--line)}.assistantTabs button{flex:1;border:1px solid transparent;border-bottom:0;border-radius:10px 10px 0 0;padding:10px;background:#f2f0e9;color:#6d6a65}.assistantTabs button[aria-selected=true]{background:#fff;border-color:var(--line);color:#34312d;font-weight:650}
.assistantBody{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:12px 14px 24px}.assistantBody label{display:block;margin:0 0 12px}.assistantBody .field{display:block;width:100%;margin-top:5px}.assistantBody textarea.field{resize:vertical}.assistantBody .assistantCheck{display:flex;gap:8px;align-items:flex-start}.assistantButtons{display:grid;gap:8px;margin:0 0 10px}.assistantOptions{margin-top:14px;border-top:1px solid var(--line);padding-top:12px}.assistantOptions summary{cursor:pointer;margin-bottom:10px}
@media(max-width:760px){#assistantColumn{position:absolute;inset:0;width:100%;border:0}}`;
  document.head.append(style);
  // Typing, pasting and Escape in the column must not reach the canvas shortcuts behind it.
  const column = $('#assistantColumn');
  for (const type of ['keydown', 'keyup', 'copy', 'cut', 'paste']) column.addEventListener(type, e => { e.stopPropagation(); if (type === 'keydown' && e.key === 'Escape') { e.preventDefault(); close(); } });

  function close() {
    if (column.hidden) return false;
    controller?.abort(); column.hidden = true; column.innerHTML = '';
    return true;
  }

  function open() {
    const provider = prefs.provider in A.PROVIDERS ? prefs.provider : 'claude', here = app.board();
    target = here ? { id: here.id } : null;
    const tab = (value, label) => '<button type="button" role="tab" id="assistantTab-' + value + '" data-assistant-tab="' + value + '" aria-controls="' + (value === 'api' ? 'assistantApi' : 'assistantPlan') + '">' + label + '</button>';
    column.innerHTML =
      '<div class="assistantHead"><h2>Assistant</h2><button class="iconbtn" id="assistantClose" aria-label="Close assistant" title="Close">×</button></div>' +
      '<div class="assistantTabs" role="tablist" aria-label="Assistant">' + tab('api', 'API') + tab('plan', 'Prompts') + '</div>' +
      '<div class="assistantBody"><p class="pdfStat" id="assistantTarget" style="margin-top:0">New Board goes in: <strong>' + esc(here ? here.title || 'Untitled board' : 'Home') + '</strong></p>' +

      '<div id="assistantPlan" role="tabpanel" aria-labelledby="assistantTab-plan">' +
      '<label>What do you want done<textarea class="field" id="planRequest" rows="4" placeholder="A profile page for Kaladin, or every scene where he is angry."></textarea></label>' +
      '<div class="assistantButtons"><button class="outline" id="planCopy">Convert to prompt and copy to clipboard</button><button class="outline" id="planSave">Convert to prompt and save as .txt file</button></div>' +
      '<p class="pdfStat" id="planStatus" role="status"></p>' +
      '<label>Paste response below<textarea class="field" id="planReply" rows="6"></textarea></label>' +
      '<label>Board Name<input class="field" id="planName" maxlength="100" autocomplete="off"></label>' +
      '<div class="assistantButtons"><button class="primary" id="promptCreate">Create</button></div><p class="pdfStat" id="promptCreateStatus" role="alert" style="color:#a33"></p>' +
      '</div>' +

      '<div id="assistantApi" role="tabpanel" aria-labelledby="assistantTab-api">' +
      '<label>Assistant<select class="field" id="assistantProvider">' + Object.entries(A.PROVIDERS).map(([id, p]) => '<option value="' + id + '"' + (id === provider ? ' selected' : '') + '>' + esc(p.label) + '</option>').join('') + '</select></label>' +
      '<label>Model<select class="field" id="assistantModel">' + modelOptions(provider) + '</select></label>' +
      '<label>API key <a id="assistantKeyLink" target="_blank" rel="noopener noreferrer" href="' + esc(A.PROVIDERS[provider].keyUrl) + '">Get a key</a><input class="field" id="assistantKey" type="password" autocomplete="off" placeholder="' + esc(A.PROVIDERS[provider].keyHint) + '" value="' + esc(keyFor(provider)) + '"></label>' +
      '<label class="assistantCheck"><input type="checkbox" id="assistantRemember"' + (load(KEYS)[provider] ? ' checked' : '') + '><span>Remember this key on this device (never synced or backed up)</span></label>' +
      '<div id="assistantLog" class="assistantLog" style="max-height:30vh;overflow:auto;display:grid;gap:6px;margin:8px 0"></div>' +
      '<label>What should the Board show?<textarea class="field" id="assistantPrompt" rows="3" placeholder="A profile page for Kaladin, or every scene where he is angry in The Way of Kings."></textarea></label>' +
      '<div class="assistantButtons"><button class="outline" id="assistantSend">Send</button><button class="outline" id="assistantStop" hidden>Stop</button></div>' +
      '<div id="assistantProposal" hidden></div>' +
      '<div class="assistantButtons"><button class="primary" id="assistantCreate" disabled>Create board</button><button class="outline" id="assistantNew">Start over</button></div>' +
      '<div class="pdfNotice" id="assistantNotice"></div></div>' +

      '<details class="assistantOptions" id="assistantOptions"><summary><strong>Options</strong> <span class="pdfStat" id="assistantSummary"></span></summary>' +
      '<label>Search in<select class="field" id="planScope"></select></label>' +
      '<div id="planFilterOptions"><label>Only paragraphs that mention (recommended for whole books)<input class="field" id="planFilter" placeholder="Kaladin, Kal" autocomplete="off"></label>' +
      '<label class="assistantCheck"><input type="checkbox" id="planWhole" checked><span>Whole words only</span></label></div>' +
      '<label class="assistantCheck"><input type="checkbox" id="planWeb"' + (prefs.web === false ? '' : ' checked') + '><span>Let the AI use the web and its own knowledge (marked on each card)</span></label>' +
      '<label>Attach documents (.txt, .md)<input class="field" id="assistantFiles" type="file" multiple accept=".txt,.md,.markdown,text/plain,text/markdown"></label><p class="pdfStat" id="assistantSources"></p>' +
      '<label>About my books (optional)<input class="field" id="assistantContext" maxlength="' + A.CONTEXT_MAX + '" autocomplete="off" placeholder="For example: Brandon Sanderson\'s Cosmere novels" value="' + esc(prefs.context || '') + '"></label>' +
      '<p class="pdfStat">Leave blank and the assistant assumes nothing about your books. Anything you write here is sent with each request.</p></details></div>';
    column.hidden = false;

    const fillScopes = () => { $('#planScope').innerHTML = planScopes().map(s => '<option value="' + esc(s.id) + '">' + esc(s.title) + '</option>').join(''); $('#planScope').value = scopeId(); };
    const describe = () => {
      const b = books();
      $('#assistantSources').textContent = 'Available: ' + b.length + ' Codex book' + (b.length === 1 ? '' : 's') + (documents.length ? ' and ' + documents.map(d => d.name).join(', ') : '') + '.';
      $('#assistantSummary').textContent = '· ' + $('#planScope').selectedOptions[0].textContent + ' · web ' + ($('#planWeb').checked ? 'on' : 'off');
      $('#assistantNotice').textContent = 'Your request and the passages the assistant reads are sent to the provider you choose, using your key and billed to your account.' + ($('#planWeb').checked ? ' Web searches are billed by the provider on top of normal use.' : '') + ' Your workspace is never uploaded as a whole and nothing changes until you approve.';
    };
    const showTab = () => {
      for (const b of column.querySelectorAll('[data-assistant-tab]')) { const on = b.dataset.assistantTab === mode(); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
      $('#assistantPlan').hidden = $('#planFilterOptions').hidden = mode() !== 'plan'; $('#assistantApi').hidden = mode() !== 'api';
    };
    fillScopes(); describe(); showTab(); renderLog(); renderProposal(); syncButtons(!!controller);

    for (const b of column.querySelectorAll('[data-assistant-tab]')) {
      b.onclick = () => { prefs.mode = b.dataset.assistantTab; savePrefs(); showTab(); };
      b.onkeydown = e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const other = [...column.querySelectorAll('[data-assistant-tab]')].find(x => x !== b); other.click(); other.focus(); } };
    }
    for (const [id, key] of [['#planRequest', 'request'], ['#planFilter', 'filter'], ['#planReply', 'reply'], ['#planName', 'name']]) {
      $(id).value = draft[key];
      $(id).oninput = () => { draft[key] = $(id).value; if (key !== 'reply') saveDraft(); else { setCreateStatus(''); suggestName(); } };
    }
    suggestName();
    $('#planCopy').onclick = copy;
    $('#planSave').onclick = save;
    $('#promptCreate').onclick = createFromReply;

    $('#assistantProvider').onchange = () => {
      const p = $('#assistantProvider').value; prefs.provider = p; savePrefs();
      $('#assistantModel').innerHTML = modelOptions(p); $('#assistantKey').value = keyFor(p); $('#assistantKey').placeholder = A.PROVIDERS[p].keyHint;
      $('#assistantKeyLink').href = A.PROVIDERS[p].keyUrl; $('#assistantRemember').checked = !!load(KEYS)[p];
    };
    $('#assistantModel').onchange = () => { prefs.models = { ...(prefs.models || {}), [$('#assistantProvider').value]: $('#assistantModel').value }; savePrefs(); };
    $('#planWeb').onchange = () => { prefs.web = $('#planWeb').checked; savePrefs(); describe(); };
    $('#planScope').onchange = () => { prefs.scope = $('#planScope').value; savePrefs(); describe(); };
    $('#assistantContext').oninput = () => { prefs.context = $('#assistantContext').value; savePrefs(); };
    $('#assistantFiles').onchange = async () => {
      for (const file of [...$('#assistantFiles').files]) {
        if (file.size > 32 * 1024 * 1024) { alert(file.name + ' is larger than 32 MiB.'); continue; }
        documents = documents.filter(d => d.name !== file.name).concat({ name: file.name, text: await file.text() });
      }
      if ($('#planScope')) { fillScopes(); describe(); }
    };
    $('#assistantClose').onclick = close;
    $('#assistantNew').onclick = () => { controller?.abort(); selected = null; conv = null; convSig = ''; log = []; renderLog(); renderProposal(); syncButtons(false); };
    $('#assistantStop').onclick = () => controller?.abort();
    $('#assistantSend').onclick = send;
    $('#assistantPrompt').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } };
    $('#assistantCreate').onclick = create;
    (mode() === 'plan' ? $('#planRequest') : $('#assistantPrompt')).focus();
  }

  // Leaving Board Name empty uses the title the AI chose, shown as the placeholder.
  function suggestName() {
    let title = ''; try { title = String(A.parseReply(draft.reply).title || '').slice(0, 100); } catch { }
    $('#planName').placeholder = title || 'Leave blank to use the name in the response';
  }
  function convert() {
    const options = { web: $('#planWeb').checked, context: prefs.context || '', filter: $('#planFilter').value, whole: $('#planWhole').checked };
    // Copying and then saving the same request keeps one packet id, so a reply to either one is accepted.
    const sig = JSON.stringify([draft.request, scopeId(), options]);
    const pk = A.packet(planSources(scopeId()), draft.request, { ...options, ...(prompt?.sig === sig ? { id: prompt.manifest.id } : {}) });
    prompt = { sig, manifest: pk.manifest };
    localStorage.setItem(PACKET, JSON.stringify(pk.manifest));
    const n = pk.stats.paragraphs, long = pk.stats.tokens > 150000;
    return { ...pk, about: n ? ' It includes ' + n.toLocaleString() + ' paragraph' + (n === 1 ? '' : 's') + ' from your books, about ' + Math.round(pk.stats.chars / 5.7).toLocaleString() + ' words.' + (long ? ' That may be too long for one chat. Under Options, pick one book or list words the paragraphs must mention.' : '') : '' };
  }
  async function copy() {
    try {
      const { text, about } = convert();
      if (window.SilverlightClipboard && app.clipboard) {
        if (new TextEncoder().encode(text).length > 500 * 1024) throw Error('This prompt is too long for the phone clipboard. Use "save as .txt file" and attach the file in the chat app.' + about);
        await app.clipboard('write', null, null, text);
      } else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else throw Error('Clipboard access is unavailable. Use "save as .txt file" instead.');
      setPlanStatus('Copied. Paste it into a new chat in Claude or ChatGPT.' + about);
    } catch (e) { setPlanStatus(e.message, true); }
  }
  async function save() {
    try {
      const { id, text, about } = convert(), name = 'Archives prompt ' + id + '.txt', bytes = new TextEncoder().encode(text);
      try {
        if (window.ArcanumBackup || window.chrome?.webview) {
          const sink = await ArcanumBackupFiles.open({ name, mime: 'text/plain' });
          try { await sink.write(bytes); await sink.commit(await ArcanumPackage.hash(bytes)); } catch (e) { await sink.abort().catch(() => { }); throw e; }
        } else {
          const url = URL.createObjectURL(new Blob([bytes], { type: 'text/plain' })), link = document.createElement('a');
          link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
        }
      } catch (e) { throw Error('The file was not saved: ' + e.message); }
      setPlanStatus('Saved ' + name + '. Attach it to a new chat in Claude or ChatGPT.' + about);
    } catch (e) { setPlanStatus(e.message, true); }
  }

  // The nested Board card goes in the middle of what the person is looking at, moved clear of other cards.
  function spot(board) {
    const W = 100, H = 130, GAP = 24, cards = (board.cards || []).filter(c => !c.collectionId), box = c => ({ x: c.x || 0, y: c.y || 0, w: c.width || 240, h: c.height || 180 });
    const bottom = cards.length ? Math.max(...cards.map(c => box(c).y + box(c).h)) + GAP : 40, left = cards.length ? Math.min(...cards.map(c => box(c).x)) : 40;
    const canvas = $('#canvas'), r = app.board()?.id === board.id && canvas?.getBoundingClientRect();
    if (!r?.width) return { x: left, y: bottom };
    const v = app.view(), x0 = Math.round((r.width / 2 - v.x) / v.scale - W / 2), y0 = Math.round((r.height / 2 - v.y) / v.scale - H / 2);
    const free = (x, y) => cards.every(c => { const b = box(c); return x + W + GAP <= b.x || b.x + b.w + GAP <= x || y + H + GAP <= b.y || b.y + b.h + GAP <= y; });
    for (let ring = 0; ring < 12; ring++) for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) === ring && free(x0 + dx * (W + GAP), y0 + dy * (H + GAP))) return { x: x0 + dx * (W + GAP), y: y0 + dy * (H + GAP) };
    }
    return { x: left, y: bottom };
  }
  // Adds the new boards as one undoable step, inside the Board where Assistant was pressed, then opens the new Board.
  function addBoards(board, boards) {
    const parent = target && app.state().boards.find(b => b.id === target.id);
    if (target && !parent) throw Error('The Board you started from no longer exists. Open the Board you want and press Assistant there.');
    app.mutate(() => {
      app.state().boards.push(...boards);
      if (!parent) return;
      parent.cards.push({ id: crypto.randomUUID(), kind: 'nested', title: board.title, body: '', boardId: board.id, color: app.nestedColor(), sizeMode: 'manual', stickyLayoutVersion: 1, titlePosition: 'below', ...spot(parent), width: 100, height: 100 });
      parent.updated = Date.now();
    });
    close(); app.navigate(board.id);
    fetchImages(boards.map(b => b.id));
  }
  function buildSpec(spec, by, request, keep = () => true) {
    const legend = '<p><em>Made by ' + esc(by) + ' for: ' + esc(String(request).slice(0, 200)) + '</em></p><p><small>' + 'Each card is tagged with where it came from: ' + Object.values(B.SOURCES).map(s => esc(s.tag)).join(', ') + '.' + '</small></p>';
    return B.build(spec, { keep, headerHtml: legend, meta: { request: String(request).slice(0, 500) } });
  }
  function createFromReply() {
    try {
      if (!draft.reply.trim()) throw Error('Paste the response from Claude or ChatGPT first.');
      const manifest = prompt?.manifest || (load(PACKET).id ? load(PACKET) : null);
      if (!manifest) throw Error('Convert your request to a prompt first, then paste the response to that prompt.');
      const r = A.fromReply(A.parseReply(draft.reply), manifest, sources()), title = draft.name.trim() || r.proposal.title, by = 'your Claude or ChatGPT app';
      const notes = r.warnings || [...(r.unknown.length ? ['Skipped ' + r.unknown.length + ' ref' + (r.unknown.length === 1 ? '' : 's') + ' that were not in the prompt.'] : []), ...(r.missing.length ? ['Missing sources: ' + r.missing.join(', ') + '.'] : [])];
      if (r.proposal.kind === 'spec') { const { board, boards } = buildSpec({ ...r.proposal.spec, title }, by, manifest.request); addBoards(board, boards); }
      else { const board = A.board({ ...r.proposal, title }, by, manifest.request); addBoards(board, [board]); }
      draft = { request: '', filter: '', name: '', reply: '' }; saveDraft();
      if (notes.length) {
        app.modal('Board created, with some changes', '<p>These parts of the response were left out or changed:</p><ul id="assistantWarnings">' + notes.slice(0, 30).map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>' + (notes.length > 30 ? '<p>…and ' + (notes.length - 30) + ' more.</p>' : ''), '<button class="primary" id="cancel">OK</button>');
        $('#cancel').onclick = app.close;
      }
    } catch (e) { setCreateStatus(e.message); }
  }

  async function send() {
    const text = $('#assistantPrompt').value.trim();
    if (!text) return;
    const provider = $('#assistantProvider').value, model = $('#assistantModel').value, key = $('#assistantKey').value.trim();
    if (!key) { log.push({ role: 'error', text: 'Enter your ' + A.PROVIDERS[provider].label + ' API key first, or use the Prompts tab.' }); renderLog(); return; }
    sessionKeys[provider] = key;
    const stored = load(KEYS); if ($('#assistantRemember').checked) stored[provider] = key; else delete stored[provider]; localStorage.setItem(KEYS, JSON.stringify(stored));
    const sig = provider + '|' + model + '|' + key;
    if (!conv || convSig !== sig) { conv = A.conversation({ provider, model, key, getSources: () => planSources(scopeId()), getContext: () => prefs.context || '', getWeb: () => prefs.web !== false, onStep: s => { const t = stepText(s); if (t) { log.push({ role: 'step', text: t }); renderLog(); } } }); convSig = sig; }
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
    if (!B.review(p.spec).some(i => selected?.keep.has(i.key))) { alert('Select at least one card.'); return; }
    const { board, boards } = buildSpec(p.spec, A.PROVIDERS[conv.provider]?.label || 'the assistant', lastRequest, k => selected.keep.has(k));
    try { addBoards(board, boards); } catch (e) { alert(e.message); }
  }

  return { open, close };
};
