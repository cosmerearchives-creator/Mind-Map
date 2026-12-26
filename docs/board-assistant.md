# Board assistant

Home or a Board toolbar → **Assistant** opens a column on the left (full width on phones) with two tabs, **API** and **Prompts**. The new Board is nested in the Board where you pressed Assistant, shown at the top of the column. Pressed on Home, it becomes a Board on Home.

## Prompts tab (default, no API key)

This uses the Claude or ChatGPT plan you already pay for:

1. **What do you want done**: describe the Board.
2. **Convert to prompt and copy to clipboard**, or **Convert to prompt and save as .txt file** when it is too long for the clipboard (the phone limit is 500 KB). Paste or attach it in a new chat. Plain text is used because both chat apps and the Android and Windows file pickers accept it. Doing both for the same request gives the same prompt.
3. **Paste response below**: paste the whole reply.
4. **Board Name**: leave blank to use the name in the response.
5. **Create** makes the Board as one undoable step and opens it. Anything left out of the response is listed.

**Options** (shared by both tabs) holds the search scope, a word filter and whole words (Prompts only), web and AI knowledge, attached documents and "About my books". Scope, web and the book description are remembered per device.

The prompt holds instructions, the request and numbered paragraphs (`[S1-12]`). The chat app replies with a JSON block of cards and refs. The app fills in quotes and citations from the refs, so the reply can't invent quotes. Refs that weren't in the prompt are skipped and reported. The latest prompt's index (not its text) and the typed request and name are kept on the device, so a reply can be pasted after restarting the app. Attached documents must be attached again after a restart.

## API tab

The assistant runs inside the app with your API key and proposes a Board to review before you press **Create board**. API usage is billed separately from Claude Pro/Max and ChatGPT Plus plans.

## Choose your assistant (API tab)

- **Claude (Anthropic)**: Claude Opus 5.5 (default), Sonnet 5.5 or Haiku 5.5. Key from https://console.anthropic.com/settings/keys.
- **ChatGPT (OpenAI)**: GPT-5 or GPT-5 mini. Key from https://platform.openai.com/api-keys.

Each person uses their own key and is billed by their provider. Keys stay in memory for the session unless **Remember this key on this device** is checked, which stores it in this device's local storage only. Keys are never written to the workspace, backups, `.arcanum` packages or Google Drive sync. The chosen provider and model are remembered per device.

## What the assistant can do

It cannot change the workspace. It has four tools that run locally:

- `list_sources`: Codex books with their chapters, plus documents attached in the panel (`.txt`, `.md`).
- `search_text`: the Find to Board search (comma-separated alternatives, `"phrases"`, `word*`, whole words) returning matching paragraphs with refs.
- `read_chapter`: consecutive paragraphs with refs, for context or passages no keyword captures.
- `propose_board`: title, summary and sections of refs with optional notes. Unknown refs are rejected, so every card quotes real text.

Only what the assistant asks to search or read is sent to the provider, at most 60 results and 600 characters per paragraph per call. The panel shows each step. The proposal lists every passage with a checkbox; **Create board** makes one undoable new Board with the checked passages. Codex passages keep their citation and **Go to source**. Follow-up messages ("leave out the interludes") refine the same proposal; **Start over** clears the conversation.

Requests go straight from the app to `api.anthropic.com` or `api.openai.com`; there is no Archives server in between. Claude requests use the `anthropic-dangerous-direct-browser-access` header that direct browser use requires, refusal fallbacks on Opus/Sonnet 5.5, and medium effort.

## Adding a provider

Add an entry to `PROVIDERS` and an adapter with `start`, `user`, `send` and `results` in `assistant-core.js`. The adapter keeps that provider's own message format so replies go back unchanged.

Validation: `tests/assistant-core.cjs` (request packet and reply import, tools, ref validation, cited Board, both providers' tool loops against mocked endpoints, request headers, errors and refusals) and `tests/assistant-ui.cjs` (Prompts tab: copy, save, paste response, name, create inside the current Board, undo, phone width; API tab with mocked Claude and ChatGPT endpoints, key handling, review and uncheck, Board creation, keys absent from IndexedDB).
