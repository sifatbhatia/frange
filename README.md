# Hermes Companion

A calm, minimal client for [Hermes Agent](https://github.com/NousResearch/hermes-agent) on desktop, iOS and Android.
One chat column, no chrome. Everything Hermes does is here: streaming replies, tools, approvals, attachments of any
file type, model switching, every past session from every surface, scheduled jobs, skills, and generated interactive UI.

```
phone / desktop app ──HTTP+SSE──▶ bridge (Node) ──hermes-gateway-v1 (WebSocket)──▶ your Hermes
```

The bridge runs next to Hermes. It speaks Hermes' native gateway protocol, exposes it to the app as an AG-UI /
CopilotKit agent, serves the web app, and holds one bearer token.

## Run it

```bash
pnpm install
npm --prefix apps/mobile install
pnpm build:web          # builds the web/desktop app the bridge serves
pnpm desktop            # starts the bridge and opens the app in its own window
# or: pnpm start        # bridge only; prints a QR code and pairing links
```

- **Desktop:** `pnpm desktop` (or open the `Desktop` link the bridge prints; use your browser's *Install app*).
- **Phone:** run the bridge, then open the Hermes app and scan the QR code (or enter the address and token).
  On the same Wi-Fi it just works; away from home use [Tailscale](https://tailscale.com) or a tunnel to the bridge.
- **Native builds:** the app is Expo SDK 58. `cd apps/mobile && npx expo run:ios|android` (dev build), or `eas build`.

Requires Node 22+, pnpm, and Hermes installed (`hermes gateway attach` must work).

## What you can do

| | |
|---|---|
| Attach | Paste or drop anything (web), or use **+**: files of any type, photos, camera. Up to 25 MB each. Images go to vision; every other file lands in the session workspace for Hermes' tools. |
| Models | Tap the model name. Searchable, grouped by provider, per conversation. Pick before the first message or mid-chat. |
| History | Every Hermes session (desktop, TUI, CLI, Telegram…), searchable, resumable with full history. |
| Slash commands | Type `/` for the gateway's own completions (`/help`, `/undo`, `/retry`, skills…). |
| Approvals & questions | Appear inline; answer from any device. Answered elsewhere → the card closes. |
| Stop | Interrupts the running turn on the gateway. |
| Generated UI | Ask for a calculator, chart or tool; it renders inline in a sandbox and can send prompts back. |
| Settings | Connection, scheduled jobs (pause/resume), installed skills. |

## Layout

```
apps/bridge/   Node bridge: Hermes gateway → AG-UI/CopilotKit, uploads, static web hosting, pairing
apps/mobile/   Expo app (iOS, Android, web). npm, not pnpm — Metro and pnpm symlinks don't mix
packages/hermes-gateway/   vendored subset of Hermes' gateway client + generated contract
e2e/           Playwright smoke test against a live Hermes
```

## Security

The token is the only lock. The bridge binds `0.0.0.0` so phones can reach it; the connection is plain HTTP, so do
not expose the port to the internet — put it behind Tailscale or a TLS tunnel. Regenerate by deleting
`~/.hermes-companion/bridge.json`. Uploaded files sit in the OS temp dir until their turn consumes them (max 1 hour).
CopilotKit telemetry is disabled by default.

## Test

```bash
pnpm typecheck && npm --prefix apps/mobile run lint
BRIDGE=http://localhost:8787 CHROME=<chrome path> node e2e/smoke.mjs
```
