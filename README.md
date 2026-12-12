# Interfrange

Interfrange is one native app for [Hermes Agent](https://github.com/NousResearch/hermes-agent) and your coding agents —
OpenCode, Devin, Cursor, Claude Code, Codex, Antigravity, Freebuff — on **Windows**, **iPhone**, **Mac** and **Android**
(plus a **web** client), all talking to a private bridge that runs on your own PC. A calm, text-first design: one chat
column, hairlines instead of boxes, one soft blue accent. Everything Hermes does is here: streaming replies, tools,
approvals, files of any type, every past session from every surface, your bots, model switching, and generated
interactive UI — and the coding agents get the same chat, with their streaming, tools, plans and permission questions.

Interfrange was called Frange until December 2026; package identifiers, the Xcode project and a few internal names still carry the old name so existing installs, pairing and saved data keep working.

<p align="center">
  <img src="docs/screenshots/home.png" width="49%" alt="Home">
  <img src="docs/screenshots/chat.png" width="49%" alt="A conversation">
</p>
<p align="center">
  <img src="docs/screenshots/html-preview.png" width="49%" alt="Inline HTML preview">
  <img src="docs/screenshots/working.png" width="49%" alt="Working state">
</p>

> **Status: 1.0 pre-release, built in the open.** The Windows and Android apps are tested end to end against a real
> Hermes. The web app is tested in a browser. An earlier native build ran on an iPhone; the current Apple revision's
> live checks are pending. See [Status](#status) for what is proven and what is not, and the
> [Roadmap](#roadmap) for what comes next.

## Contents

[Install](#install) · [What it does](#what-it-does) · [How it works](#how-it-works) · [Status](#status) ·
[Roadmap](#roadmap) · [Run from source](#run-from-source) · [Development](#development) · [Troubleshooting](#troubleshooting) ·
[Security](#security) · [FAQ](#faq) · [Contributing](#contributing) · [Credits](#credits)

## Install

### Windows (x64)

Needs Windows 10 1809+ and [Hermes](https://github.com/NousResearch/hermes-agent) installed (`hermes gateway attach` must work).

1. From the [latest release](../../releases/latest) download `Interfrange-<version>-x64.msix`, `Interfrange.cer` and
   `install-windows.ps1` into one folder.
2. Right-click `install-windows.ps1` > **Run with PowerShell**. It asks for administrator rights once, to trust
   `Interfrange.cer`, then installs the package.
3. Open **Interfrange** from the Start menu. On first launch it starts its own bridge, finds Hermes and connects.

The package is signed with a development certificate (that is why step 2 trusts it first). Uninstall any time from
*Settings > Apps*. More: [`apps/windows/README.md`](apps/windows/README.md).

### iPhone and Mac (native)

The SwiftUI app in [`apps/apple`](apps/apple/README.md) requires iOS 17+ or macOS 14+. To build it, open
`apps/apple/Frange.xcodeproj` in Xcode 26.5 and run **Frange iOS** or **Frange macOS**. On iPhone, enable Live Activities
to see the Interfrange mark, live title, run phase and elapsed time on the Lock Screen and, on supported devices, in Dynamic Island;
approvals alert, and Done/Error stays for four minutes.

The **Apple app** GitHub Actions workflow compiles the FrangeKit tests, the macOS app and the iPhone app on every change and
publishes `Interfrange-unsigned-ipa`. It is unsigned: sign both the app and its embedded **FrangeWidgets** extension before
sideloading; see the [Apple build and signing guide](apps/apple/README.md#unsigned-ipa-and-sideloading). To create the same
artifact locally on a Mac, run `apps/apple/scripts/build-unsigned-ipa.sh`.

Run the bridge on the Hermes host (from Interfrange for Windows or with `pnpm start`). On your iPhone, scan the bridge's
pairing QR, or on either Apple platform paste its pairing link or enter `<host>:8787` and the token. Use the same
network or [Tailscale](https://tailscale.com) and allow local network access when prompted.

### Android / web

- **Android:** the native Kotlin app in [`apps/android`](apps/android/README.md) needs Android 9+. Download the
  `Interfrange-debug-apk` artifact from the **Android app** GitHub Actions workflow run (debug-signed; Android asks to allow
  installs from that source), or build with `apps/android/gradlew :app:assembleDebug` and `adb install`. It has been
  tested on Android 15 phones over Tailscale.
- **Web:** run the bridge and open the `Desktop` link it prints; use the browser's *Install app*. The Expo client in
  `apps/mobile` still serves the web app; its Android path is superseded by the native app.

## What it does

| | |
|---|---|
| **Talk** | Streaming replies; a Blocks loader the moment you press send, beside "Working…", under a reply that is still arriving, and while a chat opens. A folded "Worked for N seconds" line for thinking and tools; markdown, tables, code with copy. |
| **Steer** | Type while a reply runs. **Enter** adds a note to it (it reads it at its next tool result); **Enter again** redirects (stops, then sends it as a new message). **Stop** ends it. On the phone, Send steers and a hint offers "tap to redirect instead". |
| **Bots** | Every Hermes profile is a bot with one permanent chat ("Bot Chat", resolved by title, never by remembered id). Open any bot from the sidebar. All bots share your providers, MCP servers and models ([`share-default-capabilities.py`](scripts/share-default-capabilities.py)). |
| **Preview** | HTML and SVG replies render as the preview by default, with **Source** and **Copy** underneath. Scripts run, including the three/echarts/chart.js import map; while the block is still being written you get a quiet loader instead of scrolling code. |
| **Code** | Syntax highlighting in a muted palette, a language header, **Copy**, and a fold after 30 lines. |
| **Generated UI** | Hermes and the coding agents can answer with a `ui-spec` block: it renders as a live card (calculator, chart, comparison) in a sandbox, the same way on every app. A placeholder appears while the card is being written, text after it stays below it, a card can send a prompt or open a link when you tap something, and a card whose script fails says so. Nothing to install: the format travels with the first message of a chat. |
| **Attach** | Paste, drop or pick files of any type, and photos. Images shrink to 2048 px and upload as soon as they are attached; HEIC and other formats Hermes' vision path refuses arrive as files. Up to 25 MB each. Drag and drop works on every app. |
| **Files from Hermes** | When Hermes sends a file with a `MEDIA:` path (as it does on Telegram), you get the file itself: images inline with a viewer, audio you can play, anything else with Open and Save. Paths are checked with Hermes' own delivery rules plus Interfrange's, so credentials and system folders are never served. |
| **Files from coding agents** | Files an agent makes or sends render in the chat the same way: image, audio and resource content blocks arrive inline, and markdown links to local files (`![chart](out/chart.png)`, absolute paths, `file://` — relative ones resolve against the project) become real files when they pass the same checks. Web links and missing files stay plain text. |
| **Models** | Searchable, grouped by provider, per conversation, including coding agents' own model lists. Pick before the first message or mid-chat. |
| **Providers** | Connect supported providers, API keys and fallbacks. Custom OpenAI-compatible endpoints take an HTTP(S) API base URL + optional key; names, env vars and discovered models are configured automatically, existing names are retained on edit, and secrets are not echoed back. |
| **History** | Every session from desktop, TUI, CLI, Telegram…, grouped by real last activity, searchable, paged. Delete a conversation after confirming, or select several and delete them together (bot chats cannot be deleted; not while a reply runs). Titled by Hermes: your first words at once, a short summary a moment later. |
| **Rename conversation** | Eligible saved conversations can be renamed. Renames check current title + revision/generation; conflicts require refresh and review, and remote title updates refresh. **Bot Chat**, coding-agent sessions, local drafts and sessions with unknown authoritative titles are excluded. |
| **Slash commands** | Type `/` for the gateway's own completions (`/help`, `/status`, skills…); the output appears as a note. `/new`, `/clear`, `/model` are handled in the app. |
| **Approvals** | Questions and approvals appear inline and can be answered from any device. |
| **Notifications** | Windows shows a notification for approvals and for Done/Error when a reply finishes while Interfrange is not in front; clicking it opens that conversation. iPhone uses a Live Activity / Dynamic Island. Android shows an ongoing notification with a timer and Stop, keeps the reply streaming in the background, heads-up for approvals, and Done/Error when it finishes away from the app. |
| **Sound** | Thirteen short, quiet sounds (made with [earshot](https://github.com/Leonxlnx/earshot), under 0.6 s each): send, first words, done, error, new chat, model, steer, stop, copy, bot, connected, lost, attention. Quieter while you watch. Off in Settings. Built for Windows, Android and Apple. |
| **Coding agents** | Talk to the coding-agent CLIs installed on your PC from the same app: OpenCode, Devin, Cursor, Codex, Claude Code, Antigravity (agy), GitHub Copilot, Goose and any other [ACP](https://agentclientprotocol.com) agent (Freebuff runs in a terminal, below). Streaming text, thinking, tool calls with their arguments and results, plans, permission questions that appear as the same approval card, and model switching. Stop ends a turn. Threads reopen with their history. They work in a scratch folder or a project you list yourself (see below). |
| **Terminal agents** | An agent that is a terminal program rather than an ACP server (Freebuff) opens in a real interactive terminal inside the chat: your keystrokes go to the program on your PC, with an Esc/Tab/arrows/Ctrl+C key row on the phone. The terminal survives leaving the thread and reconnecting; deleting the thread ends it. |
| **Stays connected** | If the network drops under a reply (Wi-Fi to LTE, a tunnel flap), the app says "Reconnecting…", retries for about 30 seconds and picks the reply back up, because the bridge keeps the turn running. Windows shows a status line (connection, who you are talking to, the model); phones show a banner only when the PC cannot be reached. A small dot in the sidebar marks threads that are running. |
| **Tool details** | Tool calls fold to one line; open one for its arguments and output, with **Show full details** for long output. Reopened threads keep their tool output: it stays on your PC until you open the fold, so long chats open lighter. |
| **Settings** | Connection, sounds, notifications, scheduled jobs (pause/resume), installed skills. **Change address or token** checks a replacement before replacing an existing pairing; a blank token keeps the current one, and no explicit disconnect is required. On Windows, **Pair a phone** shows a pairing code for each address the PC can be reached on. |
| **Restart Hermes** | Windows Settings can restart the local Hermes gateway, optionally reopen the conversation that was active before restarting after a successful restart; no interrupted or partially executed turn is replayed. Requires native Hermes `POST /api/restart`. |

Windows extras: a custom header in the app's colour, `Ctrl+N` new chat, `Ctrl+K` search, `Ctrl+B` sidebar, `Esc` stop,
`Tab` takes the first slash completion, a window that collapses its sidebar below 900 px, and respect for Windows'
"animation effects" setting (everything holds still when it is off).

## How it works

```
Interfrange (Windows) ─┐
iPhone / Mac ─────┤
Android ──────────┼──HTTP + SSE (bearer token)──▶ bridge (Node) ──hermes-gateway-v1 (WebSocket)──▶ Hermes gateway
web app ──────────┘                                    │
                                                       └─ one connection per profile (bots)
```

- **Bridge** (`apps/bridge`): the only thing that speaks Hermes' native gateway protocol. It attaches with
  `hermes gateway attach` (tickets are single-use), turns Hermes events into AG-UI/CopilotKit events, stages uploads,
  serves the web app, and keeps one connection per Hermes profile so each bot is reached as itself. It builds into one
  executable (`pnpm --filter @hermes-companion/bridge exe`, Node single-executable via esbuild) that the Windows
  installer ships and starts when the saved address is this PC.
- **Coding agents** (`apps/bridge/src/acp*.ts`, `agents.ts`): the bridge also speaks ACP, the Agent Client Protocol, which is
  JSON-RPC over an agent process's stdin/stdout. It starts each agent on demand (one process per agent), opens sessions,
  sends prompts and turns the agent's streamed updates into the same events a Hermes turn produces, so every app renders
  them unchanged. The agent runs in its own process with its own login, tools and sandbox; Interfrange offers it no filesystem or
  terminal. Built-in launch lines (pinned) cover OpenCode, Devin, Cursor, Codex, Claude Code, Antigravity (agy), GitHub Copilot and
  Goose; whatever is installed shows up. The client is about 200 lines with no new dependency.
- **Terminal agents** (`terminal.ts`, `terminal-page.ts`): an agent marked `transport: "terminal"` (Freebuff is built in) is run
  by the bridge in a pseudo-terminal (`node-pty`, ConPTY on Windows) and shown with xterm.js at `/terminal`, which every client
  loads in a web view. The page is public but holds no secrets; it takes the thread id and token from the URL fragment and
  removes them at once, and every `/api/terminal/*` call needs the bearer token. The client picks neither command nor folder,
  and the child does not inherit the bridge's credentials: variables named like `*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`,
  and the bridge's own `FRANGE_*`/`BRIDGE_*`/`FUSION_*`/`OPENROUTER_*` settings are removed from its environment. The packaged
  bridge ships `node-pty` and xterm beside the executable.
- **Windows app** (`apps/windows`): WinUI 3 / Windows App SDK in C#. Pure HTTP client of the bridge. Generated UI and HTML
  previews render in WebView2 with devtools, context menus and host objects off, https-only links, and a size cap.
- **Native Apple app** (`apps/apple`): SwiftUI for iPhone and Mac, a shared Swift protocol package, and a WidgetKit Live Activity extension on iOS.
- **Native Android app** (`apps/android`): Kotlin + Jetpack Compose, minSdk 28, with a foreground-service notification that keeps replies streaming in the background.
- **Web client** (`apps/mobile`): Expo SDK 58 (React Native 0.88). Its Android and iOS paths are superseded by the native apps.
- **Brand** (`brand/`): emblem, app icon, mono variants, outlined wordmark, lockup, all as vectors; icons for every
  platform are generated from them.

Facts about the Hermes gateway that shaped this (and cost time) are in [`AGENTS.md`](AGENTS.md); what a new platform
needs is in [`docs/PLATFORM-HANDOFF.md`](docs/PLATFORM-HANDOFF.md). Picking the project up on another machine, or building the native iPhone app: [`HANDOFF.md`](HANDOFF.md).

## Status

What has actually been exercised, not what is merely written. **Tested** = driven against a real Hermes and seen working.
**Built** = compiles and typechecks, not exercised. **-** = not there.

| Area | Windows | Web | Android | iPhone/Mac | Expo phone client |
|---|---|---|---|---|---|
| Chat, streaming, markdown, copy | Tested | Tested | Tested | Built (CI) | Built |
| Steer, redirect, stop | Tested | Tested | Tested | Built (CI) | Built |
| Bots (all 10 profiles open and reply) | Tested | Tested | Tested (opened) | Built (CI) | Built |
| Coding agents: start, stream, tool calls, reopen | Tested (OpenCode) | Tested (fake agent) | Tested (Antigravity) | Built (CI) | Built |
| Slash commands | Tested | Built | Tested | Built (CI) | Built |
| Model picker, per-provider lists | Tested | Built | Tested | Built (CI) | Built |
| History, search, titles | Tested | Tested | Tested | Built (CI) | Built |
| Conversation delete | Built | Built | Tested | Built (CI) | Built |
| Attachments (pick, paste, drop) | Built (file dialog not driven) | Built | Tested (photo/file pickers; drop built) | Built (CI) | Built |
| HTML/SVG preview, scripts | Tested | Tested | Tested | Built (CI) | Built |
| Preview-first HTML, code highlighting, 30-line fold | Tested | - | Tested | Built (CI) | - |
| Files from Hermes (`MEDIA:`) | Tested | Built | Tested (inline image, PDF opens, protected file stays unshared) | Built (CI) | - |
| Files from coding agents | Tested (Antigravity end to end) | - | Tested (test agent on device; real agent through the bridge) | Built (CI) | - |
| Settings: jobs, skills, connection | Tested | - | Tested | Built (CI) | - |
| Terminal agents (Freebuff) | Built (bridge tested: 17-check script, real Freebuff) | - | Built | Built (CI) | - |
| Reconnect after a dropped stream | Built (unit-tested logic) | - | Built (unit-tested logic) | Built (CI, unit-tested logic) | - |
| Status line, running dots, offline banner | Header tested (screenshot); dots built | - | Built | Built (CI) | - |
| Generated UI cards | Tested (render + click; the current card document is run in the browser engine by a test) | Built | Built | Built (CI) | Built |
| Cards from coding agents | Built (test agent end to end through the bridge) | - | Built | Built (CI) | - |
| Pair a phone from Settings | Built (the code is decoded back to the link by a test; not yet scanned by a phone) | - | - | - | - |
| Loading states (Blocks) | Tested | Tested | Tested | Built (CI) | Built |
| Notifications | Built | - | Tested (approval alert not) | Built (CI) | - |
| Sounds | Built (never listened to) | - | Built | Built (CI) | - |
| Dead bridge, recovery, bad token | Tested | Built | Built | Built (CI) | Built |
| Narrow window / shortcuts / header | Tested | - | - | - | - |
| Installer | Built, signed (clean-machine install **not** tested) | - | Debug APK from CI (a local build of the same code was tested) | Unsigned IPA built in CI | - |

Android was exercised on two Android 15 phones over Tailscale. For iPhone and Mac, the current revision is compiled by the
**Apple app** workflow (FrangeKit tests, macOS app and iPhone app); an earlier native build ran on an iPhone, and live checks
for this revision are pending. See the [Apple checklist](apps/apple/TODO.md).

Windows has 60 unit tests and a 19-check end-to-end script that drives the real window (`scripts/win-e2e.mjs`).
Last full run: all 19 passed in one go. The two checks that stop the bridge are skipped unless you set `KILL_BRIDGE=1`,
so the script can run while phones use the same bridge. It only ever deletes conversations it created itself.

### Fusion routing

In a Hermes conversation, open the model picker and choose **Use Hermes pair** to enable Fusion for that chat. The pair comes from the default Hermes model and delegation settings; you can also choose two models manually. Selecting a single model later switches that chat back to manual mode.

Fusion uses `perplexity/pplx-decider-v1.3:free` on OpenRouter to choose a model for each request. Add `OPENROUTER_API_KEY` to the bridge environment or the default Hermes profile's `.env` file. The classifier receives the current text and up to two recent messages; attachments and messages that look sensitive stay on the lead. If earlier context is too long or looks sensitive, it is omitted from the decision request: standalone messages can still route to the sidekick, while ambiguous follow-ups stay on the lead. If the classifier is unavailable or uncertain, the lead handles the request. The composer shows the model selected for the turn. Delegation, when needed, happens after selection.

Fusion routing is separate from Hermes plugin guidance: installing the plugin alone does not enable automatic routing. Fusion settings are per chat and do not change the Hermes profile's default model or delegation settings.

### Known limits

- **A note trails your first message.** Hermes believes it is inside its Desktop app and writes HTML files. Interfrange
  appends a private `[Companion app]…` note to a chat's first message so it answers inline instead, and so it knows the
  format of a generated card. The gateway refuses a hidden seed message on this build, so the note is visible to Hermes
  (and could be repeated if asked point-blank). Interfrange strips it from what you see. A coding agent gets a similar note
  with the first message of a new thread; it is sent to the agent but never stored in the thread.
- **The Windows bridge is HTTP, bound to all interfaces.** Fine on your LAN or Tailscale; do not expose it. See [Security](#security).
- **Long chats are capped to the last 200 items** when opened (the list is not virtualised yet); a bot's permanent chat
  can run to thousands of rows.
- **The installed Windows app's bridge does not serve the web app** (the web build is not bundled). The phone apps do
  not need it: pair them from **Settings → Pair a phone** on Windows. That pairing code is new and has been decoded by
  a test, not yet scanned by a phone.
- **A coding agent's reply is saved when its turn ends.** If the connection drops mid-turn, the app keeps what is on
  screen and shows the finished reply when the turn completes; a different device that opens the thread meanwhile sees it
  running but not the text so far. Reconnecting is tested as logic, not yet over a real network switch.
- **Model lists are cached by Hermes per profile.** After adding a provider key, use **Refresh** in any app's model
  picker to ask every provider again.
- A bot that has never had a permanent chat gets one created on first open. That path worked for the profiles tried here
  but is untested for profiles the gateway does not serve.
- **Coding agents are new.** Verified end to end with OpenCode and Devin through the bridge, a test agent for
  permission questions and Stop, and Antigravity on the phone; Cursor and Codex answered a test prompt through the same
  client. Claude Code's adapter starts but needs `claude auth login` on the PC. Model choice works from the app. Not yet:
  files and images sent to an agent, steering a running turn (ACP has no equivalent), and picking a project from the app.
  Adapters for Claude Code and Codex download from npm on first use (pinned versions).

## Roadmap

The full list, with what is done and what is only built, is in [`ROADMAP.md`](ROADMAP.md). In short:

- **Just shipped:** generated cards that behave the same on every app (placeholder while a card is written, text in the
  right order, repaired card data, a visible script-error line, tap-only actions), cards from coding agents, cards
  without installing a skill, and pairing a phone from the installed Windows app.
- **Getting to 1.0:** verification on real devices. The iPhone and Mac build against a live bridge, an Android pass over
  what is new, a phone scanning the Windows pairing code, a clean-machine Windows install, and a real coding agent
  drawing a card.
- **Next:** automatic releases, trusted signing, TestFlight and a signed Android build, more for coding agents (files,
  approval modes, projects, diffs), safe access away from home, self-updating on Windows.
- **Then:** generated UI further (open a card on its own, cards that keep their state, native pieces for common
  results, a light theme through the same variables), long conversations, approvals that show their scope, replayable
  streams, accessibility, Windows on ARM.

These are priorities, not promises: there are no dates, and the order can change as people use it. If something matters
to you, or something is missing, [open an issue](../../issues) and say so.

## Run from source

Needs Node 22+, pnpm, and Hermes installed.

```bash
pnpm install
npm --prefix apps/mobile install
pnpm build:web          # the web app the bridge serves
pnpm start              # the bridge: prints a QR code, pairing links and the token
```

- **Windows app:** `cd apps/windows && winapp run . --detach` (needs the [WinApp CLI](https://github.com/microsoft/WinAppCli),
  .NET 10 SDK and Developer Mode). Release: `winapp run . -c Release --detach`.
- **Android app:** `apps/android/gradlew :app:assembleDebug` then `adb install` (or grab `Interfrange-debug-apk` from CI).
- **Web / desktop window:** open the `Desktop` link the bridge prints, or `pnpm desktop`.
- **iPhone / Mac:** see the [native SwiftUI setup guide](apps/apple/README.md).
- **Expo client:** `cd apps/mobile && npx expo start` for the web app; its Android path is superseded.

## Development

```
apps/windows/          Native WinUI 3 app (C#); tests in apps/windows.tests (60, xUnit, linking the real source)
apps/android/          Native Kotlin + Compose app; JVM tests in apps/android/app/src/test (71)
apps/bridge/           Node bridge (TypeScript): gateway + ACP agents -> AG-UI, media, terminals, uploads, pairing, one-file exe build
integrations/          hermes-ui: the Hermes skill with the full guide to generated cards (optional; copy it into
                       <Hermes home>/skills). hermes-alibaba-image: a Hermes plugin for Alibaba Token Plan image generation
apps/apple/            Native SwiftUI iOS/macOS app, FrangeKit tests, and iOS widget extension
apps/mobile/           Expo web client. npm, not pnpm: Metro and pnpm symlinks do not mix
packages/hermes-gateway/  vendored subset of Hermes' gateway client + generated contract (MIT, see LICENSE-upstream)
brand/                 logo vectors; apps/windows/Assets/Brand holds the generation sources
scripts/               icons, sounds, installer, profile sync, end-to-end tests
docs/                  PLATFORM-HANDOFF.md, screenshots
HANDOFF.md            moving to macOS and a native iPhone app: API, events, design, what is verified, open items
.github/workflows/     android.yml, apple.yml, ios-unsigned.yml, ios-simulator-smoke.yml
```

| Command | What it does |
|---|---|
| `pnpm typecheck && npm --prefix apps/mobile run lint` | typecheck bridge/packages and lint the Expo app |
| `dotnet test apps/windows.tests/Frange.Tests.csproj` | Windows unit tests |
| `cd apps/android && gradlew testDebugUnitTest lintDebug` | Android unit tests and lint |
| `cd apps/bridge && npx tsx scripts/media.test.ts` (also `acp-media`, `acp-resume`, `terminal-env`, `ui-spec`, `thread-history`) | bridge tests: media rules, agent files, resuming a running agent turn, terminal environment, generated cards and pairing, thread history and on-demand tool output (50, 15, 8, 18, 35, 12 checks) |
| `cd apps/bridge && npx tsx ../../scripts/thread-open-compare.ts` | opens real threads through the live bridge and a throwaway one running this checkout: same rendering, and how long each open takes |
| `node scripts/card-shell-check.mjs <card.html>…` | runs a card document in the real browser engine (Edge): fails on a page error, a missing helper, or a start-up script that did not run |
| `node scripts/terminal-e2e.mjs` | 17 checks of the terminal against a throwaway bridge and the real Freebuff (isolated port and data dir) |
| `node scripts/win-e2e.mjs` | 19 end-to-end checks driving the real Windows app (needs it built and Hermes running; `ONLY="regex"` runs a subset) |
| `node scripts/win-smoke.mjs` | the quick 6-check version |
| `node scripts/make-icons.cjs` | every icon size from `brand/` |
| `bash scripts/make-sounds.sh` | the sound family, one earshot command each |
| `pnpm --filter @hermes-companion/bridge exe` | the bridge as one executable |
| `winapp package ./Hermes.csproj -c Release --arch x64 --cert <pfx> --output <msix>` | the signed Windows package |
| `python scripts/share-default-capabilities.py [--apply] [--copy-keys]` | give every bot the default profile's providers, MCP servers and provider keys (dry run unless `--apply`; backs every file up; never prints a value) |

Notes that will save you an afternoon (details in [`AGENTS.md`](AGENTS.md) and [`apps/windows/README.md`](apps/windows/README.md)):

- **Never** turn on .NET trimming for the Windows app: the trimmed build crashes at startup binding the message list.
- `localhost` can stall a request for ~2.5 s on some PCs (IPv6 first); the app talks to `127.0.0.1`.
- Canonical `session.steer` takes `execution_generation` and refuses `submission_id`; the bridge probes the next generations.
- `session.create` refuses a `messages` seed on this gateway.
- Driving the app with `winapp ui`: target it by process id (the bundled bridge is also called `frange-bridge`), bring the window
  to the foreground before sending keys (`scripts/foreground-frange.ps1`), and set `MSYS_NO_PATHCONV=1` in Git Bash so `/commands`
  are not turned into paths.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Stuck on "starting" | The bridge could not reach Hermes. Run `hermes gateway attach --json` yourself; Hermes must be installed and on `PATH`. |
| "Couldn't open that conversation — profile_mismatch" | An older build asking the wrong gateway connection for a bot's chat. Update; the bridge keeps one connection per profile now. |
| A bot lists only a few models (e.g. 2 NVIDIA models) | That profile has no key for the provider, so Hermes shows an offline fallback. Run `share-default-capabilities.py --apply --copy-keys`, then refresh the model list. |
| Everything feels a couple of seconds slow on Windows | An older build using `localhost`. Update (it uses `127.0.0.1` now). |
| Shortcuts stop working after hiding the sidebar | Fixed in current builds; update. |
| The installer says the publisher is unknown | It is signed with a development certificate. Run `install-windows.ps1`, which trusts `Interfrange.cer` first. |
| The iPhone cannot reach the bridge | Same Wi-Fi or Tailscale; the PC's firewall must allow port 8787; iOS asks for local-network permission the first time: allow it. |
| The token is rejected | Delete `~/.hermes-companion/bridge.json` and restart the bridge to mint a new one, then pair again. |
| Preview shows a blank frame | The page may need the network (scripts from a CDN) or be a fragment that draws nothing; open the code and check it stands alone. |

## Security

The token is the only lock. The bridge binds `0.0.0.0` so phones can reach it, and the connection is plain HTTP: do not
expose the port to the internet; put it behind Tailscale or a TLS tunnel. Regenerate the token by deleting
`~/.hermes-companion/bridge.json`. Uploaded files sit in the OS temp dir until their turn consumes them (max 1 hour).
CopilotKit telemetry is disabled.

Generated cards and previews run in an isolated web view with the same rules on every app: no host objects, no devtools
or context menu, and a content policy that allows inline code and `https:` only (no plain-http requests, frames or form
posts). The only messages a card can send are *send a prompt*, *open a link*, *report my height* and *a script failed*.
A prompt or a link needs a tap first, links open only if they are `https://`, and prompt text is length-limited. On
Windows and the web the tap check runs inside the page, so it stops a card that tries to send by itself rather than one
written to get around it; the app still validates every message. Text a card reports about its own error is never shown.

`scripts/share-default-capabilities.py --copy-keys` copies provider keys between profile `.env` files and MCP server
definitions (which may carry tokens) between profile `config.yaml` files. It is additive, backs every file up first as
`*.bak-<time>`, never overwrites, and never prints a value. Hermes profiles are islands on purpose: use it only if you want
your bots to share your accounts. Do not commit `.env`, `*.pfx` or `bridge.json` (the `.gitignore` already excludes them).

**Coding agents run on your PC with that agent's own permissions.** Starting a thread and answering its permission questions
from a phone is as powerful as sitting at the keyboard, so treat the token accordingly. The API can only pick an agent id and a
project name from a list: it cannot add a command or point an agent at an arbitrary folder. Both come from the built-in table
or from `~/.hermes-companion/agents.json`, which you edit on the PC:

```json
{
  "agents":   [{ "id": "mine", "name": "My agent", "command": "my-agent", "args": ["acp"] }],
  "projects": [{ "name": "frange", "path": "C:/Users/me/code/frange" }]
}
```

Threads start in `~/.hermes-companion/workspace` ("Scratch") unless a project is chosen.

Report a vulnerability privately via the repository's *Security* tab rather than a public issue.

## FAQ

**Why a bridge at all?** Hermes' gateway speaks newline-delimited JSON-RPC over a ticketed WebSocket whose tickets are minted
on the machine Hermes runs on; a phone cannot mint one, and CopilotKit-style clients want an AG-UI endpoint. One bridge solves both
and keeps the protocol knowledge in one place.

**Does it work with a remote Hermes?** The bridge must run next to Hermes (it needs `hermes gateway attach`). Clients can be
anywhere that can reach the bridge.

**Why is the iOS app an unsigned IPA?** Apple only lets signed apps run, and signing needs an Apple account. Giving you the
unsigned build lets you sign it with yours. The [native build script](apps/apple/README.md#unsigned-ipa-and-sideloading)
runs on a Mac with Xcode.

**Why Plus Jakarta Sans and that blue?** The wordmark is outlined from Plus Jakarta Sans 500 (SIL OFL); the palette
(`#1A1918` charcoal, `#D6D3C8` ink, `#8DB8E8` sky blue) is listed in [`docs/PLATFORM-HANDOFF.md`](docs/PLATFORM-HANDOFF.md).

**Why not trim / AOT the Windows app?** CsWinRT cannot marshal the collections bound to the UI once trimmed; it crashes at start.

## Contributing

Issues and pull requests are welcome. Please:

1. Run the checks that match what you touched (table above) and say what you ran and what you could not.
2. Keep changes small and in the style of the surrounding code; the Windows app follows the WinUI conventions in
   [`apps/windows/AGENTS.md`](apps/windows/AGENTS.md), and the Expo client follows [`apps/mobile/AGENTS.md`](apps/mobile/AGENTS.md).
3. Do not claim a feature works unless you saw it work; the [Status](#status) table is meant to stay honest.
4. Where an AI assistant wrote or substantially shaped a change, keep its `Co-Authored-By` trailer in the commit message.

## Credits

Created by [Sifat Bhatia](https://github.com/sifatbhatia), built together with
[Devin](https://devin.ai) (Cognition's AI software engineer), who is credited as co-author on the commits.

Built on [Hermes Agent](https://github.com/NousResearch/hermes-agent) (MIT: the gateway contract and client code in
`packages/hermes-gateway`), [Expo](https://expo.dev) and React Native, the Windows App SDK and WinUI 3,
[CopilotKit](https://copilotkit.ai) / AG-UI, [loading.dev](https://loading.dev) (MIT: the Blocks loader),
[earshot](https://github.com/Leonxlnx/earshot) (MIT: the sounds), [Penpot](https://penpot.app) (the logo was drawn there),
and Plus Jakarta Sans (SIL OFL).
