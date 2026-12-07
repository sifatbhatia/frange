# HANDOFF — Interfrange, December 7 2026

You are taking over a large, mostly-shipped multi-platform project mid-flight. Read this fully before touching anything. Then read `AGENTS.md` (project rules) and `docs/design/bots-and-rooms.md` (the rooms epic design doc, type-level).

---

## 1. How the user wants you to work — read this first

The user's explicit working style, stated and demonstrated repeatedly:

1. **Todo-list driven.** Maintain a visible multi-item todo list (todo_write) at all times: epics, backlog, user decisions, in-flight lanes. Update it as things land. The user watches it as the project board. Never silently drop items.
2. **No token-saving shortcuts.** The user explicitly said: "stop trying to save tokens." Be thorough: read whole files, verify against the live system, map things fully before building. Do not compress investigations into guesses.
3. **Design-doc-first for epics.** Every epic starts with a type-level design doc in `docs/design/` grounded in the real wire contract — never assumptions. Rooms followed this and it caught a dozen live divergences early.
4. **Parallel lanes with strict file ownership.** Use background subagents aggressively, but partition by files so no two agents write the same file. You (the orchestrator) do cross-cutting wiring yourself. Note: agents occasionally die silently at thread handoffs — always check `git status` for their artifacts before assuming they finished.
5. **Commit lane-by-lane, push immediately.** Small coherent commits as each lane lands; never let big work sit uncommitted in the tree. Check for cross-contamination in shared files before staging. NEVER commit `devcert.pfx` or MSIX artifacts.
6. **Live validation is the bar.** Fixtures and unit tests are necessary but not sufficient — every feature gets verified against the real running gateway/bridge before being called done. The user cares deeply about honest engineering: never fake state, never claim unverified behavior, label things honestly when the wire can't prove them.
7. **User-facing tone:** direct, no flattery, no compression when they ask for detail. They are technical and want the real picture including what you don't know yet.
8. **Fork maintenance:** the user REJECTED cherry-picking. The Hermes fork is maintained by merging upstream every couple weeks, wholesale.

---

## 2. The system you're working on

**Interfrange**: one native app for Hermes (NousResearch/hermes-agent gateway) + coding agents, on Windows (WinUI 3 / MSIX), Android (Kotlin), Apple (SwiftUI, iOS+macOS), and Expo (RN). A Node bridge runs beside the gateway on the user's PC and speaks `hermes-gateway-v1` over WebSocket; apps talk to the bridge over REST/SSE.

### Canonical locations (Windows machine, user `sifat`)

| What | Path |
|---|---|
| Main workspace (this repo) | `C:\Users\sifat\hermes-companion` — branch `master`, GitHub `sifatbhatia/frange` |
| Hermes fork (workspace) | `C:\Users\sifat\projects\hermes-agent` |
| LIVE gateway checkout | `C:\Users\sifat\AppData\Local\hermes\hermes-agent` — **deployment target, not a workspace** |
| Live gateway config | `C:\Users\sifat\AppData\Local\hermes\config.yaml` |
| Bridge data/pairing token | `C:\Users\sifat\.hermes-companion\bridge.json` |
| Built Android APK | `apps/android/app/build/outputs/apk/debug/app-debug.apk` (~70MB, has rooms+machinery fix+notifications) |

### Operational facts that will bite you

- **The live gateway IS the fork** — deployed there. Auto-update disabled; upstream merges are deliberate maintenance.
- **The bridge runs plain `npx tsx` in `apps/bridge`, NOT watch mode.** After ANY bridge source change you must restart it manually or nothing changes live. Port 8787.
- Gateway contract: re-vendored, 267 legacy RPCs + 59 canonical methods, in `packages/hermes-gateway/src/gateway-contract.generated.ts`. Local patches to preserve: metadata-only `session.resume` forwarding `omit_messages`, connect-time WS error handling in `node/gateway-client.ts`.
- **Do not mutate or disband the pre-existing room** `815e2e03-8b39-4836-8795-76db369953bf` ("thorns & theory") — it's the user's real creative-team room. Smoke tests create and disband their own rooms.
- Ten seatable bot profiles configured live: artdirector, builder, coach, copywriter, lumiere2, manty, producer, proofer, strategist + default.
- Wire data is correct UTF-8. If you see `LumiÃ¨re` in YOUR console output it's your own cp1252 pipeline double-decoding — do not "fix" the bridge for this.
- `winapp` CLI is the Windows packaging tool; `devcert.pfx` in `apps/windows` is the signing cert — untracked, keep it that way.
- adb: phone (Samsung S21) often absent. `adb devices` first; if empty, tell the user, don't treat as software failure.

---

## 3. What is DONE and live (do not redo)

All pushed to master. Latest commit: `3a2943e`.

| Lane | Commit | Proof |
|---|---|---|
| Contract re-vendor | `95de6f3` | 267+59 methods, typecheck green |
| Machinery rows as system rows | `d5a906c` | live-verified: zero raw JSON impersonating users |
| Rooms design doc | `3505a4d` + gaps in `2e9056a` | `docs/design/bots-and-rooms.md` |
| Rooms bridge | `348deba` | real two-bot round through production routes; 44/44 tests |
| Android rooms | `23a6dfb` | reference platform, 96 tests |
| Android attention notifications | `50c9261` | 96/96, foreground-poll design, honest about HITL paths |
| Windows bot detail + presence | `6f8fd51` | 93/93, honest non-faking design; porting notes in commit for Android/Apple |
| Apple rooms | `2ab60f6` + fix `4b4b40f` | CI green iOS+macOS |
| Windows rooms | `5a12a67` | 111/111, live-verified |
| MSIX 1.1.0.0 | `3a2943e` | **installed and live on the machine** |

Also live but not repo commits: hosted_rooms.profiles in live gateway config (backup at `config.before-hosted-rooms-20261206.yaml`); Camoufox stealth browser globally enabled for all bots; 12 OpenCode free models live at $0; per-bot persistent browser identity.

---

## 4. ACTIVE TASK 1 — Windows room UI overlay bugs (diagnosis mid-flight)

The user installed the MSIX, opened "thorns & theory", and screenshotted three overlay defects. **The room itself works** — presence strip, speaker colors, markdown, cancel rows all render correctly. The bugs are chrome layering:

1. **Header overlap**: the chat surface's model subtitle ("Hermes · GPT 6.2 Sol…") renders ON TOP of the room title "thorns & theory" — they collide at the top.
2. **Settings/Stop collision**: the shell's "Settings" button overlaps the room header's red "Stop" button top-right ("SettiStop" jumble).
3. **Watermark/date bleed**: "Monday 7 December" date separator and the "Interfrange" watermark render overlapping the middle of message content — looks like the chat transcript's empty-state watermark and date headers bleeding through at wrong z-order/visibility.

### Diagnosis so far (verified)

- `apps/windows/Views/RoomView.xaml` (292 lines) is **structurally clean** — its header is a self-contained 3-column grid with correct placement. The overlapping elements do NOT come from RoomView itself.
- **Hypothesis**: the host shell (chat surface) does not hide its chrome — header bar with model picker/subtitle, Settings button, transcript watermark/date separators — when the room view is active. The room view is probably hosted in the same content region while shell elements remain visible.
- **Next step when interrupted**: find how RoomView is hosted. Run: `grep -rn "RoomView" apps/windows --include="*.xaml" --include="*.cs" -l` (excluding RoomView's own files) — look at ShellView/MainWindow/chat hosting and find what hides shell chrome when rooms open. A backgrounded shell `202ffa` may still have output.
- Check how the chat surface handles this for bot detail or settings navigation — there's probably an existing visibility pattern to copy.
- After fixing: rebuild MSIX? NO — the app is installed as MSIX but dev iteration uses the unpackaged build; verify in the unpackaged app first, then repackage 1.1.1.0 only when the user wants a refresh (version bump required each time; never force same-version reinstall).

---

## 5. ACTIVE TASK 2 — Workflow editor epic (research DONE, design doc NOT yet written)

User directive: **"workflow editor: list-first over Kanban/cron"** — a unified automation surface presenting work as a list first, not a kanban-board clone. Full research completed; key facts:

### Kanban reality

- A board = one SQLite DB. Default: `<hermes root>/kanban.db`; named: `<hermes root>/kanban/boards/<slug>/kanban.db` + `board.json`. NEVER write to it directly — kernel invariants (claims, run ownership, events) enforced in `hermes_cli/kanban_db.py`.
- Columns: triage → todo → scheduled → ready → running → blocked → review → done (+ archived). `scheduled` does NOT create a timer — do not equate with cron.
- Live data verified: default board empty; `thorns-and-theory` board has 3 archived tasks (copywriter/artdirector/strategist — the site's creative pipeline was kanban-run).
- **`kanban.run` is dispatcher-internal** (native-owner claim admission) — never expose as a user action.
- **No canonical wire methods exist for kanban** — negative-probed live: `kanban.list` → 502 unknown method. The upstream dashboard plugin has a full REST API (`/api/plugins/kanban/*`) and Hermes Desktop uses it, but that's not reachable through the companion's canonical WS channel.
- Dispatcher runs in the gateway (60s loop, auto-spawns ready tasks as full agent sessions, auto-promotes children when parents complete — dependency DAG is the real "workflow" primitive). `hermes kanban swarm` creates worker→verifier→synthesizer DAGs.
- Schema has v2 groundwork columns `workflow_template_id`/`current_step_key` — ignored in v1.

### Cron reality

- Wire surface is NARROW: `cron.manage` actions = list/add/remove/pause/resume only. **No edit, no duplicate, no manual run, no get.** List rows expose only `prompt_preview` — never round-trip it as the full prompt.
- Jobs live per-profile at `<profile home>/cron/jobs.json` — multiplex hazard: bare list = launch profile only. Windows `BotDetailViewModel.cs` lines 121–151 is the careful scoping pattern to copy.
- Live: exactly 1 job (`journal-neon-pulse`, paused, 63 completed runs).
- `cron.submit/status/cancel/recover` are admission-lifecycle for firings, not job management.
- `deliver` targets include `inbox` (`inbox.list` = cron sessions filed). `context_from` chains jobs loosely.

### Live-verified current app surfaces

Windows bot detail: cron rows + pause/resume (careful scoping). Android settings + Expo settings: "Scheduled jobs" list + pause/resume, unscoped. No kanban UI anywhere in Interfrange.

### Architectural decision (the big one — research recommends hybrid)

1. **Cron ships first** — wire already supports everything list-first v1 needs except edit/get/run (file as fork backlog: `cron.manage` actions update/duplicate/get/run).
2. **Kanban read-only v1** — interim: bridge reads SQLite directly (same host) with `mode=ro` URI, version-tolerant projection, clearly marked local-only; long-term: fork adds canonical `kanban.boards/list/get/create/mutate` RPC facade (file as fork backlog, point at the dashboard plugin REST API as the implementation reference).
3. **Unified list-first UI** — one Automation surface, type-filtered rows (cron/kanban), groups: All / Scheduled / Running / Needs you / Review / Done / Paused. Detail drawers, not board editing. Workflow creation = simple templates (single cron / multi-card pipeline / recurring pipeline), NOT a visual node editor.

**NEXT STEP**: write `docs/design/workflows.md` from the above (the full research report is in the previous agent thread summary — if unavailable, re-derive from this file; the key evidence paths are cited here), then build: bridge `/api/automation*` endpoints first, one platform (Windows or Android) as reference.

---

## 6. Backlog (prioritized as user last knew)

1. **Ports**: Windows bot-detail + presence → Android/Apple. Porting notes in commit `6f8fd51`.
2. **Expo rooms** — explicitly deferred, not started. Rooms exist on Windows/Android/Apple only.
3. **Fork backlog** (upstream work needed before app surfaces can be honest):
   - `browser.state`/screenshot RPC (live browser viewer is impossible without it — verified: `browser.manage` is CDP plumbing only)
   - cheap per-profile presence RPC (current presence proof is expensive/rare — amber rarely provable)
   - host-scoped cron access (per-profile cron currently unreachable in multiplex — `profile_mismatch`)
   - kanban canonical RPC facade + cron get/update/duplicate/run (from workflow research)
4. **Leftovers**: Spotify warnings, cua-driver UAC.
5. **Android APK install**: APK is built and ready — run `adb devices`, if S21 visible: `adb install -r apps/android/app/build/outputs/apk/debug/app-debug.apk`. If no device, tell the user; it's their pairing cable/wireless, not software.

## 7. User decisions — RESOLVED 2026-12-07 (do not re-ask)

1. **Checkpoint 667MB — parked, no action.** User: no change needed. Do not clear; stop raising it.
2. **Cursor integration — exists and works.** It is the  Hermes plugin in the fork's  (not Interfrange-side work). User calls it "cursor direct client". Nothing missing, nothing to rebuild.
3. **Horse emoji — intentional Hermes feature.** Hermes itself prefixes browser page titles with the horse to mark agent-driven sessions. NOT a rogue extension. Do not investigate, do not strip it.

## 8. Things not to break

- `integrations/hermes-ui` card format: ONE LINE surface notes; line-oriented ui-spec parser; one card document spec mirrored across all 4 platforms (`node scripts/card-shell-check.mjs`).
- Bridge security model: API never accepts commands/paths; terminal transport strips credential-shaped env vars; `kanban.db` files are deny-listed from media serving.
- Admission contract for `groups.send`: `admitted:false` errors → restore composer text; post-commit errors do NOT mean unsent.
- Rooms are event-sourced; event ids are opaque strings, timestamps float wall-clock seconds, `groups.state.change_events` is a boolean. All documented in `docs/design/bots-and-rooms.md` §"live divergences".

---

## 9. First hour checklist for the taking-over model

1. Read this file, `AGENTS.md`, `docs/design/bots-and-rooms.md`.
2. `git log --oneline -5` in `C:\Users\sifat\hermes-companion` — confirm you're at/past `3a2943e`, tree clean.
3. Recreate the todo list from sections 4–7 (the user expects it visible immediately).
4. Pick up ACTIVE TASK 1 (Windows room overlay bugs) — it's small, user-facing, and mid-diagnosis. Verify the fix on the live installed app before calling it done.
5. Then write `docs/design/workflows.md` and start the workflow editor build.
6. Tell the user what you're doing in their style: direct, thorough, no compression.
