# Automation & workflows in Interfrange — design

Status: design, 2026-12-07. Grounded in the re-vendored gateway contract
(`packages/hermes-gateway/src/gateway-contract.generated.ts`), the live Hermes
gateway (`cron.manage` probed 2026-12-07), and read-only inspection of the live
Kanban SQLite databases (`%LOCALAPPDATA%/hermes/kanban.db` and
`%LOCALAPPDATA%/hermes/kanban/boards/thorns-and-theory/kanban.db`).

---

## 1. Product thesis — list-first, honest, no node editor

Interfrange presents automation as **one list-first destination ("Automation")**
unifying scheduled jobs (cron) and autonomous agent work (kanban tasks).

- **Not a kanban board clone.** Columns (`triage`, `todo`, `scheduled`, `ready`,
  `running`, `blocked`, `review`, `done`, `archived`) collapse into calm
  action-oriented filter groups.
- **Not a visual node editor.** DAG dependencies (`task_links`) render as parent
  / child links in a task's detail drawer, not a node-and-wire canvas. Future
  creation flows use simple templates (single cron / multi-card pipeline /
  recurring pipeline) once the gateway exposes canonical kanban mutations.
- **Zero faked state.** Cron jobs and kanban tasks are distinct kinds of work
  with different capabilities. A kanban task in `scheduled` does **not** imply a
  cron timer; an unscoped cron store does **not** claim per-bot ownership; a
  partial source failure never looks like an empty list.

---

## 2. Ground truth — wire contracts & local stores

### 2.1 Cron (`cron.manage` on `hermes-gateway-v1`)

Verified against `packages/hermes-gateway/src/gateway-contract.generated.ts`
(lines 4211–4287) and live bridge `POST /api/rpc`:

```ts
type CronAction = 'list' | 'add' | 'remove' | 'pause' | 'resume'

interface CronManageParams {
  action?: CronAction
  name?: string | null              // job_id for pause/resume/remove; display name for add
  include_disabled?: boolean | string | null
  schedule?: string | null          // cron expr or interval string
  prompt?: string | null            // full prompt (add only)
  repeat?: number | string | null
  continuity?: boolean | string | null
  deliver?: string | null           // e.g. 'local' | 'inbox'
  profile?: string | null           // optional; only proven if result.scoped is returned
}
```

**Hard limits of the current wire:**
- Actions are strictly `list | add | remove | pause | resume`. **No `get`, no
  `update`/`edit`, no `duplicate`, no manual `run`.**
- `CronJobRow` exposes `prompt_preview` only — **never** round-trip
  `prompt_preview` as a full prompt to simulate editing.
- `pause`, `resume`, and `remove` take the **`job_id` in the `name` parameter**.
- `cron.submit` / `cron.status` / `cron.cancel` / `cron.recover` are firing
  admission lifecycle methods, not job definition management.
- **Multiplex scoping hazard:** Jobs live per-profile at
  `<profile home>/cron/jobs.json`. Passing `profile` is only honored if the
  response carries a non-empty `scoped` string (otherwise the gateway ignored it
  or returned `profile_mismatch` and answered the launch profile's store). Follow
  `apps/windows/ViewModels/BotDetailViewModel.cs` lines 121–159: treat `scoped`
  as the sole proof of profile scoping and label the store honestly.
- **Live baseline (2026-12-07):** 1 job (`b16005d960a5` / `journal-neon-pulse`,
  `schedule: "0 6 * * *"`, `enabled: false`, `state: "paused"`, `deliver: "local"`,
  `continuity: true`, `last_status: "ok"`). Never mutate this job in tests.

### 2.2 Kanban (local SQLite, read-only interim in v1)

Verified live 2026-12-07:
- **No canonical gateway RPCs exist** (`kanban.list` → 502 unknown method).
- **`kanban.run` is dispatcher-internal** (native-owner claim admission) — never
  expose as a user action.
- **Never write to `kanban.db` directly.** Kernel invariants (claims, run
  ownership, circuit-breaker `consecutive_failures`, `task_events`) live in
  `hermes_cli/kanban_db.py`.
- **Board layout on host:**
  - Default board: `<hermesRoot>/kanban.db` (`slug: "default"`, `name: "Default"`)
  - Named boards: `<hermesRoot>/kanban/boards/<slug>/kanban.db` + optional
    `board.json` (`{ slug, name, description, icon, color, default_workdir,
    project_id, created_at, archived }`).
- **Verified live tables** (read-only via Node 22 built-in `node:sqlite`
  `DatabaseSync(path, { readOnly: true })` — zero native deps):
  - `tasks`: `id`, `title`, `body`, `assignee`, `status`, `priority`,
    `created_by`, `created_at`, `started_at`, `completed_at`, `workspace_kind`,
    `branch_name`, `project_id`, `consecutive_failures`, `last_failure_error`,
    `last_heartbeat_at`, `current_run_id`, `workflow_template_id`,
    `current_step_key`, `skills`, `model_override`, `provider_override`,
    `reasoning_effort`, `session_id`, `block_kind`, `block_recurrences`,
    `completion_contract`. (`workflow_template_id` / `current_step_key` are v2
    groundwork — ignored by dispatcher in v1.)
  - `task_links`: `(parent_id, child_id)` — the real dependency DAG primitive.
  - `task_runs`: `id`, `task_id`, `profile`, `step_key`, `status`
    (`running|done|blocked|crashed|timed_out|failed|released`), `started_at`,
    `ended_at`, `outcome`, `summary`, `error`.
- **Live baseline (2026-12-07):** `default` board has 0 tasks;
  `thorns-and-theory` ("Thorns & Theory Site") has 3 `archived` tasks
  (`copywriter`, `artdirector`, `strategist`).

---

## 3. Unified list model & filter groups

Filter tabs: `all` | `scheduled` | `running` | `needs_you` | `review` | `done` | `paused`.

| Filter group | Cron job condition | Kanban task condition |
|---|---|---|
| `scheduled` | `enabled === true` and `state !== 'paused'` | `status === 'scheduled'` (labelled "Kanban queued — no timer" in detail) |
| `running` | *(cron wire does not report live in-flight run)* | `status === 'running'` |
| `needs_you` | `last_error` or `last_fire_error` or `last_delivery_error` non-empty | `status === 'blocked'` or `status === 'triage'` |
| `review` | — | `status === 'review'` |
| `done` | — | `status === 'done'` or `status === 'archived'` |
| `paused` | `enabled === false` or `state === 'paused'` | `status === 'todo'` or `status === 'ready'` (idle/queued) |
| `all` | every cron job | every non-archived task (plus archived when `includeArchived=1`) |

Notes:
- A cron job with both `paused` and a `last_error` appears in `paused` as its
  primary `group`, and carries `hasError: true` so `needs_you` also surfaces it.
- Kanban `scheduled` maps to `scheduled` with an explicit subtitle distinguishing
  it from a cron schedule so users never mistake it for a timer.

---

## 4. Bridge HTTP API (`/api/automation*`)

All routes require the existing bearer token (`Authorization: Bearer <token>`).
The API **never** accepts filesystem paths or shell commands.

### 4.1 `GET /api/automation`

Query params:
- `profile?: string` — optional profile scope hint for cron (falls back to
  launch store on `profile_mismatch`, honestly reported in `sources.cron.scoped`).
- `includeArchived?: '1' | 'true'` — include `archived` kanban tasks (default `false`,
  returned count still reported in `boards[].archivedCount`).

Response `200`:

```ts
export type AutomationGroup =
  | 'scheduled'
  | 'running'
  | 'needs_you'
  | 'review'
  | 'done'
  | 'paused'

export interface AutomationSourceStatus {
  available: boolean
  mode: 'gateway' | 'local-readonly'
  scoped?: string | null          // cron only: proven profile scope, or null if launch store
  gatewayRunning?: boolean | null // cron only
  error?: string | null           // partial failure message; never hidden as empty list
}

export interface KanbanBoardSummary {
  slug: string
  name: string
  description: string
  archived: boolean
  taskCount: number
  archivedCount: number
  error?: string | null           // per-board open/read error (locked, corrupt, etc.)
}

export interface CronAutomationItem {
  kind: 'cron'
  id: string                      // "cron:<job_id>"
  jobId: string
  title: string                   // name || job_id
  group: AutomationGroup
  needsAttention: boolean
  enabled: boolean
  state: string                   // "active" | "paused" | raw state
  schedule: string
  repeat: string | null
  deliver: string | null
  nextRunAt: string | null
  lastRunAt: string | null
  lastStatus: string | null
  lastError: string | null
  promptPreview: string | null    // read-only preview; never round-tripped
  skills: string[]
  continuity: boolean
  scopedProfile: string | null    // null = launch profile store
  actions: ('pause' | 'resume' | 'remove')[]
}

export interface KanbanAutomationItem {
  kind: 'kanban'
  id: string                      // "kanban:<boardSlug>:<taskId>"
  boardSlug: string
  boardName: string
  taskId: string
  title: string
  group: AutomationGroup
  needsAttention: boolean
  status: string                  // raw kanban column
  assignee: string | null
  priority: number
  createdAt: number               // unix seconds
  startedAt: number | null
  completedAt: number | null
  consecutiveFailures: number
  lastFailureError: string | null
  blockKind: string | null
  parentIds: string[]
  childIds: string[]
  sessionId: string | null
  actions: []                     // strictly read-only in v1
}

export type AutomationItem = CronAutomationItem | KanbanAutomationItem

export interface AutomationListResponse {
  items: AutomationItem[]
  sources: {
    cron: AutomationSourceStatus
    kanban: AutomationSourceStatus
  }
  boards: KanbanBoardSummary[]
}
```

### 4.2 `GET /api/automation/cron` & `POST /api/automation/cron`

- `GET /api/automation/cron` — lists cron jobs (`include_disabled: true`) via
  `cron.manage`, returning `{ source: 'cron', scoped, gatewayRunning, jobs, items }`.
- `POST /api/automation/cron` — strict action allowlist:
  - `list`: `['action', 'include_disabled', 'profile']`
  - `add`: `['action', 'name', 'schedule', 'prompt', 'repeat', 'continuity', 'deliver', 'profile']`
    (requires non-empty `schedule` and `prompt`)
  - `remove` / `pause` / `resume`: `['action', 'name', 'profile']`
    (requires non-empty `name`, which is the `job_id`)
- Tool-level failures (`result.error` or `result.success === false`) return HTTP
  `502` with `{ error }` — never `200`.

### 4.3 `GET /api/automation/kanban/tasks/:boardSlug/:taskId`

Read-only detail endpoint for a task drawer. Validates `boardSlug` against
`^[a-z0-9][a-z0-9_-]*$` (or `default`) and resolves only inside the
server-configured Hermes root (`FRANGE_HERMES_HOME` or `HERMES_HOME` or
`%LOCALAPPDATA%/hermes` / `~/.hermes`). Never exposes raw host `workspace_path`.

Returns:
```ts
export interface KanbanTaskDetail extends KanbanAutomationItem {
  body: string | null
  result: string | null
  createdBy: string | null
  workspaceKind: string
  branchName: string | null
  modelOverride: string | null
  providerOverride: string | null
  skills: string[]
  runs: Array<{
    id: number
    profile: string | null
    status: string
    outcome: string | null
    startedAt: number
    endedAt: number | null
    summary: string | null
    error: string | null
  }>
}
```

---

## 5. Security & isolation

1. **No client-supplied paths or commands.** Kanban root is resolved exclusively
   server-side from `FRANGE_HERMES_HOME` → `HERMES_HOME` → platform default
   (`%LOCALAPPDATA%/hermes` on Windows, `~/.hermes` elsewhere).
2. **Strictly read-only SQLite.** Opened with `new DatabaseSync(dbPath, { readOnly: true })`.
   Never creates files, never writes, never runs schema migrations.
3. **Media denylist untouched.** `kanban.db` stays deny-listed from media
   serving (`apps/bridge/src/media.ts`).
4. **Version-tolerant projection.** Before querying `tasks` / `task_links` /
   `task_runs`, inspect `PRAGMA table_info(tasks)` and select only existing
   columns so older or newer Hermes kanban schemas degrade cleanly instead of
   crashing.

---

## 6. Reference platform & phased rollout

1. **Bridge (`apps/bridge/src/automation.ts` + `automation-kanban.ts` + tests):**
   - Implement `/api/automation`, `/api/automation/cron`,
     `/api/automation/kanban/tasks/:boardSlug/:taskId`.
   - Unit tests with temp read-only SQLite DBs + fake gateway RPC.
   - Restart live bridge on `:8787` and run live verification:
     - `GET /api/automation` returns `journal-neon-pulse` + `default` and
       `thorns-and-theory` boards (3 archived tasks visible with `includeArchived=1`).
     - Disposable cron lifecycle: `add` → `list` → `pause` → `resume` → `remove`.
       Zero mutations to `journal-neon-pulse` or any `kanban.db`.
2. **Reference client — Windows (`apps/windows`):**
   - Add an **Automation** navigation entry in the sidebar header/footer (opening
     `AutomationPage` — same clean Frame navigation pattern as `BotDetailPage` /
     `SettingsPage`).
   - List-first view with filter pills (`All`, `Scheduled`, `Running`,
     `Needs you`, `Review`, `Done`, `Paused`), toggle for archived kanban tasks,
     honest source/scope banners, detail pane/drawer, "+ New scheduled job"
     dialog (schedule + full prompt + optional name/deliver), and Pause/Resume/Remove
     on cron rows.
   - Unit tests in `apps/windows.tests` for JSON parsing, group filtering, and
     honest scope/error banners.
3. **Ports (after Windows reference lands):** Android (`apps/android`) and Apple
   (`apps/apple`).

---

## 7. Hermes fork backlog (required for v2)

Tracked as upstream/fork work (reference implementation: Hermes dashboard plugin
REST API `/api/plugins/kanban/*` + `hermes_cli/kanban_db.py`):

1. **Canonical Kanban RPC facade:** `kanban.boards`, `kanban.list`, `kanban.get`,
   `kanban.create`, `kanban.mutate` (preserving claim locks, run ownership, and
   `task_events`). Unlocks remote/mobile kanban access and pipeline template
   creation without touching SQLite from the bridge.
2. **Expanded `cron.manage` actions:** `get` (returns full prompt), `update`,
   `duplicate`, and `run` (manual one-shot trigger).
3. **Host-scoped profile cron access:** allow `cron.manage` with `profile` across
   multiplexed profiles without `profile_mismatch`.
