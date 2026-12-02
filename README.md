# Frange

A calm, text-first client for [Hermes Agent](https://github.com/NousResearch/hermes-agent): a native Windows app, a
web app, and a phone app (iOS and Android) that share one bridge. One chat column, hairlines instead of boxes, one soft
blue accent. Everything Hermes does is here: streaming replies, tools, approvals, files of any type, every past
session from every surface, your bots, model switching, and generated interactive UI.

<p align="center">
  <img src="docs/screenshots/home.png" width="49%" alt="Home">
  <img src="docs/screenshots/chat.png" width="49%" alt="A conversation">
</p>
<p align="center">
  <img src="docs/screenshots/html-preview.png" width="49%" alt="Inline HTML preview">
  <img src="docs/screenshots/working.png" width="49%" alt="Working state">
</p>

```
Frange (Windows) / web / phone ──HTTP+SSE──▶ bridge (Node) ──hermes-gateway-v1 (WebSocket)──▶ your Hermes
```

The bridge runs next to Hermes. It speaks Hermes' native gateway protocol, exposes it to the apps, serves the web app
and holds one bearer token. The Windows app ships its own bridge and starts it for you.

## Install on Windows

Requires Windows 10 1809+ and [Hermes](https://github.com/NousResearch/hermes-agent) installed (`hermes gateway attach` must work).

1. Download `Frange-<version>-x64.msix`, `Frange.cer` and `install-windows.ps1` from the
   [latest release](../../releases/latest) into one folder.
2. Right-click `install-windows.ps1` > **Run with PowerShell**. It asks for administrator rights once, to trust
   `Frange.cer`, then installs the package.
3. Open **Frange** from the Start menu. The first launch finds the local bridge and connects.

The package is signed with a development certificate, which is why step 2 trusts it first. Remove it any time from
*Settings > Apps*. Details, tests and packaging: [`apps/windows/README.md`](apps/windows/README.md).

## What you can do

| | |
|---|---|
| Talk | Streaming replies with a Blocks loader the moment you send, a folded "Worked for N seconds" line, markdown, tables, code with copy. |
| Steer | Type while a reply runs: **Enter** adds a note to it, **Enter again** redirects (stop, then send). **Stop** ends it. |
| Bots | Every Hermes profile is a bot with one permanent chat. They all share your providers, MCP servers and models. |
| Preview | An HTML or SVG code block gets a **Preview** that renders it in place, in an isolated frame. |
| Attach | Paste, drop or pick files of any type and photos. Images go to vision; the rest land in the session workspace. |
| Models | Searchable, grouped by provider, per conversation. Pick before the first message or mid-chat. |
| History | Every session from desktop, TUI, CLI, Telegram…, grouped by day, searchable, titled by Hermes. |
| Slash commands | Type `/` for the gateway's own completions; the output appears as a note. |
| Approvals | Questions and approvals appear inline and can be answered from any device. |
| Sound | Short, quiet sounds (rendered with [earshot](https://github.com/Leonxlnx/earshot)) for send, first words, done, error, new chat, model, steer, stop, copy, bot, connection. Off in Settings. |
| Generated UI | Ask for a calculator or chart; it renders inline in a sandbox and can send prompts back. |

## Run from source

```bash
pnpm install
npm --prefix apps/mobile install
pnpm build:web          # the web app the bridge serves
pnpm start              # the bridge: prints a QR code and pairing links
```

- **Windows app:** `cd apps/windows && winapp run . --detach` (needs the [WinApp CLI](https://github.com/microsoft/WinAppCli)).
- **Web / desktop window:** open the `Desktop` link the bridge prints, or `pnpm desktop`.
- **Phone:** scan the QR code in the app. Same Wi-Fi just works; away from home use [Tailscale](https://tailscale.com).
  iOS builds from Windows go through Expo's cloud: see [`apps/mobile/IOS.md`](apps/mobile/IOS.md).

Requires Node 22+ and pnpm.

## Layout

```
apps/windows/   Native WinUI 3 app (C#), its tests in apps/windows.tests
apps/bridge/    Node bridge: Hermes gateway -> AG-UI/CopilotKit, uploads, pairing, one-file executable build
apps/mobile/    Expo app (iOS, Android, web). npm, not pnpm: Metro and pnpm symlinks do not mix
packages/hermes-gateway/   vendored subset of Hermes' gateway client + generated contract
brand/          logo vectors (emblem, app icon, mono variants, outlined wordmark, lockup)
scripts/        icons, sounds, installer, profile sync, end-to-end tests
docs/           PLATFORM-HANDOFF.md: everything a new platform needs
```

## Scripts

| | |
|---|---|
| `node scripts/make-icons.cjs` | every icon size from `brand/` |
| `bash scripts/make-sounds.sh` | the sound family, one earshot command each |
| `python scripts/share-default-capabilities.py` | give every bot the default profile's providers, MCP servers and keys (dry run unless `--apply`) |
| `node scripts/win-e2e.mjs` | 16 end-to-end checks that drive the real Windows app |
| `pnpm --filter @hermes-companion/bridge exe` | the bridge as one executable |

## Security

The token is the only lock. The bridge binds `0.0.0.0` so phones can reach it and the connection is plain HTTP: do
not expose the port to the internet; put it behind Tailscale or a TLS tunnel. Regenerate the token by deleting
`~/.hermes-companion/bridge.json`. Uploaded files sit in the OS temp dir until their turn consumes them (max 1 hour).
`scripts/share-default-capabilities.py --copy-keys` copies provider keys between profile `.env` files; it backs
every file up first and never prints a value.

## Test

```bash
pnpm typecheck && npm --prefix apps/mobile run lint
dotnet test apps/windows.tests/Frange.Tests.csproj
node scripts/win-e2e.mjs        # needs the Windows app built and Hermes running
```

## Credits

[Hermes Agent](https://github.com/NousResearch/hermes-agent) (MIT) for the gateway contract and client code in
`packages/hermes-gateway`; [loading.dev](https://loading.dev) (MIT) for the Blocks loader; [earshot](https://github.com/Leonxlnx/earshot)
(MIT) for the sounds; Plus Jakarta Sans (SIL OFL) for the wordmark.
