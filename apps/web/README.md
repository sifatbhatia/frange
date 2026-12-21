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
Do not open `index.html` as a local file. Use HTTPS for any non-loopback bridge,
even when the web client itself runs on localhost.
Pairing asks for the bridge address and the bridge token — the same values the mobile and
desktop apps use.

In the connected Windows client, open **Settings > Pair a phone > Copy pairing link**.
Paste into either field, check the address, then choose **Connect**. The link contains
the token. If it specifies a LAN HTTP address, replace that address with your trusted
HTTPS endpoint before connecting from another device. On this PC you can use the
loopback address and the token instead. Pasting alone never starts a connection.

## Landing page and web client together

From `apps/web`, run `npm run build:site` and `npm run preview:site`. The combined
build in `interfrange/dist/` serves the landing page at `/`, the brand guide at
`/guide/`, and the same client at `/app/`. The local preview binds to
`http://127.0.0.1:4196`. Serve the output as a static directory with `404.html`
as the not-found document, not an SPA rewrite to `/index.html`.

The final action is a fixed link to `/app/`, not a pairing link. The homepage
doesn't read the clipboard, accept credentials or contact a bridge. The combined
build refuses to mount pairing inside a frame or in an insecure browser context.
Its preview serves the headers in the generated `_headers` manifest. On hosts
that do not support that format, set the equivalent HTTP response headers on
the static origin, including the directory index at `/app/`. Verify the deployed
headers before sharing the URL. Serve only over HTTPS outside loopback. Keep
the entire origin trusted: scripts on that origin can affect the pairing page.
Do not inject analytics or other third-party scripts. Keep `Cache-Control:
no-transform` on the public site to prevent Cloudflare's automatic Web Analytics
injection. Check the served HTML and network requests in a fresh browser:
a command-line request can receive the original HTML even when a browser gets
a beacon. These headers do not authenticate a device, revoke a bridge token,
or make a private endpoint public.

After `npm run build:site`, run `npm run test:site` for guide navigation, sample
layout, no-script rendering, wave playback and the handoff to pairing. The tests
use a temporary loopback preview and never need a bridge or a real token.
The homepage runs its waves only while visible. Pause and resume with the
button beside the preview. Reduced motion keeps a still frame and hides the
playback controls; all six conversations are still readable.

The site client suggests the native PC listener on `127.0.0.1:8788`; the standalone
build still suggests the edge on `8787`. Neither connects until you submit. Use a
trusted HTTPS bridge for another device. When using the hosted client, browsers
may ask permission for local network access or block it; the local build is an
alternative. Never put a bridge credential in a site link or build setting.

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
  resubmit carries the token exactly once, a repeated challenge fails closed, and the composer
  only updates after the readback verifies. A reopened picker can search the current chat's
  cached rows immediately; the checkmark waits for fresh data.
- Approvals and clarify prompts render as explicit actions only; answering always targets
  the conversation's real thread id (including bot conversations) with its execution
  generation.

## Browser features and limits

- Chat supports Markdown, lazy tool output, up to ten files (25 MiB each), model selection,
  reasoning effort and Fusion controls when offered by the host.
- Generated cards run in sandboxed frames. Suggestions and external links need a separate
  user action. Live browser controls are disabled for saved snapshots.
- The sidebar groups conversations by date, then lists rooms, bots, coding agents and their
  threads. Ctrl+K searches these collections. Select conversations requires confirmation
  before deleting history on the paired PC.
- Coding agents use the transport advertised by the paired PC. For terminal sessions, a
  broken stream retries from the last output sequence without resending input or restarting
  the process. Restart and Start fresh are explicit actions.
- Settings contains reading size and Disconnect. Automation lists scheduled jobs and board
  tasks, and can pause or resume a scheduled job after confirmation.
- Rooms support creation with 2-6 profiles, history, text, Stop and explicit room controls.
  The room composer does not accept files. A room decision goes to the room control endpoint,
  not a direct chat, and can change without a new message.
- Metrics in the Activity rail are shown only when the gateway emits them for the turn
  (they never persist across reloads and are never estimated).
- Everything is per-tab: there is no cross-tab sync of drafts, notes, or pairing.
