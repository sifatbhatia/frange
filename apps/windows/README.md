# Interfrange for Windows

Native WinUI 3 client for Hermes. It uses the private Frange API over HTTP and Server-Sent
Events, not the gateway protocol. The MSIX does not contain the Hermes server.
Remote-enabled packages include a separate, opt-in [device gateway](../remote/README.md).

## Run

Start the private Hermes endpoint first (normally port 8787). `pnpm start` at the repository
root is for the legacy Node bridge only.

Then, from `apps/windows`:

```powershell
winapp run . --detach --json    # Debug, packaged identity, DevTools attached
winapp run . -c Release --detach --json
```

First launch shows a connect screen. On the machine that runs the bridge, the address and token are
filled in from `~/.hermes-companion/bridge.json`; press Connect. The token is kept in the Windows
credential vault. A token the bridge refuses sends you back to this screen.

## What is in it

- Chat with streaming, markdown, code blocks with copy, tables, folded "Worked for N seconds" lines.
- Sidebar: Bots (every Hermes profile; each opens its permanent "Bot Chat"), then every conversation by day,
  searchable, loaded in pages. `Ctrl+B` toggles it, `Ctrl+K` focuses search, `Ctrl+N` starts a new chat.
- Composer: Enter sends. While a reply is running, Enter **steers** it (text goes into the next tool
  result) and pressing Enter again straight after **redirects** (stops, then sends it as a new message). Esc stops.
- Slash commands with live completion from the gateway (`Tab` takes the first), output shown as a note.
  `/new` and `/clear` start a chat, `/model` opens the picker.
- Attachments: picker, paste, drag-drop; files over 25 MB are refused.
- Interactive generated cards in an isolated WebView2 (`ui-spec`), approvals and questions inline.
- Model picker grouped by provider, per conversation. Settings: connection, sounds, scheduled jobs, skills.
- **Change address or token** verifies a replacement address + token before replacing existing pairing; blank token keeps current; failed checks leave current pairing unchanged; no separate disconnect required.
- Conversation rename with revision/generation conflicts; **Bot Chat**, coding-agent, local-draft and unknown-title sessions excluded.
- Custom OpenAI-compatible provider add/edit: validated HTTP(S) base URL + optional key, automatic name + collision avoidance + model discovery, existing name retained on edit, secrets not echoed; requires native Hermes provider contract.
- **Restart Hermes** (Settings): restart local Hermes gateway; optional resume reopens only the previously active valid conversation after successful restart; no replay of partially executed turns; requires native Hermes `POST /api/restart`.
- Quiet sounds (send tick, done chime when you are in another window, bell when Hermes needs you).

## Test

```powershell
dotnet test ../windows.tests/Frange.Tests.csproj -c Release
```

This is the background check. `scripts/win-smoke.mjs` is a separate interactive UI test:
it requires `FRANGE_APP` set to the PID of an isolated instance paired to a mock endpoint.
It changes that instance's UI and sends a test message; do not target an everyday session.

## Package

For the same self-contained, unsigned MSIX as the [release workflow](../../docs/RELEASE-CI.md),
run from `apps/windows`:

```powershell
dotnet build Hermes.csproj -c Release -p:Platform=x64 -r win-x64 -p:WindowsPackageType=MSIX -p:GenerateAppxPackageOnBuild=true -p:AppxPackageSigningEnabled=false -p:PublishTrimmed=false -p:SelfContained=true -p:WindowsAppSDKSelfContained=true
```

For **Pair from anywhere**, install the web and remote dependencies and run
`npm --prefix apps/remote test` from the repository root *before* packaging.
The project includes the helper only when its build output exists. Verify
the unsigned package with `python apps/remote/check_msix.py <path-to-msix>`
from the repository root. The helper needs Node.js 22.19 or later in Program
Files on the target PC. No public route opens during build or verification.

For a separately signed local development package:

```powershell
winapp package .\Hermes.csproj -c Release --arch x64 --generate-cert --publisher "CN=Frange" --output ..\..\artifacts\Interfrange-1.0.0-x64.msix
```

This writes the signed MSIX and a development certificate into `artifacts/` (git-ignored). To install it on
another machine, trust the certificate once from an elevated PowerShell (`winapp cert install <pfx>`), then
`Add-AppxPackage <msix>`. A store or public release needs a real code-signing certificate and the final publisher.

## Things that bit us

- **Trimming is off on purpose.** With `PublishTrimmed` on, the Release build crashes at startup (CsWinRT cannot
  marshal the collections bound to `ItemsSource`). Keep it `False`.
- A `Style` cannot set `Resources`; use a `ControlTemplate`. `TextBlock` is sealed (wrap it in a `UserControl`).
- An `x:Name` equal to a property name on the page breaks the build.
- `ListView.ItemClick` did not fire for rows built as `ListViewItem`; the model picker uses `SelectionChanged`.
- Clearing and refilling an `ObservableCollection` makes a bound list blink; diff it (see `SidebarViewModel.Rebuild`).
- The gateway's canonical `session.steer` needs `execution_generation` and refuses a `submission_id`; the bridge
  probes the next generations because the refusal does not name the current one.
- `session.create` on this gateway refuses `messages` (no hidden seed), so the surface note trails the first message.

## Layout

```
Models/       chat items, sidebar rows, attachments
Services/     BridgeClient (HTTP + SSE), Pairing (credential vault), HistoryBuilder, Sounds, Errors
ViewModels/   ChatViewModel (the event stream becomes items), SidebarViewModel
Views/        ChatPage, ConnectPage, SettingsPage, MarkdownView, GeneratedUiView, ModelPicker, BrandMotion
Assets/       icons (generated), Brand/ (sources), Sounds/
```

Icons come from `brand/` (vectors) through `node scripts/make-icons.cjs`.

The launch, conversation opening and phase animations use the original Interfrange SVGs in
`apps/apple/Frange/Design/ExperimentalAssets`. To regenerate the checked-in transparent frame
sheets after changing those SVGs, run `node scripts/render-windows-motion.mjs` from the repo
root with Edge installed. The app plays them using WinUI transforms, never waits for them to
finish, and uses the static brand vectors when Windows animations are disabled.
