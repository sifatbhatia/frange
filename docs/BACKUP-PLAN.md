# Backup & reinstall — the plan

Synthesis of three audits run on 2026-12-13. Detail lives in:

- `docs/BACKUP-DATA.md` — irreplaceable non-git data, secrets locations, VM decisions
- `docs/BACKUP-REPOS.md` — per-repo push plan, orphan triage, CI side effects
- `docs/REINSTALL-INVENTORY.md` — software, toolchains, tasks, env, WSL, restore order
- `docs/MACHINE-MIGRATION.md` — the layout to rebuild into

Raw measurements: `%TEMP%\disk-analysis.json`, `project-inventory.json`, `git-backup-audit.json`.
Scripts: `analyze-disk.ps1`, `find-project-copies.ps1`, `git-backup-audit.ps1`,
`stage-old-projects.ps1`, `backup-machine.ps1`.

## 1. The shape of the problem

C: is **918 GB used, 35.6 GB free**. Full walk: 2,175,346 files, 19 minutes, read-only.

| Area | GB |
|---|---:|
| Users | 560.9 |
| Program Files (x86) | 109.5 |
| Windows | 92.3 |
| games | 46.2 |
| root files (pagefile) | 32.0 |
| 3uTools9 | 24.2 |
| Program Files | 20.8 |
| frange-archive | 6.7 |

Profile: **AppData 377**, Documents 43, OneDrive 32.2, indexroom-library 17.1,
veyra-workspace 13.7, AndroidDesktop 13.6, hermes-companion 11.9, projects 10.8.

**Verified corrections to earlier estimates:**

- Hermes home (`AppData\Local\hermes`) is **27.93 GB**, not 11.86 — that figure was the companion repo.
- Vivaldi `Default` profile is **9.68 GB**.
- OneDrive's 32.23 GB is **entirely local** — 869,655 files, **zero cloud-only placeholders**. It must
  be copied; nothing is already safe in the cloud by assumption.
- `MEMORY.DMP` is **30.86 GB**. `pagefile.sys` is system-protected (not hand-deletable).

## 2. Git is the cheap backup — and it is nearly done

143 checkouts across six drives. Audit verdicts: 19 SAFE-TO-DROP, 2 PUSH-NOW, 20 COMMIT-THEN-PUSH,
36 NO-REMOTE (most of those are tool caches, not projects).

**Done:** `projects\hermes-agent` pushed `1c7c9d982a..fd0534113c`. It now has **0 commits that exist
on no remote**.

**Correction to `BACKUP-REPOS.md`:** its "most urgent" item — 28 commits in the live checkout — is
**not at risk**. Verified: live HEAD = fork HEAD = `origin/frange-live` on GitHub
(`fd0534113c`), and `merge-base --is-ancestor` confirms containment. The 28 is a stale remote-ref in
the live clone (its `fork` remote was not re-fetched after the push). No action needed.

**Still to do before wiping:** the 20 COMMIT-THEN-PUSH repos hold uncommitted work that a push alone
will not save, and the real NO-REMOTE orphans (`D:\bc\veyra` 1.9 GB, `D:\bc\hermes-agent` 574 MB,
`polina-mail-explorer` 446 MB ×2, `rage-parties` 441 MB, `cherry-tooth` 222 MB ×2) need either a
remote or a copy. `searxng\src` (1017 modified) is an installed application — **do not push it**.

## 3. Space you can reclaim today, losing nothing

| What | GB |
|---|---:|
| `C:\Windows\MEMORY.DMP` | 30.9 |
| Stremio cache | 5.9 |
| Duplicate Fedora ISO (keep one) | 2.8 |
| Android AVD `ram.img` boot snapshot | 4.0 |
| node_modules (all trees) | 51.3 |
| App/browser caches | 46.9 |
| `.next` build output | 10.9 |
| Python venvs + site-packages | 12.6 |

**~165 GB**, all regenerable. Deleting caches before copying also shrinks the backup dramatically.

## 4. What must be copied

Estimated **145–165 GB** (or 160–180 GB with the browser profile and AVD user data). Target `I:`
has 190.8 GB free — it fits, but only if the exclusions below are applied. `D:` has 114.1 GB free
as overflow.

Priority order:

1. **Credentials & agent state (< 40 GB).** Hermes home 27.93 GB (include `state.db` **with**
   `-wal`/`-shm`), `.ssh`, `.codex` memories/sessions/auth, Devin `sessions.db` 2.88 GB,
   `hermes-backups` 1.34 GB, `~/.hermes-companion` (bridge token, thread/media registries),
   `~/.hermes` (the second home — it still holds a `.env`).
2. **Personal & work (~110 GB).** Documents 43 GB minus ISOs/installers/git trees, OneDrive 32.2 GB,
   indexroom-library 17.1 GB, non-git parts of veyra-workspace, `leila\backups`, Pictures + Videos.
3. **Mail & browser (~15 GB).** Outlook `.ost` 4.69 GB — **export to PST instead**, an OST is a
   server cache and not a portable backup. Vivaldi profile 9.68 GB — export bookmarks/passwords;
   the login DB is DPAPI-bound and will not survive a reinstall.
4. **Only if you decide you need them:** AVD user data, WSL, WSM VM.

## 5. Decisions only you can make

| Thing | Size | Question |
|---|---:|---|
| WSL Ubuntu `ext4.vhdx` | 36.9 GB | Anything inside you need? `wsl --export Ubuntu I:\backup\ubuntu.tar` preserves it whole. Distro is currently **Stopped**. |
| WSM `disk.qcow2` | 41.2 GB | Is that macOS VM configured work, or rebuildable? |
| Android AVD userdata | 2.97 GB | Unique app/test data inside the emulator? |
| Outlook OST | 4.69 GB | Is all mail server-backed? If not, export PST first. |
| Vivaldi profile | 9.68 GB | Do you need local browser state, or is sync enough? |

Copying WSL + WSM as well would add ~78 GB and **exceed** the 190 GB target — decide before starting.

## 6. Order of operations

1. **Reclaim** the ~165 GB above (caches especially) so the copy set is smaller.
2. **Push** what can be pushed; commit-or-copy the 20 WIP repos; resolve the real orphans.
3. **Export** WSL if wanted; export Outlook PST; export browser bookmarks/passwords.
4. **Copy** the data set to `I:` — `backup-machine.ps1 -Destination I:\frange-backup -StopServices`
   covers the Hermes/bridge/secrets core; the rest is a plain file copy.
5. **Verify** before wiping: `manifest.json` repo heads/branches, `state.db` + `-wal` + `-shm`
   present, `bridge.json` present, 16 profile names, and a spot-check that a few personal files open.
6. **Reinstall**, then rebuild using `REINSTALL-INVENTORY.md` in dependency order.
7. **Restore** into the layout in `MACHINE-MIGRATION.md` — one live checkout, state outside code.
8. **Verify again**: `/health` green, 16 bots, an old conversation renders, contract check passes.

## 7. What this plan does not cover

- **Secrets stay plaintext.** Consolidating them is tidier, not safer; a vault is a separate decision.
- **`state.db` is 1.15 GB and growing** (plus a 1.46 GB pre-cleanup backup). Retention is undecided.
- **27,278 read errors** during the walk (permissions). "Not seen" is not proof of absence — the
  copy step should log its own errors and be checked.
- **Apple builds remain CI-only**, whatever the local layout.