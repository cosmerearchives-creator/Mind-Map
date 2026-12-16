# Find to Board

Home → **Find to Board** turns every passage that mentions a word into a cited Sticky on a new Board. In the Codex library search, **Make board from all matches** does the same for the current query and scope.

- **Find**: one word or phrase, or several alternatives separated by commas (`Hoid, Wit, Cephandrius`). The Codex search syntax applies: `"quoted phrase"` ignores punctuation, `Hoid*` also finds Hoids and Hoid's, `-word-` requires a word boundary. **Whole words only** (on by default from Home) keeps `is` from matching `This`.
- **Search in**: all Codex books, a library layer, one Codex book, the current chapter (from Codex search), a `.txt`/`.md` file on the device, or pasted text.
- The Board gets a summary Sticky, a heading Sticky per chapter, then one Sticky per paragraph (very long paragraphs are trimmed to the surrounding sentences). Every mention is bold. Codex passages carry the standard Codex citation, so **Go to source** opens the exact word in the reader.
- At most 400 passage Stickies go on one Board; the dialog says when a search has more.
- Preview shows counts and the first passages without changing the workspace. Create is one undoable change and saves and syncs like any other new Board.

Searching runs entirely on the device. No text is uploaded and no account or AI key is needed.

The pure builder (`find-board-core.js`, `SilverlightFindBoard.build(sources, query, options)`) takes plain `{label, text}` sources and returns a ready Board, so other tools, including a future assistant, can reuse it.

Validation: `tests/find-board.cjs` (terms, whole words, phrases, paragraph grouping, inert HTML, Codex citations resolving to their source, card limit) and `tests/find-board-ui.cjs` (Home and Codex search entry points, Go to source, pasted text, reload persistence, no network requests).
