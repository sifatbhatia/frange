# Handoff: moving Interfrange to macOS and a native iPhone app

> **STATUS 2026-12-04 — reconnect resilience, running dots, terminal hardening.** Interfrange is now positioned as one
> native app for Hermes AND coding agents (README/AGENTS rewritten; pairing copy says "Connect to the Interfrange bridge
> running on your PC."). This round changed: the bridge answers `running` on agent-thread open/list and never cancels
> an ACP turn when the SSE client drops (new `acp-resume.test.ts`); terminal children no longer inherit bridge
> secrets (`terminalEnv` denylist) and are reaped on shutdown; the faint text tier is `#8A8780` on every client
> (5.26:1, was 3.59:1); the Windows header lost its duplicate "New" button and gained a quiet connection status line
> (green/amber/red dot); every sidebar shows a running dot on live threads (agent threads included) refreshed every
> 15 s; and a dropped stream no longer kills the visible reply — clients retry the open call with backoff 1/2/4/8/8/8 s,
> reattach through the remote-watch path, and only error after ~30 s of failure, with a calm banner
> ("Reconnecting…" / "Can't reach your PC - retrying") on mobile. Open: device verification of the terminal,
> the composer blur, and the Reconnecting banner/dots on iPhone and Android; signed releases; files-to-agents.

> **STATUS UPDATE (Dec 2026): this handoff is largely COMPLETE.** The native Apple app exists at `apps/apple`
> (SwiftUI, macOS + iOS + widget, compiles green in the `Apple app` GitHub Actions workflow on every push — there is
> no local compiler on Windows). A native **Android** app also exists now at `apps/android` (Kotlin/Jetpack Compose,
> installed and verified on two phones), with an `Android app` workflow building the APK. Sections 1, 10 and 14 below
> describe work that is DONE. Sections 4-9 and 12 remain accurate references for how the system fits together.
> For what is actually open today, read `AGENTS.md` and the updated section 13.


Written at the end of the Windows-side work so you can pick it up cold on a Mac with Xcode. Read this top to
bottom once, then use it as a reference. It says what exists, what was proven, what was not, and what to build next.

Repo: <https://github.com/sifatbhatia/frange> (public). Release `v1.0.0` carries the Windows installer, the unsigned IPA
and the install script. Commit convention: you are the author, and AI-assisted commits keep a
`Co-Authored-By: Devin <158243242+devin-ai-integration[bot]@users.noreply.github.com>` trailer.

---

## 1. Why this handoff

The Expo/React Native phone app (`apps/mobile`) was built to be a quick path to iPhone from a Windows PC. It works
as a web app, but on iPhone it feels like a different app from the Windows one and its first launch crashed (cause found
and fixed, see section 9). The decision is to build a **native SwiftUI iPhone app in Xcode** that looks and behaves like
the Windows app. Everything the app needs is already behind the bridge's HTTP API, so this is a front-end job.

What to keep: the bridge (`apps/bridge`), the Windows app (`apps/windows`, the reference implementation), the web app
(`apps/mobile`, still served by the bridge for browsers and Android until retired), the brand vectors and the sounds.

What to build: `apps/ios/`, a SwiftUI app talking to the same bridge.

## 2. The system in one picture

```
Interfrange (Windows, WinUI 3) ─┐
web app (Expo) ────────────┼── HTTP + SSE, Bearer token ──▶ bridge (Node, port 8787) ──▶ Hermes gateway (WebSocket)
native iPhone app (to do) ─┘                                      │
                                                                  └──▶ coding-agent CLIs over ACP (OpenCode, Devin...)
```

- **Hermes** ([NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent)) runs on the PC. The **bridge** runs
  beside it, because it attaches with `hermes gateway attach` (single-use tickets minted locally).
- A client never speaks the Hermes protocol. It only calls the bridge.
- On this project's machine, Hermes and the bridge live on the **Windows PC**. The Mac app reaches that bridge over
  **Tailscale** (or the same Wi-Fi). To develop fully on the Mac instead you need Hermes installed there and `pnpm start`.

## 3. Repo map

```
apps/bridge/     Node/TypeScript bridge. src/: server.ts (routes), agent.ts (AG-UI run for Hermes), translate.ts (Hermes events
                 -> AG-UI), threads.ts (thread/session state, fences, bots), acp.ts + agents.ts + acp-run.ts + transcripts.ts
                 (coding agents), attachments.ts, uploads.ts, pairing.ts (QR banner), static.ts (serves the web app)
apps/windows/    WinUI 3 app (C#). THE REFERENCE. ViewModels/ChatViewModel.cs is the event handler to port;
                 Services/HistoryBuilder.cs turns stored history into items; Services/BridgeClient.cs is the whole API surface
apps/windows.tests/   unit tests (history parsing, model names, pairing, durations)
apps/apple/      native SwiftUI app (macOS + iOS + widget) — EXISTS since the Mac transition; CI compiles it
apps/android/    native Kotlin/Compose app — exists, verified on-device
apps/mobile/     Expo app (web/browsers). src/lib/bridge.ts is the same API client in TypeScript
packages/hermes-gateway/   vendored Hermes gateway client + generated contract (MIT, LICENSE-upstream)
brand/           emblem, app icon, mono variants, outlined wordmark, lockup (SVG)
scripts/         make-icons.cjs, make-sounds.sh, win-e2e.mjs, install-windows.ps1, share-default-capabilities.py
docs/            PLATFORM-HANDOFF.md (older, shorter), screenshots
.github/workflows/   ios-unsigned.yml, ios-simulator-smoke.yml
AGENTS.md        hard-won protocol facts; read it before touching the bridge
```

Read in this order: this file, `docs/PLATFORM-HANDOFF.md`, `apps/windows/Services/BridgeClient.cs`,
`apps/windows/ViewModels/ChatViewModel.cs`, `apps/windows/Services/HistoryBuilder.cs`, `apps/bridge/src/server.ts`.

## 4. Running things

```bash
pnpm install
npm --prefix apps/mobile install          # npm, not pnpm: Metro and pnpm symlinks do not mix
pnpm build:web                            # the web app the bridge serves
pnpm start                                # bridge: prints address, token and a QR code
```

- Bridge port `8787`, binds `0.0.0.0`. Data and token: `~/.hermes-companion/bridge.json` (the `token` field).
  Delete that file to mint a new token.
- Health, no auth: `GET /health` -> `{"ok":true,"gateway":true,...}` (`gateway:true` = attached to Hermes).
- Pairing link (what the QR encodes): `hermescompanion://pair?host=<host:port>&token=<token>`.
  The web app also takes `http://<host>:8787/#pair=<token>`.
- The Windows installer ships the bridge as one executable (`pnpm --filter @hermes-companion/bridge exe`) and the
  Windows app starts it. The installed bridge does not serve the web app and prints no QR yet (open item).
- Needs Node 22+. Hermes must be installed and on `PATH` for the machine running the bridge.

## 5. The bridge API (what the iPhone app calls)

All routes need `Authorization: Bearer <token>` except `/health` and the static web app. Bodies are JSON.
Errors are `{"error": "..."}` with 4xx/5xx; **401 means re-pair**.

| Call | Purpose |
|---|---|
| `GET /health` | reachability; `gateway:true` once attached |
| `GET /api/sessions?limit&cursor&query` | Hermes conversations from every surface, newest first. `{sessions:[{id,title,preview,started_at,last_active_at,message_count,source,running}], next_cursor}` |
| `POST /api/threads/open {sessionId}` | resume a conversation. `{threadId, sessionId, messages, running, info:{model,...}}`. For an agent thread it also returns `agent:{id,name}` |
| `POST /copilotkit/agent/hermes/run` | **one turn.** Body below. Response is an SSE stream of AG-UI events |
| `POST /api/threads/steer {threadId,text}` | add text to the reply that is running. `{status:"queued"|"rejected"}`. Agent threads always reject |
| `POST /api/threads/interrupt {threadId}` | stop the running turn |
| `POST /api/prompts/respond {threadId,kind,promptId,value,generation?}` | answer an approval (`kind:"approval"`, value `once|session|always|deny`) or a question (`kind:"clarify"`) |
| `GET /api/threads/model?threadId[&refresh=1]` | model options for a thread; `refresh=1` re-asks every provider (slow, up to ~3 min) |
| `POST /api/threads/model {threadId,model,provider?}` | switch the model (works before the first message) |
| `POST /api/uploads {name,mimeType,base64}` | stage a file (max 25 MB). Returns `{id,size}`; reference it in a message as `upload:<id>` |
| `GET /api/media/<id>` | serves the file behind a `frange-media:<id>` markdown link. The bridge rewrites deliverable `MEDIA:<path>` tags in assistant text (live + history) into these links; id = HMAC of the real path, path re-validated per request (Hermes denylist + `~/.hermes-companion` + `%WINDIR%`, ≤100 MB). Single `Range: bytes=a-b` → 206; `Content-Disposition: inline` |
| `GET /api/bots` | Bot Mode roster: `{bots:[{name,title,description,model,isDefault,canonicalId,preview}]}` |
| `POST /api/bots/open {profile}` | open a bot's permanent chat (same shape as threads/open) |
| `POST /api/rpc {method,params,threadId?,timeoutMs?}` | any Hermes gateway method. Slash commands: `complete.slash {text}` and `slash.exec {command}` (with `threadId`) |
| `GET /api/agents` | coding agents: `{agents:[{id,name,available,note,source}], projects:[{name}]}` |
| `GET /api/agents/threads` | recent agent threads `{threads:[{threadId,agent,title,updatedAt,project}]}` |
| `POST /api/agents/threads {agentId,project?}` | start an agent thread, returns `{threadId,agent,project}` |
| `POST /api/sessions/delete {sessionId}` | permanently delete a conversation: a Hermes session id (from `/api/sessions`) or an agent threadId (from `/api/agents/threads`). `400` bot-canonical chats, `409` while a reply is running |
| `GET /api/threads` / `DELETE /api/threads {threadId}` | the bridge's own thread registry |

### The run request

```json
POST /copilotkit/agent/hermes/run          Accept: text/event-stream
{
  "threadId": "<uuid; any new uuid starts a conversation>",
  "runId": "<uuid>",
  "state": {}, "tools": [], "context": [], "forwardedProps": {},
  "messages": [{ "id": "user-<hex>", "role": "user", "content": "text, or an array of AG-UI parts" }]
}
```

Only the **last user message** matters; the gateway owns the history. A new `threadId` creates a Hermes session
lazily on first use. File parts: `{type:"image"|"document", source:{type:"url", value:"upload:<id>", mimeType}, metadata:{filename}}`.
The stream is `data: {json}\n\n` frames. Read it as bytes and split on blank lines (`URLSession.bytes` works).

### The events and what to do with them

Port `ChatViewModel.Handle` (Windows). The set:

| Event | Meaning |
|---|---|
| `RUN_STARTED` / `RUN_FINISHED` / `RUN_ERROR{message}` | turn lifecycle; show `message` on error |
| `TEXT_MESSAGE_START/CONTENT/END` (`messageId`, `delta`) | the reply streaming in; ids look like `<base>-m<n>` |
| `REASONING_MESSAGE_START/CONTENT/END` | thinking; fold into the "Worked for N seconds" line |
| `TOOL_CALL_START/ARGS/END` (`toolCallId`, `toolCallName`, `delta`) | a tool call; names are `hermes_<tool>` (strip the prefix for display) |
| `TOOL_CALL_RESULT` (`toolCallId`, `content`) | tool output, up to 100k chars |
| tool name `hermes_prompt_approval` / `hermes_prompt_clarify` | **not a tool**: a question for the user. Args JSON has `promptId`, `description`, `command` (or path/host), `choices` (`once|session|always|deny`), optional `execution_generation`. Show a card, answer via `/api/prompts/respond` |
| `ACTIVITY_SNAPSHOT` with `activityType:"open-generative-ui"` | a generated card. `content.status` is `building` (show a placeholder, `placeholderMessages[0]` if present), `ready` (`html`, `css`, `jsFunctions`, `jsExpressions`, `initialHeight`: render in an isolated web view) or `error` (show `error`). Snapshots with the same `messageId` replace each other |
| `CUSTOM name:"hermes.request.settled"` (`value.promptId`) | another device answered; close the card |
| `CUSTOM name:"hermes.todos"`, `hermes.status`, `hermes.tool.extras` | optional extras (plans, status text, diffs) |
| `STEP_STARTED/FINISHED` | ignore |

Segments: text and tool calls alternate (`m0`, `t0`, `m1`...). Open a new item whenever the kind changes so order is kept.

### Stored history rows (`messages` from `threads/open`)

Rows are `{role, id, content, ts, toolCalls?, toolCallId?, activityContent?}` with roles `user`, `assistant`, `reasoning`, `tool`,
`activity`. `assistant` rows may carry `toolCalls:[{id, function:{name, arguments}}]`; `tool` rows carry the result for a
`toolCallId`. `Services/HistoryBuilder.cs` is the reference: fold reasoning and tools into one work item, and **strip** the
trailing `[Companion app]...` note and the `--- Attached Context ---` block from user rows (show attachments as chips).
Cap what you render to the last ~200 items; a bot's chat can run to thousands.

## 6. Behaviour the apps must share

- **Instant feedback.** Show the user's line and a "Working..." state the moment Send is pressed.
- **Running turn.** The composer stays usable. Send while running = **steer** (adds a note). A second send within a few
  seconds = **redirect** (interrupt, wait until the run ends, send as a new message). **Stop** = interrupt. Windows: `Esc`.
- **Titles.** A new chat gets your first words as its title at once; Hermes swaps in a short summary a few seconds
  later. Re-fetch the list about 2.5 s and 5 s after a run finishes.
- **Sidebar order.** Bots, then coding agents, then recent agent threads, then conversations grouped Today / Yesterday /
  Previous 7 days / month. Update lists by diffing, never clear-and-refill (it flickers).
- **Copy.** Every reply and every code block has a copy control. HTML/SVG code blocks get a **Preview** that renders
  inline in an isolated web view.
- **Errors.** 401 returns to pairing; unreachable bridge says so and what to do; stale prompts say "expired".
- **Model.** The model name sits at the bottom left of the composer and opens a searchable picker grouped by provider.

### Bot Mode (Hermes-owned rules)

A bot is a Hermes profile. Its one chat is the session titled exactly **"Bot Chat"** in that profile. The bridge resolves it by
title every time. Never cache a session id as the bot's identity and never pick "most recent". The client just calls
`POST /api/bots/open {profile}`.

### Coding agents (ACP), already done in the bridge

The bridge drives OpenCode, Devin, Cursor, Codex, Claude Code, Antigravity (agy), Copilot and Goose (whatever is installed) over
ACP and turns their updates into the same AG-UI events, so the native app needs no special streaming code.
Verified: OpenCode and Devin run real tasks end to end; Cursor and Codex answer a prompt; permission questions and Stop
verified with a fake agent (`apps/bridge/scripts/fake-acp-agent.mjs`). Claude Code needs `claude auth login` on the PC.
Threads reopen from a transcript the bridge keeps. The API can only choose an agent id and a project **name**: commands and
folders come from `~/.hermes-companion/agents.json` on the PC. **Never add an endpoint that accepts a command or a path.**
Not built yet: files/images to agents, per-thread approval modes, a project picker in the app, model choice for agents.

## 7. Look and feel (do not drift)

Calm, text-first, warm ink on charcoal, hairlines instead of boxes, one soft sky-blue accent for things you can press.
**Not a chat-app clone:** no bubbles (your lines start with a blue `›` and are plain text), no filled selection pills, no
round send button, no big greeting on the empty screen (just the date and the name "Interfrange").

| Token | Hex | Token | Hex |
|---|---|---|---|
| canvas | `#121110` | text | `#D6D3C8` |
| bg | `#1A1918` | textBright | `#EFEBDF` |
| sidebar | `#161514` | textDim | `#9A978D` |
| raised / composer | `#232220` | textFaint | `#6E6C65` |
| border | `#302E2B` | accent / link | `#8DB8E8` (hover `#A5C8EE`, pressed `#6F9BC9`) |
| borderStrong | `#413F3A` | error | `#E07B6A` |

- Body text is the system sans at ~15-16pt. Labels, dates, key hints, the model name and the prompt marker are monospace
  (Cascadia Mono on Windows; on iOS use SF Mono or Menlo).
- Header in the sidebar colour; the Windows window header (emblem + "Interfrange" left, controls right) is the model for a
  quiet top bar. Selected sidebar row: a hairline and brighter text, not a filled pill.
- **Loader:** the "Blocks" spinner (loading.dev, MIT): a 3x3 grid of rounded squares, each scaling 1 -> 0.3 -> 1 over
  760 ms, started in a diagonal sweep 130 ms apart (row+col), repeating every 1400 ms; tinted with the accent. Used beside
  "Working...", under a reply that is still arriving, while a chat opens, and while the app starts. Hold still under Reduce Motion.
- Motion is minimal: 150 ms ease on hover/press, menus grow from their trigger, the only loop is the loader and the pulsing
  "Working...". Respect Reduce Motion everywhere.
- **Sounds** (13 short wavs, under 0.6 s, quiet, made with earshot; `apps/windows/Assets/Sounds`, regenerate with
  `scripts/make-sounds.sh`): send, receive (first words arrive), done, error, newchat, model, steer, stop, copy, bot,
  connected, lost, attention. Played at about 30% volume, ~15% while the app is in front for receive/done. On/off in
  Settings. They are plain wav files: reuse them directly.
- Brand: `brand/emblem.svg`, `app-icon.svg`, `emblem-mono-*.svg`, `wordmark.svg`, `lockup-horizontal.svg`. The emblem is
  three rounded horizontal bars of decreasing length and opacity. Palette of the emblem: `#8DB8E8`, `#76A0CC`, `#5F87B0` on `#1A1918`.
  `scripts/make-icons.cjs` shows every size generated. Name: **Interfrange**.

## 8. iOS specifics you will need

- Bundle id used so far: `app.frange.mobile` (change it if you want; it is tied to your Apple team once signed).
- **Keychain** for the token. (The Expo build's trouble was an unsigned build with no keychain entitlements; a normal Xcode
  build signed with your team does not have that problem.)
- **App Transport Security:** the bridge is plain HTTP on a private network. The Expo app uses `NSAllowsLocalNetworking`
  plus an exception for `*.ts.net` (`NSExceptionDomains`, `NSIncludesSubdomains`, `NSExceptionAllowsInsecureHTTPLoads`).
  IP-address hosts are exempt from ATS. Do not use `NSAllowsArbitraryLoads`.
- `NSLocalNetworkUsageDescription` ("Interfrange connects to the bridge running next to Hermes on your PC.") for LAN addresses.
- `NSCameraUsageDescription` for the pairing QR and photos (`AVCaptureMetadataOutput` for QR; `PhotosPicker`,
  `UIDocumentPicker` for files).
- **Tailscale:** the phone must have the Tailscale app switched **on** (VPN badge in the status bar). Learned the hard way:
  the tailnet can list the phone as "online" while its VPN is off, so pings and connections fail with "Couldn't reach".
  `tailscale ping <phone-ip>` from the PC is the quick test. Use the PC's Tailscale IP (`100.x`) as the address.
- Generated cards and HTML previews: `WKWebView` with a non-persistent data store, JavaScript allowed only inside, a
  `WKScriptMessageHandler` that accepts exactly four messages (`sendPrompt{text}` <= 2000 chars, `openLink{url}` https only,
  `resize{height}`, `cardError{message}` which only shows a fixed line), no other bridge to the app, and navigation limited
  to the initial content. The document itself comes from FrangeKit's `WebDocument` (the contract shared by every client).
- Minimum iOS: the Expo build targets 16.4. A native app can choose; **iOS 17** gives you `@Observable` and is a sensible floor.
- Xcode: Expo SDK 58 needed 26.4+; for a native app use the current Xcode (Swift 6.x).

## 9. What went wrong with the Expo iPhone build (so you do not repeat it)

1. **First-launch crash.** With no saved pairing, the default route mounted the chat screen before the redirect to Connect.
   The chat screen uses CopilotKit hooks that need a provider which only exists once paired, so it threw
   `useCopilotKit must be used within CopilotKitProvider` and iOS closed the app. Fixed with protected routes in
   `apps/mobile/src/app/_layout.tsx`. The web app never hit it because it auto-pairs.
2. **Keychain hang.** An unsigned/re-signed build gets `-34018` ("neither application-identifier nor keychain-access-groups")
   from the keychain; the unhandled rejection left the app on a blank loading screen. Fixed with a try/catch and a private-file
   fallback (`apps/mobile/src/lib/pairing.ts`).
3. Both were found by running the app in a **simulator on GitHub's macOS runner**
   (`.github/workflows/ios-simulator-smoke.yml`: build, launch, 30 s liveness check, screenshot, logs, crash reports).
   On a Mac you can do the same locally and read the real crash log in Xcode.
4. After the fixes the simulator shows the Connect screen with no errors. **It has still never been run on a physical iPhone**:
   the user reported it "still crashing" on a device before these fixes were rebuilt in the final IPA. If the crash persists,
   take the crash log from the device (Settings > Privacy & Security > Analytics & Improvements > Analytics Data, or Xcode >
   Devices) before guessing.
5. Reasons to go native: the Expo UI never matched the Windows app, React Native's release build turns any unhandled JS
   exception into a crash, and the stack (Expo 58, RN 0.88, Reanimated, CopilotKit) is a lot of machinery for one chat screen.

## 10. Suggested native architecture (SwiftUI)

- **Targets:** one app target, `Interfrange`. Optional later: share extension, Live Activity for a running turn.
- **Layers:** `Bridge` (URLSession, Codable models, an `AsyncThrowingStream<RunEvent>` for the SSE run), `Store`
  (`@Observable` view models: `ChatModel`, `SidebarModel`, `PairingModel`), `Views`, `Design` (tokens above as `Color`/`Font`).
- **SSE:** `URLSession.bytes(for:)`, accumulate lines, split frames on blank lines, decode each `data:` JSON with a tolerant
  `RunEvent` enum (unknown `type` = ignore). Cancel the task on Stop; also call `/api/threads/interrupt`.
- **Chat model:** an array of items (`user`, `assistant`, `work(entries)`, `note`, `prompt`, `activity`). Mirror
  `ChatViewModel` (`ResetTranscript`, `EnsureWork`, `CloseWork`, `AddPrompt`, steer/redirect, `_heardReply` for sounds).
- **Markdown:** render with `AttributedString(markdown:)` for inline text; code blocks, tables and the Preview/Copy controls
  need a small block parser (the Windows app uses Markdig; `apps/mobile/src/components/Markdown.tsx` is a compact block parser to copy).
  A package such as swift-markdown-ui is fine if you prefer; keep the look (monospace code, hairline tables).
- **Token:** Keychain (`kSecClassGenericPassword`, `kSecAttrAccessibleAfterFirstUnlock`). Address in `UserDefaults`.
- **Pairing:** QR scan -> parse `hermescompanion://pair?host=&token=`; or manual address + token; verify with `GET /health`, then
  prove the token with an authenticated call (`GET /api/bots`) before saving. Normalize `host:port` to `http://host:port`.
- **Lists:** `List`/`LazyVStack` with stable ids and diffed updates; sidebar as a slide-over or a `NavigationSplitView` on iPad.
- **Sounds:** `AVAudioPlayer` per file, category `.ambient` so they respect the mute switch; honour a Settings toggle.
- **Haptics:** a light impact on send and on approval choices (the Windows app has none; this is an iOS-native gain).
- **Accessibility:** Dynamic Type, VoiceOver labels on every control (the Windows app gives each row a readable name), Reduce Motion.

### Build order (each step is demoable)

1. Pairing + keychain + `GET /health`, with the Connect screen in the Interfrange style.
2. Sessions list + open a conversation + render history (`HistoryBuilder` port) + plain markdown.
3. Send a message and stream the reply (SSE) with the loader, copy, folds ("Worked for N seconds").
4. Stop / steer / redirect, slash commands (`complete.slash`, `slash.exec`), model picker.
5. Bots section, attachments (picker, camera, paste), HTML Preview, generated cards (`WKWebView`).
6. Approvals and questions (`hermes_prompt_*`), sounds, haptics, Settings.
7. Coding agents (list, start, reopen, approvals; the events are identical to Hermes').
8. Polish, accessibility pass, TestFlight.

## 11. Verified vs not

**Verified live against a real Hermes (Windows app and bridge):** streaming, steer, redirect, stop, slash commands, bots (all 10
open and reply), history and titles, model picker and per-provider lists, HTML preview, generated cards (render + click), copy,
attachments path in the bridge, dead-bridge recovery, bad-token handling, coding agents (OpenCode, Devin), loader, header.
17 unit tests pass. `scripts/win-e2e.mjs` (16 checks) last ran 12/16 on the first full pass, then the four failures passed
individually after fixes; **one clean 16/16 run is still owed**, and it should be re-run since new sidebar sections were added.

**Not verified:** any phone build on a real iPhone; the Windows installer on a clean machine; the sounds (never listened to);
file dialogs in the Windows attach button; the web app's slash/model/attachments paths; Android at all.

## 12. Gotchas that cost time (all verified)

- `prompt.submit` needs a `submission_id` (the bridge supplies it). `session.create` rejects a hidden `messages` seed on this
  gateway, so the bridge appends a one-time private `[Companion app]...` note to a thread's first prompt (so Hermes answers
  inline instead of writing HTML files). Clients must strip it from displayed history.
- Steer/redirect/interrupt are fenced by an execution generation; the bridge learns and retries it. Do not call the gateway directly.
- Hermes keeps "live" and "stored" session lists; the bridge merges them. Titles upgrade a few seconds after the first reply.
- One bridge connection per Hermes profile; a bot's chat opened through the wrong connection returns `profile_mismatch` (fixed in the bridge).
- On Windows `localhost` can stall ~2.5 s (IPv6 first); use `127.0.0.1`. Does not apply to iOS but explains old latency notes.
- The Windows app must not use .NET trimming (crashes at startup binding the message list).
- Model lists are cached per Hermes profile; a profile without a provider key sees only an offline fallback list. Use
  `scripts/share-default-capabilities.py --apply --copy-keys` (it backs files up and never prints a value), then `?refresh=1`.
- Windows driving tips for UI tests: target the app by process id, foreground the window first (`scripts/foreground-frange.ps1`),
  and set `MSYS_NO_PATHCONV=1` in Git Bash.

## 13. Open items (nothing here has a date)

**Product**
- Native iPhone app (this handoff). Phone parity with Windows: sounds, redirect, slash, bots, agents.
- Coding agents: files/images TO agents (files FROM agents are done — they render inline in chat on every platform),
  approval modes, project picker and adding agents from the app, steering.
- Installed Windows app: a "Pair a phone" screen (address + QR) and bundling the web app into the installed bridge.
- DONE since this list was written: refresh button in the model picker (all apps), notifications (Android foreground-service
  notification with Stop + done/approval alerts; Windows toasts for approvals and finished replies), native Android app,
  thread deletion everywhere, model switching for coding agents, mobile settings (connection/jobs/skills).
- Still open: long-chat virtualisation; iPhone device pass for the Live Activity redesign and media rendering (compiles in CI,
  never visually checked); Android split-screen drag-and-drop not yet tried with real apps; signed Android release/Play listing.

**Release hygiene**
- Real code-signing certificate for Windows (the current package uses a development certificate trusted by `install-windows.ps1`).
- Install the MSIX on a clean machine. Remote access over HTTPS (Tailscale Serve or a tunnel) so the token never travels in clear text.
- Choose a licence (none yet). Trademark check for "Interfrange". Rotate any credential that was ever printed during development
  (a Penpot token appeared in a tool output). Decide whether to squash early history (it contains a committed build folder, since removed).
- CI: a workflow for `dotnet test`, typecheck/lint, and tagged releases that attach the installer and the IPA.

## 14. Day-one checklist on the Mac

1. Clone the repo; `pnpm install`; `npm --prefix apps/mobile install`.
2. Decide where Hermes + the bridge run. Easiest: leave them on the Windows PC and use its Tailscale IP from the Mac and the phone.
   Check `GET http://<pc>:8787/health` from the Mac.
3. Get the token from `~/.hermes-companion/bridge.json` on the PC (never commit it or paste it into chats).
4. Create `apps/ios/Frange.xcodeproj` (SwiftUI, your team, iOS 17+). Add the Info.plist keys from section 8.
5. Build steps 1-3 of section 10 and compare against the Windows app side by side.
6. Keep `apps/mobile` building until the native app replaces it; then retire the Expo iOS target and its workflows.

## 15. Where to look when stuck

- Protocol facts: `AGENTS.md`. The Hermes source on the PC: `%LOCALAPPDATA%\hermes\hermes-agent` (contracts in `tui_gateway/contracts/`).
- API client examples in three languages: `apps/windows/Services/BridgeClient.cs`, `apps/mobile/src/lib/bridge.ts`,
  `apps/bridge/src/server.ts` (the truth).
- A throwaway way to drive the bridge from a terminal: `curl -N -H "Authorization: Bearer $TOKEN" -H "Accept: text/event-stream"
  -H "content-type: application/json" -d '{"threadId":"<uuid>","runId":"<uuid>","state":{},"tools":[],"context":[],"forwardedProps":{},
  "messages":[{"id":"u1","role":"user","content":"hello"}]}' http://<pc>:8787/copilotkit/agent/hermes/run`
- ACP debugging: `npx tsx apps/bridge/scripts/acp-probe.ts <cmd> <args> -- "prompt"`.
