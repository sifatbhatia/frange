# Building Interfrange on another platform

The bridge, its HTTP surface and the design rules are the same everywhere. A new platform only needs a
front end. The Windows app (`apps/windows`) is the reference; read it next to this page.

## 1. Talk only to the bridge

Auth: `Authorization: Bearer <token>` (token in `~/.hermes-companion/bridge.json`; QR/`#pair=` link for phones).
Never speak the Hermes gateway protocol from a client.

| Call | Use |
|---|---|
| `GET /health` | open; `gateway:true` means the bridge is attached to Hermes |
| `GET /api/sessions?limit&cursor&query` | live + stored conversations, newest first, paged |
| `POST /api/threads/open {sessionId}` | resume a conversation, returns `threadId`, `messages`, `info` |
| `GET/POST /api/threads/model` | model options for a thread, switch it (works before the first message) |
| `POST /copilotkit/agent/hermes/run` | one turn. Body is AG-UI `RunAgentInput`; the answer is an SSE stream |
| `POST /api/threads/steer {threadId,text}` | add text to the reply that is running (does not interrupt) |
| `POST /api/threads/interrupt {threadId}` | stop the running reply |
| `POST /api/sessions/delete {sessionId}` | permanently delete a conversation (a Hermes session id or an agent threadId; `400` for bot chats, `409` while a reply is running) |
| `POST /api/prompts/respond` | answer an approval or a question |
| `POST /api/uploads {name,mimeType,base64}` | stage a file, then send `upload:<id>` in the message |
| `GET /api/media/<id>` | file behind a `frange-media:<id>` link (assistant `MEDIA:<path>` tags are rewritten to these; `Range: bytes=a-b` → 206) |
| `GET /api/bots`, `POST /api/bots/open {profile}` | Bot Mode roster and each bot's permanent chat |
| `POST /api/rpc {method,params,threadId?}` | any gateway method (`complete.slash`, `slash.exec`, `cron.manage`, `skills.manage`) |

## 2. Turn the event stream into a transcript

Handle these AG-UI events (see `ChatViewModel.Handle`): `TEXT_MESSAGE_START/CONTENT`,
`REASONING_MESSAGE_START/CONTENT/END`, `TOOL_CALL_START/ARGS/END/RESULT`, `ACTIVITY_SNAPSHOT`
(`open-generative-ui`), `CUSTOM hermes.request.settled`, `RUN_ERROR`. Tool calls named `hermes_prompt_*` are
approvals/questions: show them inline and answer through `/api/prompts/respond`.

Behaviour to copy:

- Fold thinking and tool calls into one quiet "Worked for N seconds" line; drop the fold if it is empty.
- A "Working..." line from the moment Send is pressed (no dead air).
- Enter while running steers; Enter again within a few seconds redirects (stop, then send as a new message).
- Keep the transcript to the last ~200 items on open; a bot's permanent chat can run to thousands.
- Rebuild lists by diffing, never clear-and-refill.
- Strip the `[Companion app]...` note and the `--- Attached Context ---` block from displayed history; show
  attachments as chips (`HistoryBuilder`).
- Generated cards run in an isolated web view that may only: send a prompt, open an https link, report its height,
  and report that a script failed. Build the page exactly like the other clients (`CardDocument.cs` is the reference):
  the same CSP meta tag, the `--frange-*` theme variables, the import map, jsFunctions then jsExpressions each sorted
  by key, every expression wrapped so a throw reaches `window.__frangeCardError`, and `sendPrompt`/`openLink` that act
  only after a tap. Card states: `building` (placeholder), `ready` (the page), `error` (one sentence). A `cardError`
  message shows the fixed line "This card ran into a script error, so it may be incomplete." and never the page's text.
- Friendly errors: 401 returns to pairing, an unreachable bridge says so and what to do.

## 3. Bot Mode rules (Hermes-owned, not up for debate)

A bot is a Hermes profile. Its one chat is the session titled exactly "Bot Chat" in that profile. Resolve it by
title every time (`session.resume {title}`); never store a session id as its identity, never pick "most recent".

## 4. Look and feel

Calm, text-first, warm ink on charcoal, hairlines instead of boxes, one soft sky-blue accent for things you can
press. Not a chat-app clone: no bubbles (your lines start with a blue `›`), no filled selection pills, no round
send button, no big question on the empty screen (the date and the name).

| Token | Value | Token | Value |
|---|---|---|---|
| canvas | `#121110` | text | `#D6D3C8` |
| bg | `#1A1918` | textBright | `#EFEBDF` |
| sidebar | `#161514` | textDim | `#9A978D` |
| raised | `#232220` | textFaint | `#6E6C65` |
| border | `#302E2B` | accent / link | `#8DB8E8` |
| borderStrong | `#413F3A` | error | `#E07B6A` |

Monospace (`Cascadia Mono`) for labels, dates, key hints and the prompt marker. Brand vectors are in `brand/`
(emblem, app icon, mono variants, outlined wordmark, lockup); `scripts/make-icons.cjs` shows every size needed.

## 5. Motion and sound

Hover/press ease over 150ms; menus grow from their trigger; the only loop is the pulsing "Working...". Respect the
OS "reduce motion" setting. Three quiet sounds in `apps/windows/Assets/Sounds` (send, done when unfocused,
attention), played at 30% volume, with an on/off switch in Settings.

## 6. Checklist for a new platform

1. Pair (address + token, QR on phones), store the token in the platform's secret store.
2. Sidebar: bots, then conversations by day with search and paging.
3. Chat: the events above, markdown, copy, folds, attachments (picker, paste, drop), steer/redirect, stop.
4. Slash commands via `complete.slash` / `slash.exec`.
5. Model picker; settings (connection, sounds, jobs, skills).
6. Release build, unit tests for history parsing, a UI smoke test, a signed installer.
