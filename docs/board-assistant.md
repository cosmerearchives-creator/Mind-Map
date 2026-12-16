# Board assistant

Home or a Board toolbar → **Assistant** opens a chat panel. Ask in plain words, for example "make a board of every scene where Kaladin is angry in The Way of Kings, grouped by chapter", and the assistant proposes a Board for you to review.

## Choose your assistant

- **Claude (Anthropic)**: Claude Opus 5.5 (default), Sonnet 5.5 or Haiku 5.5. Key from https://console.anthropic.com/settings/keys.
- **ChatGPT (OpenAI)**: GPT-5 or GPT-5 mini. Key from https://platform.openai.com/api-keys.

Each person uses their own key and is billed by their provider. Keys stay in memory for the session unless **Remember this key on this device** is checked, which stores it in this device's local storage only. Keys are never written to the workspace, backups, `.arcanum` packages or Google Drive sync. The chosen provider and model are remembered per device.

## What the assistant can do

It cannot change the workspace. It has four tools that run locally:

- `list_sources`: Codex books with their chapters, plus documents attached in the panel (`.txt`, `.md`).
- `search_text`: the Find to Board search (comma-separated alternatives, `"phrases"`, `word*`, whole words) returning matching paragraphs with refs.
- `read_chapter`: consecutive paragraphs with refs, for context or passages no keyword captures.
- `propose_board`: title, summary and sections of refs with optional notes. Unknown refs are rejected, so every card quotes real text.

Only what the assistant asks to search or read is sent to the provider, at most 60 results and 600 characters per paragraph per call. The panel shows each step. The proposal lists every passage with a checkbox; **Create board** makes one undoable new Board with the checked passages. Codex passages keep their citation and **Go to source**. Follow-up messages ("leave out the interludes") refine the same proposal; **New chat** starts over.

Requests go straight from the app to `api.anthropic.com` or `api.openai.com`; there is no Archives server in between. Claude requests use the `anthropic-dangerous-direct-browser-access` header that direct browser use requires, refusal fallbacks on Opus/Sonnet 5.5, and medium effort.

## Adding a provider

Add an entry to `PROVIDERS` and an adapter with `start`, `user`, `send` and `results` in `assistant-core.js`. The adapter keeps that provider's own message format so replies go back unchanged.

Validation: `tests/assistant-core.cjs` (tools, ref validation, cited Board, both providers' tool loops against mocked endpoints, request headers, errors and refusals) and `tests/assistant-ui.cjs` (panel with mocked Claude and ChatGPT endpoints, key handling, review and uncheck, Board creation, keys absent from IndexedDB).
