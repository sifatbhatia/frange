# Lynx rewrite — scope

Status: scope only, no code. Branch `experimental-ui`.

Decision: the next client is a **ReactLynx app** (Rspeedy). It replaces the Compose Android UI
(and eventually the Expo web build), not the bridge. The bridge contract does not change; if
something here seems to need a bridge change, that is flagged as such rather than assumed.

## 1. What already exists, and what it binds us to

- **Bridge/edge HTTP API**, bearer token, one long-lived **SSE** stream (`/api/frange/events` from
  edge, plus per-run streams). AG-UI-style run events.
- **Transcript semantics** live in three native implementations today (Kotlin `HistoryBuilder` +
  `Transcript`, C# `StreamRecovery`, Swift FrangeKit). The rules — tool folding, prompt cards,
  reasoning rows, media, `MEDIA:`/`frange-media:` resolution, `[Companion app]` stripping — are
  the product. Shared fixtures in `tests-shared/` already pin them.
- **Server-side truth**: sessions, bots profiles, rooms, cron, providers. The client is a view.

The rewrite is a UI rewrite. Nothing about the gateway, bridge, or model menu changes.

## 2. Feasibility — checked, not assumed

Verified in the Lynx 4.2 docs:

| Need | Lynx answer | Verdict |
|---|---|---|
| REST with bearer auth | `fetch` (standard API) | ✅ |
| Live events | `lynx.EventSource` (SSE) | ✅ |
| Incremental text | streaming `fetch` body (experimental, needs `enableFetchAPIStandardStreaming`) | ⚠️ fallback: SSE deltas, which is what we use anyway |
| Text encode/decode | `TextCodecHelper` (no `TextEncoder` in PrimJS) | ✅ know the gap |
| React model | ReactLynx (`root.render`, hooks) | ✅ |
| Preview without native toolchain | Lynx Explorer (Android APK / iOS simulator) | ✅ |

Open questions that decide the shape of the app (resolve in the spike, not by guessing):

1. **Auth on SSE.** The bridge wants `Authorization: Bearer …`; browser-style `EventSource` cannot
   set headers. Two options: accept `?token=` on the events endpoint (the `/terminal` page already
   works that way), or supply headers through a native module. *Pick one before M1.*
2. **Token storage.** Where does the pairing token live on device (Lynx storage vs host keychain)?
   Must survive app restart and never sit in a bundle.
3. **Packaging.** Embed a `LynxView` in the existing Android/iOS apps, or build on a Lynx app
   framework and drop the native shells? This decides whether notifications, background polling,
   and the terminal remain possible at all.
4. **Native escape hatches.** The generated-UI cards and the xterm terminal are WebViews today.
   Lynx has no WebView element; these need either an embedded native view or a "not in v1" call.

## 3. Surface inventory (from the Compose app)

Sizes are the rewrite's cost estimate, not calendar time. **Blocker** means "cannot ship without a
decision above".

| Surface | What it does | Cost | Notes |
|---|---|---|---|
| Pairing | address + token, QR scan, health | M | QR needs camera via native module; manual entry is enough for v1 |
| Transcript | markdown, code, tables, tool cards, "Worked for N seconds", reasoning, prompts, media | **L** | The heart of the app. Port the rules once, keep `tests-shared` fixtures as the oracle |
| Streaming | SSE deltas → live text, tool progress, stop/steer | L | Depends on open question 1 |
| Model menu | thinking level, `-900k` variant, context cap | M | Rules already pure + tested in Kotlin (`ModelChoice`); port as TS with the same tests |
| Composer | text, attachments/upload, slash menu | M | Uploads are `POST /api/uploads` (base64) |
| Sidebar | sessions by day, search, pagination, rename, delete, bulk | M | Many small mutations with fences |
| Bots | list + presence, detail, persona/model/fallback, skills, MCP, cron | L | Big but plain forms; model picker is shared with chat |
| Rooms | groupchat transcript, mentions, approvals, stop/continue/retry | **XL** | Richest surface; strongest candidate for a later milestone |
| Automation | cron list, pause/resume | S | Thin wrapper over `/api/rpc cron.manage` |
| Settings | providers/keys/custom endpoints, fallback, sounds, notifications, address | L | Sensitive: key entry, no logging of secrets |
| Terminal | xterm in a WebView over WS | **blocker** | Native view or drop |
| Cards | sandboxed generated UI per card document | **blocker** | Native WebView or drop |
| Notifications | foreground service, run state, attention poll | **blocker** | Needs the host app; impossible in Explorer |

## 4. Milestones

- **M0 — spike (do first).** One screen: connect, `EventSource` a running thread, render live
  deltas, open history. Answers questions 1–2. If SSE auth fails here, everything downstream
  changes shape, so nothing else starts before it.
- **M1 — chat core.** Transcript (all folding rules, fixtures green), streaming, composer,
  stop/steer, model menu with thinking/context.
- **M2 — navigation.** Sidebar, sessions, providers/settings, pairing polish.
- **M3 — bots + automation.** Bot detail editor, cron.
- **M4 — parity extras.** Rooms, media playback, cards/terminal via native views, notifications.
- **M5 — packaging.** Ship on Android + iOS; then Windows (Lynxtron or keep WinUI).

## 5. Reuse, not rewrite, where it is cheap

- `tests-shared/` transcript fixtures → the TS transcript builder's test suite. Same inputs, same
  outputs, so the rewrite cannot quietly change what a conversation looks like.
- `ModelChoice` + `ReasoningEffort` tests → port with the code; identical cases.
- Bridge API map: `/api/threads/*`, `/api/bots/*`, `/api/sessions`, `/api/prompts/respond`,
  `/api/uploads`, `/api/providers*`, `/api/rooms*`, `/api/rpc`. Written down in
  `docs/PLATFORM-HANDOFF.md` — read it before adding a client call.

## 6. Explicit non-goals for the first release

- No new features while porting. Parity first; the point of the rewrite is a better codebase, not
  a bigger app.
- No second state model: one query cache, one transcript reducer, no per-screen copies.
- No client-side inference shortcuts: the model menu talks to the same routes the Compose app does.

## 7. Immediate next actions

1. Create the Rspeedy project in `apps/lynx` (keeps the repo layout honest next to `android`).
2. Spike: EventSource against a real bridge, both auth options, measure.
3. Decide packaging (question 3) — it gates notifications and the terminal.
4. Port `ModelChoice` + tests (small, finishes an honest vertical slice).