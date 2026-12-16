/* Board assistant panel. Bring your own Claude or ChatGPT key; the assistant reads your Codex books and attached
   documents through local tools and proposes a Board that you review before anything is created. */
window.installAssistant = function (app) {
  'use strict';
  const A = ArcanumAssistant, L = SilverlightCodexLibrary, C = SilverlightCodex, esc = app.esc;
  const read = b => SilverlightAssets.inspectBoard(b);
  const PREFS = 'arcanum-assistant', KEYS = 'arcanum-assistant-keys';
  const load = name => { try { return JSON.parse(localStorage.getItem(name) || '{}') || {}; } catch { return {}; } };
  const prefs = load(PREFS), sessionKeys = {};
  let documents = [], conv = null, convSig = '', log = [], lastRequest = '', controller = null, selected = null;

  function books() {
    const boards = app.state().boards;
    return L.books(boards).sort((a, b) => a.title.localeCompare(b.title)).map(book => {
      const data = read(book), ids = (data.cards || []).filter(c => c.codexEntryLink).map(c => c.boardId);
      const chapters = L.chapterBoards(boards, { kind: 'book', id: book.id }).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)).map(read);
      return { id: book.id, title: book.title, author: data.codexBook?.book?.author || '', chapters };
    });
  }
  function sources() {
    return [...A.codexSources(books(), C), ...documents.flatMap((d, i) => A.documentSources(d.name, d.text, C, i + 1))];
  }
  const keyFor = p => sessionKeys[p] || load(KEYS)[p] || '';
  function savePrefs() { localStorage.setItem(PREFS, JSON.stringify(prefs)); }

  function stepText(s) {
    if (s.kind === 'tool' && s.name === 'search_text') return 'Searching for ' + (s.input?.query || '') + '…';
    if (s.kind === 'tool' && s.name === 'read_chapter') return 'Reading ' + (s.input?.source_id || '') + ' from ¶' + (s.input?.from_paragraph || 1) + '…';
    if (s.kind === 'tool' && s.name === 'list_sources') return 'Looking at your books and documents…';
    if (s.kind === 'tool' && s.name === 'propose_board') return 'Preparing a Board proposal…';
    if (s.kind === 'result' && s.name === 'search_text') return s.output.total + ' matching paragraph' + (s.output.total === 1 ? '' : 's') + '.';
    if (s.kind === 'note') return s.text;
    return '';
  }
  function renderLog() {
    const host = document.querySelector('#assistantLog'); if (!host) return;
    const style = { user: 'font-weight:600', assistant: '', step: 'color:#6b6577;font-size:13px', error: 'color:#a33' };
    host.innerHTML = log.map(m => '<div class="assistantMsg assistant-' + m.role + '" style="' + (style[m.role] || '') + '">' + (m.role === 'step' ? '<em>' + esc(m.text) + '</em>' : esc(m.text).replace(/\n/g, '<br>')) + '</div>').join('');
    host.scrollTop = host.scrollHeight;
  }
  function renderProposal() {
    const host = document.querySelector('#assistantProposal'), p = conv?.proposal();
    if (!host) return;
    if (!p) { host.hidden = true; host.innerHTML = ''; return; }
    if (!selected || selected.proposal !== p) selected = { proposal: p, keep: new Set(p.sections.flatMap((s, i) => s.items.map((_, j) => i + ':' + j))) };
    host.hidden = false;
    host.innerHTML = '<h3>' + esc(p.title) + '</h3>' + (p.summary ? '<p>' + esc(p.summary) + '</p>' : '') +
      p.sections.map((s, i) => '<details open><summary><strong>' + esc(s.label) + '</strong> · ' + s.items.length + '</summary>' +
        s.items.map((it, j) => '<label class="pdfPage" style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" data-assistant-item="' + i + ':' + j + '"' + (selected.keep.has(i + ':' + j) ? ' checked' : '') + '><span>' + (it.note ? '<strong>' + esc(it.note) + '</strong><br>' : '') + esc(it.text.slice(it.passage.start, Math.min(it.passage.end, it.passage.start + 280))) + (it.passage.end - it.passage.start > 280 ? '…' : '') + '<br><small>' + esc(it.label) + ' · ¶' + it.paragraph + '</small></span></label>').join('') + '</details>').join('') +
      '<p class="pdfStat">Nothing is created until you press Create board. Uncheck passages you don\'t want.</p>';
    host.querySelectorAll('[data-assistant-item]').forEach(box => box.onchange = () => { box.checked ? selected.keep.add(box.dataset.assistantItem) : selected.keep.delete(box.dataset.assistantItem); });
  }
  function syncButtons(busy) {
    const send = document.querySelector('#assistantSend'), stop = document.querySelector('#assistantStop'), create = document.querySelector('#assistantCreate');
    if (send) send.disabled = busy; if (stop) stop.hidden = !busy; if (create) create.disabled = busy || !conv?.proposal();
  }
  function modelOptions(provider) {
    const chosen = prefs.models?.[provider] || A.PROVIDERS[provider].models[0][0];
    return A.PROVIDERS[provider].models.map(([id, label]) => '<option value="' + esc(id) + '"' + (id === chosen ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
  }

  function open() {
    const provider = prefs.provider in A.PROVIDERS ? prefs.provider : 'claude';
    app.modal('Board assistant',
      '<div class="assistantPanel"><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
      '<label>Assistant<select class="field" id="assistantProvider">' + Object.entries(A.PROVIDERS).map(([id, p]) => '<option value="' + id + '"' + (id === provider ? ' selected' : '') + '>' + esc(p.label) + '</option>').join('') + '</select></label>' +
      '<label>Model<select class="field" id="assistantModel">' + modelOptions(provider) + '</select></label></div>' +
      '<label>API key <a id="assistantKeyLink" target="_blank" rel="noopener noreferrer" href="' + esc(A.PROVIDERS[provider].keyUrl) + '">Get a key</a><input class="field" id="assistantKey" type="password" autocomplete="off" placeholder="' + esc(A.PROVIDERS[provider].keyHint) + '" value="' + esc(keyFor(provider)) + '"></label>' +
      '<label style="display:block;margin:4px 0 10px"><input type="checkbox" id="assistantRemember"' + (load(KEYS)[provider] ? ' checked' : '') + '> Remember this key on this device (never synced or backed up)</label>' +
      '<label>Attach documents (.txt, .md)<input class="field" id="assistantFiles" type="file" multiple accept=".txt,.md,.markdown,text/plain,text/markdown"></label><p class="pdfStat" id="assistantSources"></p>' +
      '<div id="assistantLog" class="assistantLog" style="max-height:30vh;overflow:auto;display:grid;gap:6px;margin:8px 0"></div>' +
      '<label>What should the Board show?<textarea class="field" id="assistantPrompt" rows="3" placeholder="Make a board of every scene where Kaladin is angry in The Way of Kings, grouped by chapter."></textarea></label>' +
      '<div class="pdfNotice">Your request and the passages the assistant reads are sent to the provider you choose, using your key and billed to your account. Your workspace is never uploaded as a whole and nothing changes until you approve.</div>' +
      '<div id="assistantProposal" hidden></div></div>',
      '<button class="outline" id="assistantClose">Close</button><button class="outline" id="assistantNew">New chat</button><button class="outline" id="assistantStop" hidden>Stop</button><button class="outline" id="assistantSend">Send</button><button class="primary" id="assistantCreate" disabled>Create board</button>');
    const $ = s => document.querySelector(s);
    const describeSources = () => { const b = books(); $('#assistantSources').textContent = 'The assistant can search ' + b.length + ' Codex book' + (b.length === 1 ? '' : 's') + (documents.length ? ' and ' + documents.map(d => d.name).join(', ') : '') + '.'; };
    describeSources(); renderLog(); renderProposal(); syncButtons(false);
    $('#assistantProvider').onchange = () => {
      const p = $('#assistantProvider').value; prefs.provider = p; savePrefs();
      $('#assistantModel').innerHTML = modelOptions(p); $('#assistantKey').value = keyFor(p); $('#assistantKey').placeholder = A.PROVIDERS[p].keyHint;
      $('#assistantKeyLink').href = A.PROVIDERS[p].keyUrl; $('#assistantRemember').checked = !!load(KEYS)[p];
    };
    $('#assistantModel').onchange = () => { prefs.models = { ...(prefs.models || {}), [$('#assistantProvider').value]: $('#assistantModel').value }; savePrefs(); };
    $('#assistantFiles').onchange = async () => {
      for (const file of $('#assistantFiles').files) {
        if (file.size > 32 * 1024 * 1024) { alert(file.name + ' is larger than 32 MiB.'); continue; }
        documents = documents.filter(d => d.name !== file.name).concat({ name: file.name, text: await file.text() });
      }
      describeSources();
    };
    $('#assistantClose').onclick = () => { controller?.abort(); app.close(); };
    $('#assistantNew').onclick = () => { controller?.abort(); conv = null; convSig = ''; log = []; selected = null; renderLog(); renderProposal(); syncButtons(false); };
    $('#assistantStop').onclick = () => controller?.abort();
    $('#assistantSend').onclick = send;
    $('#assistantPrompt').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } };
    $('#assistantCreate').onclick = create;
    $('#assistantPrompt').focus();
  }

  async function send() {
    const $ = s => document.querySelector(s), text = $('#assistantPrompt').value.trim();
    if (!text) return;
    const provider = $('#assistantProvider').value, model = $('#assistantModel').value, key = $('#assistantKey').value.trim();
    if (!key) { log.push({ role: 'error', text: 'Enter your ' + A.PROVIDERS[provider].label + ' API key first.' }); renderLog(); return; }
    sessionKeys[provider] = key;
    const stored = load(KEYS); if ($('#assistantRemember').checked) stored[provider] = key; else delete stored[provider]; localStorage.setItem(KEYS, JSON.stringify(stored));
    const sig = provider + '|' + model + '|' + key;
    if (!conv || convSig !== sig) { conv = A.conversation({ provider, model, key, getSources: sources, onStep: s => { const t = stepText(s); if (t) { log.push({ role: 'step', text: t }); renderLog(); } } }); convSig = sig; }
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

  function create() {
    const p = conv?.proposal(); if (!p) return;
    const sections = p.sections.map((s, i) => ({ ...s, items: s.items.filter((_, j) => selected?.keep.has(i + ':' + j)) })).filter(s => s.items.length);
    const count = sections.reduce((n, s) => n + s.items.length, 0);
    if (!count) { alert('Select at least one passage.'); return; }
    const board = A.board({ ...p, sections, count }, conv.provider, lastRequest);
    app.mutate(() => app.state().boards.push(board));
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
