/* Find to Board dialog. Searches Codex books or a text file on this device and creates one new Board. Nothing leaves the device. */
window.installFindBoard = function (app) {
  'use strict';
  const F = SilverlightFindBoard, L = SilverlightCodexLibrary, C = SilverlightCodex, esc = app.esc;
  const read = b => SilverlightAssets.inspectBoard(b), info = b => SilverlightAssets.boardInfo(b);
  let run = 0;
  function scopes() {
    const boards = app.state().boards, out = [];
    const books = L.books(boards).sort((a, b) => a.title.localeCompare(b.title));
    if (books.length) out.push({ kind: 'all', id: '', title: 'All Codex books (' + books.length + ')' });
    for (const n of L.catalog(boards)) out.push({ kind: 'layer', id: n.id, title: n.label + ' · ' + n.title });
    for (const b of books) out.push({ kind: 'book', id: b.id, title: 'Codex · ' + b.title });
    out.push({ kind: 'file', id: '', title: 'A text or Markdown file on this device…' });
    out.push({ kind: 'paste', id: '', title: 'Text I paste here' });
    return out;
  }
  function chapters(scope) {
    const boards = app.state().boards;
    if (scope.kind === 'chapter') return boards.filter(b => b.id === scope.id && info(b).codexRole === 'entry');
    const books = scope.kind === 'all' ? L.books(boards) : scope.kind === 'book' ? boards.filter(b => b.id === scope.id) : L.scopeBooks(boards, scope);
    const out = [];
    for (const book of [...books].sort((a, b) => a.title.localeCompare(b.title))) {
      const ids = (read(book).cards || []).filter(c => c.codexEntryLink).map(c => c.boardId);
      out.push(...L.chapterBoards(boards, { kind: 'book', id: book.id }).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)));
    }
    return out;
  }
  async function sources(scope, file, pasted) {
    if (scope.kind === 'file') {
      if (!file) throw Error('Choose a .txt or .md file.');
      if (file.size > 32 * 1024 * 1024) throw Error('Choose a file of 32 MiB or less.');
      return F.textSources(file.name, await file.text(), C);
    }
    if (scope.kind === 'paste') {
      if (!pasted.trim()) throw Error('Paste the text to search.');
      return F.textSources('Pasted text', pasted, C);
    }
    const list = chapters(scope);
    if (!list.length) throw Error('No Codex chapters are in that selection.');
    return list.map(ref => F.codexSource(read(ref), C));
  }
  function open(preset = {}) {
    const available = scopes();
    if (preset.scope && !available.some(s => s.kind === preset.scope.kind && s.id === preset.scope.id)) available.unshift({ ...preset.scope });
    const picked = preset.scope ? available.findIndex(s => s.kind === preset.scope.kind && s.id === preset.scope.id) : 0;
    const token = ++run;
    app.modal('Find to Board',
      '<form id="findBoardForm"><p>Every passage that mentions your word becomes a cited Sticky on a new Board. Searching stays on this device.</p>' +
      '<label>Find<input class="field" id="findBoardQuery" maxlength="500" autocomplete="off" placeholder="Hoid, Wit, Cephandrius" value="' + esc(preset.query || '') + '"></label>' +
      '<p class="pdfStat">Separate alternative names with commas. Use "quotation marks" for a phrase, and * for any ending (Hoid* also finds Hoids).</p>' +
      '<label>Search in<select class="field" id="findBoardScope">' + available.map((s, i) => '<option value="' + i + '"' + (i === picked ? ' selected' : '') + '>' + esc(s.title) + '</option>').join('') + '</select></label>' +
      '<label id="findBoardFileRow" hidden>File<input class="field" id="findBoardFile" type="file" accept=".txt,.md,.markdown,text/plain,text/markdown"></label>' +
      '<label id="findBoardPasteRow" hidden>Text<textarea class="field" id="findBoardPaste" rows="6" placeholder="Paste a chapter, article or notes"></textarea></label>' +
      '<div style="display:flex;gap:18px;flex-wrap:wrap;margin:8px 0"><label><input type="checkbox" id="findBoardWhole"' + (preset.whole === false ? '' : ' checked') + '> Whole words only</label> ' +
      '<label><input type="checkbox" id="findBoardCase"' + (preset.matchCase ? ' checked' : '') + '> Match case</label></div>' +
      '<label>Board name<input class="field" id="findBoardTitle" maxlength="100" placeholder="Mentions of …"></label></form>' +
      '<p id="findBoardStatus" role="status"></p><div id="findBoardPreview" class="pdfPreview"></div>',
      '<button class="outline" id="findBoardCancel">Cancel</button><button class="outline" id="findBoardCount">Preview</button><button class="primary" id="findBoardCreate">Create board</button>');
    const $ = s => document.querySelector(s), status = $('#findBoardStatus');
    const scopeOf = () => available[Number($('#findBoardScope').value)];
    const sync = () => { const k = scopeOf().kind; $('#findBoardFileRow').hidden = k !== 'file'; $('#findBoardPasteRow').hidden = k !== 'paste' };
    $('#findBoardScope').onchange = sync; sync();
    $('#findBoardCancel').onclick = () => { run++; app.close() };
    let busy = false;
    async function plan() {
      const scope = scopeOf(), query = $('#findBoardQuery').value.trim();
      F.terms(query);
      status.textContent = 'Searching…';
      await new Promise(r => setTimeout(r, 0));
      const list = await sources(scope, $('#findBoardFile').files[0], $('#findBoardPaste').value);
      if (token !== run) return null;
      const scopeTitle = scope.kind === 'file' ? $('#findBoardFile').files[0].name : scope.kind === 'paste' ? 'Pasted text' : scope.title.replace(/^Codex · /, '');
      return F.build(list, query, { matchCase: $('#findBoardCase').checked, whole: $('#findBoardWhole').checked, title: $('#findBoardTitle').value.trim(), scopeTitle });
    }
    function describe(r) {
      return r.total ? r.total + ' passage' + (r.total === 1 ? '' : 's') + ' with ' + r.mentions + ' mention' + (r.mentions === 1 ? '' : 's') + ' in ' + r.sources + ' section' + (r.sources === 1 ? '' : 's') + '.' + (r.truncated ? ' Only the first ' + r.added + ' fit on one Board; narrow the search to see the rest.' : '') : 'No matches. Check the spelling, or turn off Whole words only.';
    }
    async function act(create) {
      if (busy) return; busy = true;
      $('#findBoardCreate').disabled = $('#findBoardCount').disabled = true;
      try {
        const r = await plan();
        if (!r) return;
        status.textContent = describe(r);
        if (!create) {
          $('#findBoardPreview').innerHTML = r.board.cards.filter(c => c.body.includes(' · ¶')).slice(0, 8).map(c => '<div class="pdfPage">' + app.html(c.body) + '</div>').join('');
          return;
        }
        if (!r.total) return;
        app.mutate(() => app.state().boards.push(r.board));
        run++; app.close(); app.navigate(r.board.id);
      } catch (e) { if (status.isConnected) status.textContent = e.message }
      finally { busy = false; if ($('#findBoardCreate')) $('#findBoardCreate').disabled = $('#findBoardCount').disabled = false }
    }
    $('#findBoardCount').onclick = () => act(false);
    $('#findBoardCreate').onclick = () => act(true);
    $('#findBoardForm').onsubmit = e => { e.preventDefault(); act(false) };
    $('#findBoardQuery').focus();
  }
  function decorate() {
    const head = document.querySelector('.libraryHead');
    if (head && !head.querySelector('#findBoard')) {
      const b = document.createElement('button');
      b.id = 'findBoard'; b.className = 'outline'; b.textContent = 'Find to Board';
      b.title = 'Make a Board from every passage that mentions a word';
      b.onclick = () => open();
      head.insertBefore(b, head.querySelector('#newBoard') || null);
    }
  }
  return { open, decorate, sources, chapters };
};
