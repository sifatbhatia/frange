# Interfrange — architecture & project knowledge

Interfrange is one native app for Hermes and your coding agents — OpenCode, Devin, Cursor, Claude Code, Codex,
Antigravity, Freebuff — on Windows, iPhone/Mac and Android, talking to a private bridge that runs on the user's
own PC. Hermes is the [NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent) gateway (MIT), with
OpenIntelligentUI generative-UI integration.

## Architecture

```
Expo app (iOS/Android/web) ──AG-UI/SSE──▶ bridge (Node) ──hermes-gateway-v1/WS──▶ hermes gateway
        │                                  │
        └──REST control API (bearer auth)──┘   runs beside the gateway; attaches via
                                               `hermes gateway attach --start --json`
```

Desktop = the Expo web build wrapped in a native shell (Tauri), last milestone.

### Why the bridge exists

- Hermes gateway speaks newline-delimited JSON-RPC over a ticketed WebSocket; tickets are
  minted locally on the gateway host. A phone cannot mint tickets — the bridge can.
- CopilotKit RN clients need an AG-UI endpoint. The bridge is a CopilotKit runtime v2 server
  with a custom `HermesAgent extends AbstractAgent` translating between the protocols.
- Control surfaces (sessions, cron, skills, memory, config) are not agent runs: they go
  through the bridge's generic RPC proxy (`POST /api/rpc {method, params}`).

### Key protocol facts (verified against hermes-agent v0.23.x)

- Attach: `hermes gateway attach --start --json` → `{url, protocols, endpoint.profile_id, endpoint.instance_id}`;
  tickets are single-use — re-run attach for every dial/reconnect.
- Session create: `source` must be one of `cli|tui|gui|acp|tool|oneshot` — we use `gui`.
  Use `close_on_disconnect: false` so app sessions outlive bridge reconnects.
- Client must send `client.capabilities {server_requests: true}` once per connection
  (the vendored channel does this on `gateway.ready`).
- Server→client requests (approval, clarify, sudo, secret, vault.*) block the agent thread
  until the response frame arrives; they replay on reconnect.
- Events: `message.delta` / `message.complete`, `reasoning.delta`, `tool.start` /
  `tool.generating` / `tool.complete` / `tool.progress`, `status.update`, `session.usage`.
- The full typed contract is vendored in `packages/hermes-gateway/src/gateway-contract.generated.ts`
  (267 legacy RPCs + 59 canonical, every event payload, every server-request shape — re-vendored from the
  frange-live fork 2026-12; the generator is `scripts/gen_gateway_contracts.py` in the fork).

### Generative UI (OpenIntelligentUI integration)

Two channels:
1. **Native catalog** — hermes tool calls map to AG-UI tool-call events; each app renders them natively
   (the folded "Worked for N seconds" line, tool cards, approvals).
2. **Sandboxed generated UI ("cards")** — an agent emits a fenced `ui-spec` block (OUI field ordering:
   initialHeight, placeholderMessages, css, html, jsFunctions, jsExpressions). The bridge parses it out of the
   assistant stream (`src/ui-spec.ts`), strips it from visible text and emits `ACTIVITY_SNAPSHOT`
   (`open-generative-ui`) events; every client renders it in a locked web view.

Card facts (all covered by `apps/bridge/scripts/ui-spec.test.ts`, 35 checks):
- The agent learns the format from `src/ui-brief.ts`: `HERMES_SURFACE_NOTE` (trails a Hermes thread's first message)
  and `AGENT_SURFACE_NOTE` (sent with the first prompt of a fresh ACP session, never stored). Both are ONE LINE:
  the apps strip a `[Companion app]` note to the end of its line. The fuller guide is the optional skill in
  `integrations/hermes-ui` (copy into `<Hermes home>/skills`); nothing depends on it being installed.
- The parser is line-oriented. An opening fence counts only at the start of a line, followed by a line break, and
  the block becomes a card only when its body starts with `{`; a mention of the format in prose stays text. The
  closing fence is a ``` at a line start or right after `}`.
- One block = one activity id (`<base>-ui-<n>`) for its whole life: `status:'building'` when the body starts (plus
  one more when initialHeight/placeholderMessages become readable), then `ready` or `error`. A block still open at
  the end of the turn becomes an `error` card, never raw text. Clients replace the item with the same id.
- A card ends the open text message and starts the next segment, so text written after it gets a new messageId and
  lands below it (`emitUiPieces` in `translate.ts`; used for Hermes and for ACP agents).
- `parseSpec` repairs prose-wrapped JSON and trailing commas, keeps only string jsFunctions/jsExpressions, clamps
  initialHeight to 60..1600, and answers with plain sentences in `error`.
- Stored text is split the same way on reopen: `splitStoredText` (Hermes history) and `expandStoredRows` (ACP
  transcripts, which keep the raw block).
- **One card document on every client** (Windows `Services/CardDocument.cs`, Android `kit/WebDocument.kt`, Apple
  FrangeKit `WebDocument.swift`, Expo `src/lib/card-document.ts`; each has tests): the same CSP meta, the same
  `--frange-*` theme variables, the import map (three, echarts, chart.js), jsFunctions then jsExpressions each
  SORTED BY KEY, expressions wrapped so a throw calls `window.__frangeCardError`. Host API: `sendPrompt`, `openLink`
  (both only while the user has just tapped), `reportHeight`, and a `cardError` message that shows one fixed line
  under the card. Change one builder, change all four. `node scripts/card-shell-check.mjs` runs a document in real
  Edge.
- Windows pairing: `GET /api/pairing` returns each reachable address with its `hermescompanion://pair?…` link and
  the QR as rows of 0/1 (`qrMatrix` in `pairing.ts`, decoded back by jsQR in the test); Settings draws it.

### Vendoring

`packages/hermes-gateway` is vendored from `NousResearch/hermes-agent` `apps/shared` (MIT —
keep LICENSE-upstream). It is private upstream (`@hermes/shared`, not on npm), so we track
it by copying; update by re-copying the same file set and re-running typecheck.
Local patches to carry over when re-copying: `gateway-canonical.ts` forwards `omit_messages` on
`session.resume` (upstream deletes it, so every resume read the whole history). Thread history depends on it.
`node/gateway-client.ts` treats a connect-time websocket `error` as transport exit (undici never fires
`close` for a refused dial, so the reconnect ladder stopped after one failed retry; the bridge's 502 outage).

## Commands

- `pnpm install` — workspace install
- `pnpm --filter @hermes-companion/bridge dev` — run the bridge (dev watch)
- `pnpm --filter @hermes-companion/mobile start` — Expo dev server
- Verification: `pnpm typecheck` at root; bridge smoke test: `pnpm --filter bridge test:smoke`

## Conventions

- TypeScript strict everywhere; `interface` for props/shared shapes; table-driven dispatch.
- pnpm workspaces + turbo; Node 22+; no floating dep versions.
- Windows dev machine: iOS builds via EAS (cloud); Android/web local.

## Build state (checkpoint 2026-11-30)

WORKING, verified live against the user's gateway:
- Bridge (`apps/bridge`): `npx tsx src/index.ts` in apps/bridge — port 8787, token in ~/.hermes-companion/bridge.json
- Full AG-UI round trip verified via curl: RUN_STARTED → reasoning → text → RUN_FINISHED
- `prompt.submit` REQUIRES `submission_id` (uuid) on canonical wire; sessions create without `hidden`/`close_on_disconnect` (not in contract)
- GatewayClient consumers MUST call `.drain()` after `.start()` or no events flow
- REASONING_MESSAGE_START requires literal `role:'reasoning'`; steps must close before RUN_FINISHED
- HITL: canonical approvals arrive as `approval.request`/`clarify.request` EVENTS (not frames); answer via `approval.respond` RPC with {session_id, execution_generation, prompt_id, choice}. Legacy frame path also handled in core.ts.

IN PROGRESS: apps/mobile (Expo SDK 58, RN 0.88, npm NOT pnpm — Metro/pnpm incompatible; excluded from workspace)
- Written: theme, pairing, bridge client, pairing-context, _layout, connect, ChatScreen, ToolCallCard
- TODO next: GenerativeUIActivityView (WebView sandbox for open-generative-ui), index route, sessions screen, then verify `npx expo start --web`
- Polyfills: index.ts imports react-native-get-random-values FIRST then @copilotkit/react-native/polyfills then expo-router/entry — order is load-bearing
- useAgent({agentId:'hermes'}) → agent.messages/isRunning/runAgent({input:{threadId,messages}})/abortRun

TODO after app boots: hermes-ui skill (teach agent ui-spec blocks), approval cards wired to /api/rpc approval.respond, control center screens (cron/skills/memory/subagents — all via /api/rpc generic proxy), desktop via Tauri wrap of web build.

## Coding agents over ACP (verified live)

The bridge also drives coding-agent CLIs (OpenCode, Devin, Cursor, Codex, Claude Code...) over ACP, beside Hermes. Files:
`acp.ts` (stdio JSON-RPC client), `agents.ts` (catalogue + host), `acp-run.ts` (updates -> AG-UI events), `transcripts.ts`.
- A thread with `ThreadRecord.agent` set is an agent thread; `agent.ts` hands it to `runAcp` before touching Hermes.
  Its `sessionId` is `acp:<threadId>`; `acpSessionId` is the agent's own id (resumed with `session/load` when it advertises it).
- ACP facts that bit us: `tool_call` often arrives before its `rawInput` (show the card only when arguments appear or the
  status moves on); permission questions are an agent->client REQUEST (`session/request_permission`) that blocks the turn, so
  they are parked in `AcpHost.permissions` and answered through `/api/prompts/respond`; Interfrange declares no fs/terminal
  capability so agents use their own; `session/cancel` is a notification and the prompt then resolves with `cancelled`.
- Windows: .cmd shims need `cmd.exe /d /s /c`; an extensionless PATH file is not runnable; VS Code's `copilot.exe` is a stub
  that prints "not found" (hence `probe`).
- Security: the API takes only an agent id and a project NAME. Commands and folders come from the built-in table or
  `~/.hermes-companion/agents.json` (edited on the PC). Do not add an endpoint that accepts a command or a path.
- Test without a real agent: `scripts/fake-acp-agent.mjs` (`ask` = permission question, `slow` = waits for cancel) and
  `scripts/acp-probe.ts <cmd> <args> -- "prompt"`.
- Terminal-transport agents (Freebuff today): no ACP at all — the agent is a full-screen terminal program. The bridge
  runs it under node-pty (`src/terminal.ts`) and serves an xterm.js page at `/terminal` (the client embeds it in a
  WebView); control is `GET/POST/DELETE /api/terminal/*` plus a WebSocket for the byte stream. The child inherits the
  bridge environment MINUS anything credential-shaped (`API_KEY`/`TOKEN`/`SECRET`/`PASSWORD`/`PASSWD`/`CREDENTIAL`,
  plus `FRANGE_`/`BRIDGE_`/`FUSION_`/`OPENROUTER_` prefixes — see `terminalEnv`); `closeAll()` runs on bridge shutdown
  so terminals are never orphaned. Tested end-to-end by `scripts/terminal-e2e.mjs` (repo root, isolated port 18792).
- Tool results cache (`src/tool-results.ts`): large tool outputs are spooled to `<dataDir>/tool-results/` (mode 0600,
  20 KB kept per result, at most 100 per session) and the transcript keeps a reference instead. NOT redacted — treat
  as sensitive as the transcript itself; deleted with the thread.
- Fusion routing (`src/fusion-router.ts`): optional per-chat classifier that picks lead-vs-sidekick model per request.
  It sends only the current text plus up to two recent messages to OpenRouter — never attachments, never long or
  sensitive-looking context — and only trusts a well-formed answer with confidence >= 0.85; anything else stays on the lead.
- `FRANGE_BRIDGE_DATA_DIR` overrides the data dir (default `~/.hermes-companion`) — tests use it to stay isolated.
- `integrations/hermes-alibaba-image` is a Hermes plugin (installed into the Hermes profile, not the bridge) that
  teaches Hermes image generation through Alibaba's DashScope; the `MEDIA:` pipeline above is what its output renders through.
- Reconnect behaviour: when the event stream dies mid-reply the turn keeps running on the PC (Hermes sessions outlive
  surfaces; ACP turns are only cancelled by an explicit interrupt — verified by `scripts/acp-resume.test.ts`). Clients
  classify the failure (transport vs HTTP answer — pure seam: `Reconnect.kt` / `StreamRecovery.cs` / FrangeKit
  `Reconnect.swift`), show a quiet "Reconnecting…" state, and retry the open call with backoff 1/2/4/8/8/8 s. On success
  they replace the transcript from history and reattach the remote-watch polling; only if every attempt fails does the
  user see the error. A `/health` poll every 10 s while foreground feeds the header/banner connection state.

## Current state (verified live against a real Hermes gateway)

Run: `pnpm build:web && pnpm desktop` (bridge + app window) or `pnpm start` (bridge, QR). Test: `pnpm test:e2e`.

Gateway facts that bit us (all verified):
- `session.list` defaults to *live* sessions only; history needs `{scope:'stored', picker:true}` (cursor + `query` supported).
- Thread history is NOT read from `session.resume`: a rendering resume reads the whole compaction lineage and sends it
  twice (`messages` + `display_messages`; 16.8 MB for a 313-message chat with two pasted screenshots). `ThreadService.open`
  does a metadata-only resume (`omit_messages: true`: fences, running, info) and reads rows with `session.transcript`
  (`order:'latest'`, pages run backwards in time, rows in order within a page) back to the latest `row_kind:'compaction'`
  row, which is exactly what the display projection shows. The transcript truncates rows over ~1.3 MB (`truncated:true`):
  those come from `full-rows.json` in the data dir, or the open falls back to one rendering resume that fills it. A reopen
  (and the apps' 3 s poll while a reply runs) reads ONE page and stitches it onto the cached rows at the page's first row
  that has a `row_id` (tool rows have none). Tests: `scripts/thread-history.test.ts`; parity and timing against the live
  bridge: `scripts/thread-open-compare.ts`. Any resume still costs ~0.4 s on the gateway (it rebuilds the tools/skills/
  version info every time).
- `POST /api/threads/open` and `/api/bots/open` take two flags the native apps send: `lazyTools` (tool outputs the bridge
  cached are sent as `content: ''` plus `contentPending: true`; the app fetches one with `GET /api/threads/tool-result?
  sessionId=&toolCallId=` the first time its fold opens) and `statusOnly` (running state and info, `messages: []`, no
  transcript read). The apps poll with `statusOnly` every 3 s while a reply runs elsewhere and read the full history
  once when it ends. A client that sends neither gets the old full answer. The tool-output cache is read once per open.
- Model changes, rename, branch go through fenced `session.mutate` (`expected_revision` + `expected_generation`); `config.set` model is refused. `session.interrupt` and `approval/clarify.respond` need `execution_generation` — ThreadService learns it from RPC results, event payloads, and stale refusals.
- `prompt.submit` needs `submission_id`. `GatewayClient.drain()` must be called or no events flow.
- Real approval/clarify events carry `prompt_id`, `execution_generation`, `question`/`choices` (no `session_id`); we emit them as `hermes_prompt_approval|clarify` tool calls, answered via `POST /api/prompts/respond`.
- Files: images → `image.attach_bytes` (vision), everything else → `file.attach` (returns an `@file:` ref to put in the prompt). Hermes appends an `--- Attached Context ---` block to stored user messages; the app folds it into chips.
- The agent believes it is in Desktop (emits `::preview`, writes HTML). The bridge appends a one-time `[Companion app]…` note to a thread's first prompt; the app strips it from display.
- AG-UI user parts: `{type:'image'|'document', source:{type:'url'|'data', value, mimeType}, metadata:{filename}}`. The CopilotKit runtime echoes the full run input in `RUN_STARTED`, so files are uploaded out-of-band (`POST /api/uploads`) and referenced as `upload:<id>`.
- Translator splits assistant output into text/tool segments (`m<n>`/`t<n>`) so tool calls and prompts keep their order.
- Delete is the fenced `session.mutate` operation `delete` (whole lineage; refused while a turn runs); the bridge exposes it as `POST /api/sessions/delete`. Never call it through `ensure()`, which would create a new session for an unknown id.
- Media (files FROM Hermes and coding agents): `MEDIA:<path>` tags and markdown links to local files become `frange-media:<id>` URLs served by the bridge (`src/media.ts`; rendering in every client). Validation mirrors Hermes: system/credential denylist, allowlist beats it, `.env*` basenames never, 100 MB cap. The agent scratch workspace `~/.hermes-companion/workspace` and the media blob cache are carved out of the otherwise-denied data dir — files agents produce there are servable, `bridge.json`/transcripts never are. Registry persists in `media-registry.json` (survives restarts, revalidated at serve time); blob cache files expire after 14 days. A MEDIA tag naming a real but refused file becomes a quiet "_name — protected file, not shared_" note; tags with no file behind them stay as written. ACP content blocks (image/audio/blob resource) are cached and injected as media; media in tool results becomes a separate assistant message. Tests: `npx tsx scripts/media.test.ts` and `scripts/acp-media.test.ts` in apps/bridge.
- The bridge keeps ONE LONG-LIVED PROCESS per coding agent id. Edits to an agent's binary/script/config only take effect after that process exits — kill it (or it never picks up the change); starting a new thread does NOT respawn it.
- `cron.manage` pause/resume pass the JOB ID in the `name` parameter (confusing, matches Hermes). `skills.manage {action:'list'}` returns groups as an object map of name -> skills.

Mobile is now native apps plus the legacy Expo web build:
- `apps/android` — Kotlin/Jetpack Compose, package `app.frange.mobile`. Build+install: `cd apps/android && ./gradlew.bat assembleDebug installDebug`; unit tests `./gradlew.bat testDebugUnitTest`. Verify on a real device; emulator coverage is zero. Gotcha that bit us: the FileProvider only shares `cacheDir/media/` (`res/xml/file_paths.xml`) — anything staged for ACTION_VIEW/ACTION_SEND must live under it (media staging uses `media/open/`) or the tap dies silently with no error.
- `apps/mobile` (Expo) still serves browsers/web.
- `.github/workflows/android.yml` builds the debug APK artifact on every push.

## Interfrange for Windows (apps/windows) and Bot Mode

Native WinUI 3 client, same bridge. Read `apps/windows/README.md` (run, test, package, gotchas) and
`docs/PLATFORM-HANDOFF.md` (everything a new platform needs). Brand vectors live in `brand/`; icons are generated by
`node scripts/make-icons.cjs`. Tests: `dotnet test apps/windows.tests/Frange.Tests.csproj` and `node scripts/win-smoke.mjs`.

- Release trimming must stay off (`PublishTrimmed` False): the trimmed build crashes at startup binding `ItemsSource`.
- Canonical `session.steer` takes `execution_generation` and refuses `submission_id`; the bridge probes generations.
- `session.create` refuses `messages` on this gateway, so no hidden seed; the surface note trails the first message.
- Bot Mode: a bot is a Hermes profile; its chat is the session titled exactly "Bot Chat" in that profile, resolved by
  title (`session.resume {title}`), never by a stored id or by recency. `GET /api/bots`, `POST /api/bots/open`.
- Verify any availability claim with the real registries (Verisign / Google RDAP), not `rdap.org` (it redirects every name).
- Shell tools turn a leading `/` into a Git path: use `MSYS_NO_PATHCONV=1` when typing `/commands` through `winapp ui`.

## Apple app CI

`apps/apple` (native SwiftUI, Swift 6 strict) cannot be compiled on Windows. Every push touching it runs the
"Apple app" GitHub Actions workflow: FrangeKit tests, the macOS app and the iPhone app (+ widget, uploaded as
`Interfrange-unsigned-ipa`). Builds must use `-scheme` (schemes are auto-created), not `-target`, or the local
FrangeKit package is not resolved. Read errors with `gh run view <id> --log-failed` or the run summary. NEW SWIFT FILES MUST BE ADDED to `apps/apple/Frange.xcodeproj/project.pbxproj` BY HAND — a file reference plus a build reference in BOTH the macOS and iOS targets — or CI fails with "cannot find 'X' in scope".

## Current Backend Topology (2026-12-10+)

`apps/bridge` (Node) and `apps/mobile` (Expo) are **legacy / superseded** — do not add new features there. The live backend is:
- **`apps/edge` (`hermes-edge.exe`, Rust)** on `0.0.0.0:8787` (Windows Scheduled Task `Hermes_Edge`): sub-ms SWR cache (SSE + mutation invalidated), `/health`, `/api/edge/stats`, `/api/frange/events` broadcast SSE fanout, native lossless WebP `/api/media/*`, off-GIL `/api/uploads` (unlimited body size, `.meta.json` sidecar handoff), read-only WAL SQLite offline fallback during Python restarts, Phase 2 durable Photon 2.0 Socket.IO queue (`HERMES_EDGE_PHOTON=1`), Phase 3 `/api/edge/fast-reply`, and zero-buffer streaming proxy to Python.
- **Native Python Frange API** (`hermes-agent/tui_gateway/frange/`) on `127.0.0.1:8788` (Windows Scheduled Task `Hermes_Gateway`): sole writer to `state.db`, owns AG-UI runs, tools, MCP, Telegram, Photon 2.0, hosted rooms, Browser Eyes, and canonical RPCs (`kanban.*`, `cron.manage`, `groups.react`).
- **One-command deploy & contract check**: `scripts/deploy-live.ps1` (syncs fork → live checkout, builds/swaps `hermes-edge`, restarts `Hermes_Gateway`, runs `scripts/verify-contract.ps1`).
- **Canonical media URL contract**: `frange-media:<id>?n=<url_encoded_name>&t=<url_encoded_mime>&s=<size_bytes>` for both received AND sent attachments.

