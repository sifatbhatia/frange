# Interfrange for the web

The browser-native Interfrange client: a Vite/React single-page app that talks directly to
your Hermes bridge. There is no server-side proxy of any kind — the page you serve is static,
and every authenticated call goes straight from your tab to the bridge address you pair with.

## Setup

```sh
npm ci             # inside apps/web, Node 22.12+ with its standalone lockfile
npm run build      # strict typecheck + vite build → dist/
npx playwright-core install chromium
npm test           # headless, local fixtures only; no live pairing or agent
npm run preview    # serves dist on http://127.0.0.1:4173
```

From the repository root, `npm run build:web` builds and `npm run web` starts the preview.
Serve `dist/` or the extracted release ZIP at the root of a trusted static origin.
Do not open `index.html` as a local file. An HTTPS page may block an HTTP bridge.
Pairing asks for the bridge address and the bridge token — the same values the mobile and
desktop apps use.

## Token, draft and note semantics

- **The bridge token lives in memory only.** It is never written to storage, never put in a
  URL, never logged. Closing or reloading the tab ends the pairing; there is no "stay signed
  in". Disconnect throws it away explicitly.
- **Drafts are session-scoped.** Unsent composer text is kept in `sessionStorage`, keyed by
  bridge origin + conversation, so it survives navigation inside the tab but not closing it,
  and never leaks across conversations or bridges. When storage is unavailable (private
  modes) drafts degrade to in-memory only.
- **New conversations** generate their own client thread id (`c-…`) up front — the literal
  `new` is never sent to the bridge — and the draft scope migrates to that id once the first
  run is accepted, so the next new chat always starts clean.
- **Notes** in the Activity rail are session-scoped the same way, per conversation, and can
  be exported as `.md`. Nothing is uploaded anywhere.

## Reliability rules the UI enforces

- A message is never resent automatically. If a send fails before acceptance, the draft is
  handed back (unless you typed something newer) with an explicit "may not have been sent"
  warning — the UI never claims the gateway definitely did or didn't receive it.
- If the event stream drops after acceptance, the turn is recovered read-only: live status
  polls until the run is confirmed finished, then one full history reload. Cached fallback
  reads are never treated as live evidence of anything.
- Interrupts are confirmed: Stop waits for the bridge ack and an explicit `running: false`
  readback before anything local is torn down, and late stream events after a confirmed stop
  are discarded.
- Model changes are never optimistic: the confirmation challenge is shown verbatim, the
  resubmit carries the token exactly once, a repeated challenge fails closed, and the header
  only updates after the readback verifies.
- Approvals and clarify prompts render as explicit actions only; answering always targets
  the conversation's real thread id (including bot conversations) with its execution
  generation.

## Browser features and limits

- Chat supports Markdown, lazy tool output, up to ten files (25 MiB each), model selection,
  reasoning effort and Fusion controls when offered by the host.
- Generated cards run in sandboxed frames. Suggestions and external links need a separate
  user action. Live browser controls are disabled for saved snapshots.
- The Agents tab lists chat and terminal transports supported by the paired host.
- Rooms support creation with 2-6 profiles, history, text, Stop and explicit room controls.
  The room composer does not accept files. A room decision goes to the room control endpoint,
  not a direct chat, and can change without a new message.
- Metrics in the Activity rail are shown only when the gateway emits them for the turn
  (they never persist across reloads and are never estimated).
- Everything is per-tab: there is no cross-tab sync of drafts, notes, or pairing.
