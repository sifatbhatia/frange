# Interfrange

Talk to [Hermes Agent](https://github.com/NousResearch/hermes-agent) and the coding agents
on your PC from Windows, iOS, Android or the web. Start a task at your desk, review a tool
call on your phone and come back to the same thread. The agents keep running on your PC.

[Try the preview](#try-the-preview) · [Install](#install) · [What changed](#what-changed) ·
[Build from source](#run-from-source) · [Security](#security) · [Status](#status)

<picture>
  <source media="(max-width: 560px)" srcset="docs/screenshots/interfrange-phone.png">
  <img src="docs/screenshots/interfrange.png" width="100%" alt="Interfrange's landing page with a sample conversation turning six commits into release notes">
</picture>

## Try the preview

With Node 22.12+ installed, run these commands from the repository root:

```sh
npm --prefix apps/web ci
npm --prefix apps/web run build:site
npm --prefix apps/web run preview:site
```

Open [the homepage](http://127.0.0.1:4196/) and switch between the six sample conversations.
You can replay a reply, expand its tool call or pause the waves. The samples and
[brand guide](http://127.0.0.1:4196/guide/) run without a Hermes installation.

**Connect on web** opens [the pairing screen](http://127.0.0.1:4196/app/). To use your own
conversations you need a compatible private Hermes endpoint. Check the address before
choosing **Connect**. Pasting a pairing link fills the form but does not contact the host.
The browser keeps the token in memory until you disconnect, reload or close the tab.
See the [web setup guide](apps/web/README.md) for hosting and network requirements.

## What changed

- **Pair from anywhere:** the [optional OpenTunnel helper](apps/remote/README.md)
  gives a phone a single-use invitation. Confirm on the PC and revoke individual
  devices. The ordinary private pairing flow remains separate.
- **Rooms and agents:** create and refresh rooms, keep unsent edits, and select
  models advertised by the current ACP session. Freebuff owns its terminal picker.
- **Interactive comparisons:** [a bounded scale control](docs/design/streaming-comparisons.md)
  can arrive before the answer finishes. Its value stays on this client.
- **Tool calls:** expand a search to see the query and sources, a task update to see one
  list with statuses, or a skill to read an excerpt. The raw input and output are still available.
- **Long conversations:** Windows and web start with the newest 60 rows. Load older history
  when you need it. Reopening a thread preserves the order of text and tool calls.
- **Interrupted replies:** after an accepted request loses its stream, the browser checks
  the running turn and reloads the result without sending the prompt again.
- **Phone builds:** iOS and Android share the [ReactLynx interface](apps/lynx/README.md).
  Release CI builds it once, compares both embedded copies and checks the iOS app icon
  metadata and compiled asset catalog inside the IPA.

These are changes in source. The [published prereleases](../../releases) are snapshots
of their own tags. Check [verification status](#status) before installing.

## Install

### Windows (x64)

The current [prereleases](../../releases) provide an **unsigned MSIX** for Windows 10 1809+
and Windows 11. It requires a trusted signature before installation. The package includes the
.NET and Windows App SDK runtimes, not a Hermes server. See the [Windows guide](apps/windows/README.md).

### iOS

The [iOS 27+ host](apps/ios/README.md) runs the same ReactLynx chat as Android. The unsigned
IPA needs signing and a provisioning profile before device installation. Pair via QR, a
pairing link or a reachable private host address and token. Allow local-network access.

### Separate SwiftUI project (not the current release IPA)

The SwiftUI app in [`apps/apple`](apps/apple/README.md) requires iOS 17+ or macOS 14+. To build it, open
`apps/apple/Frange.xcodeproj` in Xcode 26.5 and run **Frange iOS** or **Frange macOS**. On iPhone, enable Live Activities
to see the Interfrange mark, live title, run phase and elapsed time on the Lock Screen and, on supported devices, in Dynamic Island;
approvals alert, and Done/Error stays for four minutes.

The **Apple app** GitHub Actions workflow compiles the FrangeKit tests, the macOS app and the iPhone app on relevant changes and
publishes `Interfrange-unsigned-ipa`. It is unsigned: sign both the app and its embedded **FrangeWidgets** extension before
sideloading; see the [Apple build and signing guide](apps/apple/README.md#unsigned-ipa-and-sideloading). To create the same
artifact locally on a Mac, run `apps/apple/scripts/build-unsigned-ipa.sh`.

### Android / web

- **Android 9+:** the [debug APK](apps/android/README.md) installs as Interfrange Lynx
  (`app.frange.mobile.lynx`), separately from the regular app.
- **Web:** the [browser client](apps/web/README.md) is a static React app. Serve the
  extracted ZIP at the root of a trusted local origin or use `npm run web` after building.
  The release ZIP contains the client only. Use the [combined build](#try-the-preview) for the homepage and guide.

## What it does

Features vary by client and host. The catalog includes earlier native clients; in particular,
the widget and Live Activity belong to `apps/apple`, not the new `apps/ios` host.

| | |
|---|---|
| **Talk** | Follow a streaming reply, expand the work behind it and copy code. Activity indicators distinguish thinking, using a tool, writing and waiting for input. |
| **Steer** | Type while a reply runs. **Enter** adds a note to it (it reads it at its next tool result); **Enter again** redirects (stops, then sends it as a new message). **Stop** ends it. On the phone, Send steers and a hint offers "tap to redirect instead". |
| **Bots** | Every Hermes profile is a bot with one permanent chat ("Bot Chat", resolved by title, never by remembered id). Open any bot from the sidebar. All bots share your providers, MCP servers and models ([`share-default-capabilities.py`](scripts/share-default-capabilities.py)). |
| **Preview** | HTML and SVG replies render as the preview by default, with **Source** and **Copy** underneath. Scripts run, including the three/echarts/chart.js import map; while the block is still being written you get a quiet loader instead of scrolling code. |
| **Code** | Syntax highlighting in a muted palette, a language header, **Copy**, and a fold after 30 lines. |
| **Generated UI** | The native fork can stream declarative comparisons to all four interfaces. General HTML cards wait for a complete block and require a client with a sandboxed renderer. The shared iPhone interface does not yet render general HTML cards. |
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
| **Tool details** | Open the summary first, then inspect the original arguments and output. On hosts with lazy tool results, reopening a conversation does not fetch every result up front. |
| **Settings** | Connection, sounds, notifications, scheduled jobs (pause/resume), installed skills. **Change address or token** checks a replacement before replacing an existing pairing; a blank token keeps the current one, and no explicit disconnect is required. On Windows, **Pair a phone** shows a pairing code for each address the PC can be reached on. |
| **Restart Hermes** | Windows Settings can restart the local Hermes gateway, optionally reopen the conversation that was active before restarting after a successful restart; no interrupted or partially executed turn is replayed. Requires native Hermes `POST /api/restart`. |

Windows extras: a custom header in the app's colour, `Ctrl+N` new chat, `Ctrl+K` search, `Ctrl+B` sidebar, `Esc` stop,
`Tab` takes the first slash completion, a window that collapses its sidebar below 900 px, and respect for Windows'
"animation effects" setting (everything holds still when it is off).

## How it works

```
WinUI 3 (Windows) ────┐
ReactLynx (iOS) ──────┤
ReactLynx (Android) ──┼──HTTP + SSE (bearer token)──▶ Hermes Edge :8787 ──▶ Frange API :8788
React (web) ──────────┘
```

- **Current endpoint:** `apps/edge` fronts the native Python Frange API in the Hermes host.
  Only the host manages gateway sessions. The browser app is served separately.
- **Legacy Node bridge** (`apps/bridge`): retained for older clients. The following ACP
  and terminal implementation notes describe that bridge.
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
- **Phone clients** (`apps/ios`, `apps/android`): native shells embed `apps/lynx` and supply platform capabilities.
- **Web client** (`apps/web`): React and Vite, using the shared TypeScript protocol and transcript code.
- **Brand** (`brand/`): emblem, app icon, mono variants, outlined wordmark, lockup, all as vectors; icons for every
  platform are generated from them.

Facts about the Hermes gateway that shaped this (and cost time) are in [`AGENTS.md`](AGENTS.md); what a new platform
needs is in [`docs/PLATFORM-HANDOFF.md`](docs/PLATFORM-HANDOFF.md). Picking the project up on another machine, or building the native iPhone app: [`HANDOFF.md`](HANDOFF.md).

## Status

| Target | Checked locally on this source snapshot | Separate checks |
|---|---|---|
| Windows | Release tests and unsigned x64 MSIX | Signing and clean-machine installation |
| Web | Standalone and combined builds, browser fixtures, keyboard navigation and reduced motion | Live endpoint and other browser engines |
| Android | Shared UI typecheck, tests and bundle | Native Gradle checks, APK and device run |
| iOS | Shared UI typecheck, tests and bundle | Xcode archive, IPA check, signing and icon on an iPhone |

Check [Actions](../../actions) for the exact revision and [release CI](docs/RELEASE-CI.md)
for signing requirements. A passing JavaScript suite does not verify a native phone build.
The iOS icon change needs a new IPA; it cannot update an existing installation.

<details>
<summary>Historical checks for earlier Windows, Expo, Compose and SwiftUI clients</summary>

**Tested** = driven against a real Hermes and seen working.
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

</details>

### Fusion routing

In a Hermes conversation, open the model picker and choose **Use Hermes pair** to enable Fusion for that chat. The pair comes from the default Hermes model and delegation settings; you can also choose two models manually. Selecting a single model later switches that chat back to manual mode.

Fusion uses `perplexity/pplx-decider-v1.3:free` on OpenRouter to choose a model for each request. Add `OPENROUTER_API_KEY` to the bridge environment or the default Hermes profile's `.env` file. The classifier receives the current text and up to two recent messages; attachments and messages that look sensitive stay on the lead. If earlier context is too long or looks sensitive, it is omitted from the decision request: standalone messages can still route to the sidekick, while ambiguous follow-ups stay on the lead. If the classifier is unavailable or uncertain, the lead handles the request. The composer shows the model selected for the turn. Delegation, when needed, happens after selection.

Fusion routing is separate from Hermes plugin guidance: installing the plugin alone does not enable automatic routing. Fusion settings are per chat and do not change the Hermes profile's default model or delegation settings.

### Known limits

- **A note trails your first message.** Hermes believes it is inside its Desktop app and writes HTML files. Interfrange
  appends a private `[Companion app]…` note to a chat's first message so it answers inline instead, and so it knows the
  format of a generated card. The gateway refuses a hidden seed message on this build, so the note is visible to Hermes
  (and could be repeated if asked point-blank). Interfrange strips it from what you see.
- **Private pairing needs a reachable private endpoint.** The website does not relay traffic to your PC.
  For a phone without a VPN, [Pair from anywhere](apps/remote/README.md) uses a separate, opt-in
  device gateway. It does not forward terminal control, raw RPC, media downloads or administration.
- **Long chats** open on the newest rows. Windows and web initially mount up to 60 rows and let you load earlier history.
- **Web builds serve different purposes.** The standalone web client pairs to a private endpoint.
  The remote-enabled Windows package includes a separate phone web client and requires Node.js 22.19+
  in Program Files for remote access. Neither replaces the public product site.
- **Losing a reply stream does not resend the prompt.** After acceptance, the client keeps the partial
  reply and checks for finished history. This is tested with local network interruptions, not a cellular handoff.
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

Next up: verify reconnects on real devices, check the signed install paths and make
approvals clearer about what will run. [The roadmap](ROADMAP.md) separates current
work from experiments, including cards that keep your choices while an answer streams.

## Run from source

The standalone web app suggests the local Edge listener on port `8787`. The
[combined site](#try-the-preview) suggests the native API on `8788`. Both defaults
refer to the computer running the browser. From another device use a reachable
private address with trusted HTTPS. Neither build includes a server for Hermes.

```bash
npm --prefix apps/web ci
npm run build:web
npm run web             # loopback preview on port 4173
```

- **Windows app:** `cd apps/windows && winapp run . --detach` (needs the [WinApp CLI](https://github.com/microsoft/WinAppCli),
  .NET 10 SDK and Developer Mode). Release: `winapp run . -c Release --detach`.
- **Mobile UI:** `npm --prefix apps/lynx ci` then `npm --prefix apps/lynx run build`.
- **Android:** use [Gradle with JDK 21 and SDK 37](apps/android/README.md) after building the mobile UI.
- **iOS:** [stage the bundle, generate the workspace and archive](apps/ios/README.md) on macOS with Xcode 27.
- **Legacy:** `pnpm start` runs the older Node bridge. `npm run build:web:legacy` targets Expo.

## Development

```
apps/windows/          Native WinUI 3 app (C#); xUnit tests in apps/windows.tests
apps/android/          Kotlin host and native workspace; JVM tests in apps/android/app/src/test
apps/ios/              SwiftUI host, Objective-C modules, XcodeGen project
apps/lynx/             Shared phone UI, bridge client, transcript and model logic
apps/web/              React/Vite browser app and headless smoke suite
interfrange/           Homepage, brand guide, fonts and assets for the combined site
apps/edge/             Rust HTTP/SSE front end for the native Frange API
apps/bridge/           Node bridge (TypeScript): gateway + ACP agents -> AG-UI, media, terminals, uploads, pairing, one-file exe build
integrations/          hermes-ui: the Hermes skill with the full guide to generated cards (optional; copy it into
                       <Hermes home>/skills). hermes-alibaba-image: a Hermes plugin for Alibaba Token Plan image generation
apps/apple/            Native SwiftUI iOS/macOS app, FrangeKit tests, and iOS widget extension
apps/mobile/           Legacy Expo client; shared generated-card document
packages/hermes-gateway/  vendored subset of Hermes' gateway client + generated contract (MIT, see LICENSE-upstream)
brand/                 logo vectors; apps/windows/Assets/Brand holds the generation sources
scripts/               icons, sounds, installer, profile sync, end-to-end tests
docs/                  PLATFORM-HANDOFF.md, screenshots
HANDOFF.md            moving to macOS and a native iPhone app: API, events, design, what is verified, open items
.github/workflows/     release.yml, android.yml, lynx-ios.yml and separate Apple/Expo checks
```

| Command | What it does |
|---|---|
| `pnpm typecheck && npm --prefix apps/mobile run lint` | typecheck bridge/packages and lint the Expo app |
| `dotnet test apps/windows.tests/Frange.Tests.csproj` | Windows unit tests |
| `npm --prefix apps/lynx run typecheck && npm --prefix apps/lynx test` | Shared phone UI |
| `npm run build:web && npm --prefix apps/web test` | Browser build and fixture checks (requires Chromium) |
| `npm --prefix apps/web run build:site && npm --prefix apps/web run test:site` | Homepage, guide and private pairing handoff (Chromium or Edge) |
| `cd apps/android && gradlew testDebugUnitTest lintDebug` | Android unit tests and lint |
| `cd apps/bridge && npx tsx scripts/media.test.ts` (also `acp-media`, `acp-resume`, `terminal-env`, `ui-spec`, `thread-history`) | bridge tests: media rules, agent files, resuming a running agent turn, terminal environment, generated cards and pairing, thread history and on-demand tool output (50, 15, 8, 18, 35, 12 checks) |
| `cd apps/bridge && npx tsx ../../scripts/thread-open-compare.ts` | opens real threads through the live bridge and a throwaway one running this checkout: same rendering, and how long each open takes |
| `node scripts/card-shell-check.mjs <card.html>…` | runs a card document in the real browser engine (Edge): fails on a page error, a missing helper, or a start-up script that did not run |
| `node scripts/terminal-e2e.mjs` | 17 checks of the terminal against a throwaway bridge and the real Freebuff (isolated port and data dir) |
| `node scripts/win-e2e.mjs` | 19 end-to-end checks driving the real Windows app (needs it built and Hermes running; `ONLY="regex"` runs a subset) |
| `node scripts/win-smoke.mjs` | Interactive smoke, requires an isolated mock-paired test process identified by `FRANGE_APP` |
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
- For background verification, use `dotnet test`, not Windows UI automation. The web smoke suite is headless.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Stuck on "starting" | The bridge could not reach Hermes. Run `hermes gateway attach --json` yourself; Hermes must be installed and on `PATH`. |
| "Couldn't open that conversation — profile_mismatch" | An older build asking the wrong gateway connection for a bot's chat. Update; the bridge keeps one connection per profile now. |
| A bot lists only a few models (e.g. 2 NVIDIA models) | That profile has no key for the provider, so Hermes shows an offline fallback. Run `share-default-capabilities.py --apply --copy-keys`, then refresh the model list. |
| Everything feels a couple of seconds slow on Windows | An older build using `localhost`. Update (it uses `127.0.0.1` now). |
| Shortcuts stop working after hiding the sidebar | Fixed in current builds; update. |
| The MSIX does not install | CI produces an unsigned package. Sign it with a trusted certificate first. |
| The iPhone cannot reach the bridge | Check that the endpoint listens on a private interface the phone can reach. Allow local-network access on iOS. Same Wi-Fi alone cannot reach a loopback listener. |
| The token is rejected | Confirm the host, then pair again with the current token from that PC. Never post a pairing link or QR code in an issue. |
| Preview shows a blank frame | The page may need the network (scripts from a CDN) or be a fragment that draws nothing; open the code and check it stands alone. |

## Security

Treat a pairing link or QR code like a password. A paired client can access conversations
and approve work on your PC. Keep the API private; never forward its port to the public
internet. The browser accepts plain HTTP only on loopback. For another device, use a
trusted HTTPS endpoint reachable over your private network or VPN.
For a phone without a VPN, the [optional device gateway](apps/remote/README.md)
uses a distinct public origin and short-lived grants. Only enable it on a
trusted PC and approve devices you control.

The static site has no bridge proxy. Serve it from an origin you control, without
third-party scripts. Apply the [response headers](apps/web/README.md#landing-page-and-web-client-together)
even if your host ignores `_headers`. The homepage links to `/app/` without forwarding
credentials or the referring URL. Browser drafts and notes use tab-scoped storage,
separately from the in-memory token. Your chosen agents, model providers and tools can
still send data to their own services.

Generated cards and previews run in an isolated web view with the same rules on every app: no host objects, no devtools
or context menu, and a content policy that allows inline code and `https:` only (no plain-http requests, frames or form
posts). The only messages a card can send are *send a prompt*, *open a link*, *report my height* and *a script failed*.
A prompt or a link needs a tap first, links open only if they are `https://`, and prompt text is length-limited. On
Windows and the web the tap check runs inside the page, so it stops a card that tries to send by itself rather than one
written to get around it; the app still validates every message. Text a card reports about its own error is never shown.

`scripts/share-default-capabilities.py --copy-keys` copies provider keys between profile `.env` files and MCP server
definitions (which may carry tokens) between profile `config.yaml` files. It is additive, backs every file up first as
`*.bak-<time>`, never overwrites, and never prints a value. Hermes profiles are islands on purpose: use it only if you want
your bots to share your accounts. Do not commit `.env`, `*.pfx` or `bridge.json`.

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
unsigned build lets you sign it with yours. See the [iOS build guide](apps/ios/README.md).

**Why do some names still say Frange?** The Xcode project and package identifiers keep
the original name so existing installs, pairing and saved data stay compatible.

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
`packages/hermes-gateway`), [Lynx](https://lynxjs.org), React, Vite, the Windows App SDK and WinUI 3,
[Expo](https://expo.dev) and React Native in the legacy client,
[CopilotKit](https://copilotkit.ai) / AG-UI, [loading.dev](https://loading.dev) (MIT: the Blocks loader),
[earshot](https://github.com/Leonxlnx/earshot) (MIT: the sounds), [Penpot](https://penpot.app) (the logo was drawn there),
Plus Jakarta Sans and [Inter and Cascadia Mono](apps/web/public/FONT-LICENSES.txt) (SIL OFL).
