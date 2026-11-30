# Hermes Companion — architecture & project knowledge

A cross-platform app (iOS · Android · web · desktop) for the Hermes Agent
(NousResearch/hermes-agent, MIT) with OpenIntelligentUI generative-UI integration.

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
  (265 methods, every event payload, every server-request shape).

### Generative UI (OpenIntelligentUI integration)

Two channels:
1. **Native catalog** — hermes tool calls map to AG-UI tool-call events; the app registers
   native RN renderers per tool name (terminal, file ops, web search, cron…).
2. **Sandboxed generated UI** — a Hermes skill teaches the agent to emit fenced `ui-spec`
   blocks (OUI field ordering: initialHeight, placeholderMessages, css, html, jsFunctions,
   jsExpressions). The bridge parses them out of the assistant stream, strips them from
   visible text, and emits `open-generative-ui` activity messages. Rendered in a sandboxed
   WebView (native) / iframe (web) with the OUI importmap + theme and host callbacks
   `sendPrompt({text})` / `openLink({url})` — same contract as CopilotKit/OpenIntelligentUI.

### Vendoring

`packages/hermes-gateway` is vendored from `NousResearch/hermes-agent` `apps/shared` (MIT —
keep LICENSE-upstream). It is private upstream (`@hermes/shared`, not on npm), so we track
it by copying; update by re-copying the same file set and re-running typecheck.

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

## Checkpoint 2 (2026-11-30 late)

PROVEN END-TO-END:
- Generative UI pipeline: hermes-ui skill (installed at %LOCALAPPDATA%/hermes/skills/hermes-ui) → agent emits ```ui-spec fenced JSON → UiSpecParser strips from text → ACTIVITY_SNAPSHOT open-generative-ui (status ready, full html/css/jsFunctions/jsExpressions). Verified live with a payment-calculator prompt.
- AG-UI client roundtrip via @ag-ui/client HttpAgent: URL is /copilotkit/agent/hermes/run (NOT bare /copilotkit — the runtime is multi-route). RN CopilotKitProvider handles this internally from runtimeUrl.
- Approval contract: approval.respond {session_id, choice: once|session|always|deny, request_id}; clarify.respond {session_id, execution_generation, prompt_id, answer}. Both go through bridge /api/rpc generic proxy. Events carry session_id in payload (pass-through in tool args).
- useAgent({agentId: LOCAL-UNIQUE-NAME, threadId, runtimeAgentId:'hermes'}) — agentId must be unique per hook; send via agent.addMessage() + agent.runAgent(); abortRun() exists; pendingInterrupts for HITL.

APP STATE: typecheck clean, web export bundles. Components: ChatScreen, ToolCallCard, ApprovalCard (approval+clarify), GenerativeUIActivityView (WebView native / iframe web, importmap three+echarts+chart.js, sendPrompt/openLink/resize postMessage), sessions screen, connect screen.
