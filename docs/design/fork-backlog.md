# Hermes Fork Backlog — Canonical Wire Gaps

Status: tracked, 2026-12-07. Target repo: `C:\Users\sifat\projects\hermes-agent`
(deployed to `C:\Users\sifat\AppData\Local\hermes\hermes-agent`, maintained via
periodic wholesale upstream merges — no cherry-picking).

These four gateway RPC additions are required before Interfrange can replace
honest interim workarounds with canonical, remote-capable surfaces:

---

## 1. Canonical Kanban RPC Facade (`kanban.*`)

**Why:** Today `kanban.list` returns 502 unknown method, and `kanban.run` is
dispatcher-internal (native-owner claim admission). Interfrange v1 reads
`kanban.db` read-only on the bridge host (`apps/bridge/src/automation-kanban.ts`),
which is local-only and strictly read-only because kernel invariants (claims,
run ownership, circuit-breaker `consecutive_failures`, `task_events`) live in
`hermes_cli/kanban_db.py`.

**Proposed canonical methods** (implementation reference: upstream dashboard
plugin REST API `/api/plugins/kanban/*` + `hermes_cli/kanban_db.py`):
- `kanban.boards` — list default + named boards (`slug`, `name`, `description`, `archived`, counts)
- `kanban.list` — list tasks per board with optional status filter & `include_archived`
- `kanban.get` — full task detail (`body`, `result`, `task_links`, `task_runs`)
- `kanban.create` — create single task or dependency-linked pipeline (enforcing kernel invariants)
- `kanban.mutate` — fenced status/assignee/priority updates, comments, archive (never exposing raw `kanban.run`)

---

## 2. Expanded `cron.manage` Actions & Host-Scoped Profile Access

**Why:**
1. Current `cron.manage` supports only `list | add | remove | pause | resume`,
   and `list` exposes only `prompt_preview` (never round-trippable).
2. Multiplexed profiles return `profile_mismatch` when requesting a non-launch
   profile's cron store, forcing Bot Detail and Automation to fall back to the
   launch-profile store and label rows unattributed.

**Proposed additions:**
- Actions: `get` (returns full `prompt` + metadata), `update` (edit schedule/prompt/deliver), `duplicate`, and `run` (manual one-shot firing).
- Host-scoped `profile` parameter on `cron.manage` that resolves `<profile home>/cron/jobs.json` cleanly and returns `scoped: "<profile>"` as proof.

---

## 3. Cheap Per-Profile Presence RPC

**Why:** Today sidebar presence dots (`BotPresenceService` on Windows, Android,
and Apple) must read `/api/threads`, cap concurrency at 3, and call
`session.resume { omit_messages: true }` (~0.4s per resume on gateway). Amber
`needs_answer` state is correctly prioritized when `prompts` / `open_requests` /
`pending_connection` appear, but is rarely provable without an active resume.

**Proposed addition:**
- Lightweight `profiles.presence` (or `profiles.list { include_presence: true }`)
  returning `{ profile, state: 'idle' | 'working' | 'needs_answer' | 'unknown', pending_prompts_count, active_run_id }`
  directly from gateway memory without rebuilding session tools/skills.

---

## 4. `browser.state` / Screenshot RPC

**Why:** Verified that `browser.manage` (`status | connect | disconnect`) is CDP
plumbing only. A live browser viewer surface in Interfrange is impossible
without a canonical state + screenshot grab method.

**Proposed addition:**
- `browser.state` — active page URL, title, profile, attached status.
- `browser.screenshot` — read-only JPEG/PNG grab (mirroring `display.thumbnail`).

---

## 5. True Room Member Streaming (`groups` turn-delta / live-text)

**Why:** `groups.*` has no member-delta/partial-text event; member replies enter
the room log only as committed `message.member` events. v1 implements honest
client-side presentation cadence + live typing indicators from `groups.state`
(`docs/design/rooms-cadence-audit.md`), but true token streaming requires
gateway wire support.

**Proposed addition:**
- `groups` member-turn delta event or per-member live-text surface.
- Populate richer presence progress text (`progress` field shape in contract types)
  so typing indicators can reflect live phase without polling hacks.

---

## 6. Room Message Reactions (`groups.react` + `message.reaction` room event)

**Why:** `message.react` and `tools/react_to_message_tool.py` are strictly 1:1
session-scoped (`session_id` + `row_id` in the member's private SQLite session
DB). `gateway/hosted_room*.py` has zero reaction support, so neither user
tapbacks nor bot `react_to_message` calls can land in a room's event log.

**Proposed addition:**
- Room event kind `message.reaction` (`target_event_id`, `emoji`, `actor`) in
  `hosted_room_discussion.py`.
- Canonical RPC `groups.react` (`room_id`, `target_event_id`, `emoji`) for user
  tapbacks (empty `emoji` retracts).
- Room-aware path in `react_to_message_tool.py` so bots in a hosted room emit
  `message.reaction` onto the room log instead of their isolated session DB.
