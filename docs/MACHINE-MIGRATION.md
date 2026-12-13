# Machine migration — reinstall without losing the work

Written 2026-12-13 from an actual inventory of this machine, not from memory.

## 1. What is actually here

| Path | Size | Verdict |
|---|---|---|
| `%LOCALAPPDATA%\hermes\hermes-agent` (live checkout) | 5.7 GB | **rebuildable** — git + venv |
| `%LOCALAPPDATA%\hermes\tools` (python, node) | 3.9 GB | **rebuildable** — installers |
| `C:\Users\sifat\projects\hermes-agent` (fork) | 1.3 GB | **rebuildable** — git |
| `%LOCALAPPDATA%\hermes\profiles` (16 bots) | 2.35 GB | **keep** (minus browser caches) |
| `%LOCALAPPDATA%\hermes\state.db` (+ `-wal`, `-shm`) | 1.15 GB | **keep — all conversation history** |
| `%LOCALAPPDATA%\hermes\sessions` | 108 MB | keep |
| `%LOCALAPPDATA%\hermes\logs` | 124 MB | drop |
| `~\.hermes-companion` | 11 MB | **keep** — bridge token, thread/media registries |
| `~\.hermes` | 31 MB | **keep** — a second home holding `.env` + account files |

Roughly **11 of 14 GB is disposable**. The irreplaceable core is ~1.3 GB plus secrets.

### The scatter, named

1. **Four copies of hermes-agent**: `projects\hermes-agent`, `projects\hermes-agent-interfrange-isolated`,
   `projects\hermes-agent-reconcile`, and the live `%LOCALAPPDATA%\hermes\hermes-agent`.
   Today a deploy failed because the live copy carried a *stale uncommitted hot-patch* that the fork
   had already superseded. That is the cost of this duplication, paid in debugging time.
2. **Two Hermes homes**: `%LOCALAPPDATA%\hermes` (real) and `~\.hermes` (older, but still holding a
   `.env` and `antigravity-accounts.json`). Secrets split across two roots is a correctness problem,
   not just untidiness.
3. **Nine scheduled tasks**, three of them dead: `Hermes_Patch_Restoration_20261015`,
   `Hermes_Path_Probe_Temporary`, `Hermes_Gateway_Watch` (disabled). The rest are real:
   `Hermes_Gateway`, `Hermes_Edge`, `Hermes_Bot_Backend`, `Hermes_Kilo_Free_Relay`, and the
   Devin/OpenCode bridge watchdogs.

## 2. Windows or Linux?

The honest constraint is **what you can build locally**:

| Need | Windows | Linux |
|---|---|---|
| Bridge + gateway (Python/Rust) | ✅ | ✅ |
| Android app (Gradle) | ✅ | ✅ |
| **Windows app (WinUI 3)** | ✅ | ❌ — CI only |
| iOS / macOS | ❌ (CI) | ❌ (CI) |
| Scheduled services | Task Scheduler | systemd (cleaner, logs in one place) |
| Path/CRLF hazards | present (`MSYS_NO_PATHCONV`, `.cmd` shims) | gone |
| node-pty / terminal agents | works | works |

**Recommendation: reinstall Windows, but restructure.** You keep local WinUI builds and the existing
service story, and you fix the actual problem — which is layout and duplication, not the OS. Linux
would remove the CRLF/path class of bug and give you systemd, but it costs you local Windows-app
builds and a porting pass over Windows-specific code paths. That is a separate project; do not bundle
it with a reinstall.

If you *want* Linux anyway, do it as a second phase after the layout below is proven, because the
layout is what makes the OS switch cheap.

## 3. Target layout (one root, four kinds of thing)

```
C:\frange\
  code\        git checkouts only — hermes-agent (fork), hermes-companion, other repos
  state\       HERMES_HOME: state.db, profiles, sessions, memories, skills, cron
  bridge\      FRANGE_BRIDGE_DATA_DIR: bridge.json, threads.json, media-registry.json, workspace
  secrets\     .env / auth.json / vault, referenced by config, never inside a checkout
  tools\       python, node, rust — installed, never committed
```

Rules that keep it from rotting again:

- **One live checkout.** The gateway runs from `code\hermes-agent` directly; delete the
  `%LOCALAPPDATA%\hermes\hermes-agent` copy and the deploy script's pull-into-live step. The
  divergence bug becomes structurally impossible.
- **State is never inside code.** `HERMES_HOME` and `FRANGE_BRIDGE_DATA_DIR` point at `state\` and
  `bridge\`. Both are already supported environment overrides.
- **One home.** `~\.hermes` is merged into `state\` and removed, so there is exactly one `.env`.
- **Nothing temporary becomes a scheduled task.** Temporary probes run in a terminal.

## 4. Runbook

### Phase 0 — freeze (before touching anything)
- [ ] Commit and push every repo. `hermes-companion` currently has uncommitted work; the fork is clean.
- [ ] Note the branch of each repo (`experimental-ui`, `frange-live`) — the manifest records them.
- [ ] Stop `Hermes_Gateway` and `Hermes_Edge` so `state.db` is not mid-write.

### Phase 1 — export
```powershell
pwsh -File scripts/backup-machine.ps1 -Destination E:\frange-backup -StopServices
```
- [ ] Copy the produced folder **off the machine** (external drive or another PC).
- [ ] Open `manifest.json`: repo heads, branches, dirty counts, task definitions, 16 profile names.
- [ ] Confirm `state.db`, `state.db-wal`, `state.db-shm` are all present.
- [ ] Confirm `hermes-companion\bridge.json` exists (the pairing token).

### Phase 2 — reinstall
- [ ] Install Windows; keep the same user name so paths in configs stay valid, or plan to rewrite them.
- [ ] Install toolchains into `C:\frange\tools`: Git, Node 22+, Python 3.14, Rust, .NET 10, JDK 21, Android SDK.
- [ ] Create `C:\frange\{code,state,bridge,secrets,tools}`.

### Phase 3 — restore
- [ ] Clone repos into `code\` at the branches/heads in the manifest; verify `git rev-parse HEAD` matches.
- [ ] Copy `state\` and `bridge\` back; put secrets in `secrets\` and point config at them.
- [ ] Set `HERMES_HOME=C:\frange\state` and `FRANGE_BRIDGE_DATA_DIR=C:\frange\bridge` **system-wide**.
- [ ] Recreate only the live tasks: `Hermes_Gateway`, `Hermes_Edge`, `Hermes_Bot_Backend`,
      `Hermes_Kilo_Free_Relay`, and the two bridge watchdogs. Leave the three dead ones behind.

### Phase 4 — verify (do not skip; this is the whole point)
- [ ] `GET /health` → `ok: true`, `gateway: true`.
- [ ] `GET /api/bots` → **16 profiles**, each with its model.
- [ ] Open an old conversation and confirm history renders (proves `state.db` survived).
- [ ] `scripts/verify-contract.ps1` passes.
- [ ] One real prompt end-to-end from the phone.

### Phase 5 — delete the duplication (only after Phase 4 is green)
- [ ] `projects\hermes-agent-interfrange-isolated`, `projects\hermes-agent-reconcile`
- [ ] `%LOCALAPPDATA%\hermes\hermes-agent` (the second live checkout)
- [ ] `~\.hermes` (after its `.env`/accounts are merged)
- [ ] The three dead scheduled tasks

## 5. What this does not solve

- **Secrets in `.env` files are still plaintext.** Moving them to one folder is tidier, not safer.
  A credential vault is a separate decision.
- **`state.db` is 1.15 GB and growing.** A reinstall is a good moment to decide a retention policy;
  copying it forever is not one.
- **CI still owns Apple builds.** No local layout changes that.