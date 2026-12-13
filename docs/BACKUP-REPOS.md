# Windows reinstall: Git backup plan

**Do not start reinstalling until the urgent Hermes fork commits and every dirty worktree below have been pushed or independently retained.** This is a plan, not an execution log: no repository was changed, committed, or pushed for this report.

Audit source: `C:\Users\sifat\AppData\Local\Temp\git-backup-audit.json` (143 checkouts in `project-inventory.json`; the audit's supplied totals are 36 NO-REMOTE, 20 COMMIT-THEN-PUSH, 2 PUSH-NOW, 19 SAFE-TO-DROP). Archived copies are still present under `C:\frange-archive\old-projects-20261213-142703` per its manifest. Counts are audit verdict counts, not the number of repos in the plan: live verification found stale verdicts and worktree changes.

## Most urgent: Hermes fork

The staged live checkout `C:\Users\sifat\AppData\Local\hermes\hermes-agent` reports:

```
## frange-live...fork/frange-live [ahead 28]
fork https://github.com/sifatbhatia/hermes-agent.git
origin https://github.com/NousResearch/hermes-agent.git
frange-live fork/frange-live fd0534113c
UNPUSHED frange-live=28
```

Its `origin` is reachable (`git ls-remote --exit-code origin HEAD` returned `250d2d02d974a574f3d4d30427d86190b4ad0325`, exit 0); that proves upstream reachability, **not** that the fork has the 28 commits. The current branch tracks the fork; push it explicitly to the fork, then verify the same 28 commits are gone:

```powershell
git -C "$env:LOCALAPPDATA\hermes\hermes-agent" push fork frange-live
git -C "$env:LOCALAPPDATA\hermes\hermes-agent" rev-list --count frange-live --not --remotes
```

Separately, `C:\Users\sifat\projects\hermes-agent` was listed in the supplied audit as two commits ahead of no remote. During verification it showed `frange-live...origin/frange-live` and `UNPUSHED frange-live=0` (the audit is stale); its `origin` is the fork and `upstream` is NousResearch. **Do not assume this explains the other checkout’s 28 commits**: compare full hashes before considering it backed up.

## Live checks and how to read them

For flagged worktrees, read-only checks used `git status --short --branch`, `git remote -v`, `git ls-remote --exit-code origin HEAD`, `git for-each-ref refs/heads`, and `git rev-list --count <branch> --not --remotes`. `git ls-remote` exit 0 means reachable; exit 128 / “Repository not found” means it is not a usable backup target. The full checked output is summarized below. An ordinary `git push` only pushes the current branch when it is configured to do so; inspect **every** branch with nonzero `rev-list` count and push it explicitly.

### Verified commit / remote hazards

| Repo | Remote and tracking result | Local-only branch commits | Action |
|---|---|---:|---|
| `%LOCALAPPDATA%\hermes\hermes-agent` | `origin` NousResearch reachable; current branch tracks `fork/frange-live` | `frange-live=28`; other listed branches 0 | Push `fork frange-live` immediately. |
| `C:\Users\sifat\projects\hermes-agent` | Fork `origin` configured; `frange-live` tracks it | 0 at verification (audit had said 2) | Audit stale; do not duplicate/push blindly. |
| `C:\Users\sifat\code\sifs-utilities` | `origin` reachable; `cleanup/portfolio-ready` has **no upstream** | `cleanup/portfolio-ready=3`, `main=0` | After reviewing worktree, push branch explicitly with `-u origin cleanup/portfolio-ready`. |
| `C:\Users\sifat\Documents\hermes-agent\polina-mail-explorer` | No origin; `ls-remote origin` exit 128 | `main=1` | Keep/create a private remote, push branch, and preserve dirty tree. Duplicate OneDrive path is same HEAD `612a2d1`, same dirty project. |
| `C:\Users\sifat\OneDrive\Documents\hermes-agent\rage-parties` | No origin; `ls-remote origin` exit 128 | `main=1` | Create remote first; preserve dirty tree. |
| `C:\Users\sifat\veyra-workspace\PlayTorrioV3` | Configured origin returns “Repository not found”; exit 128 | `main=0` locally-only count | Fix/create a reachable authorized remote; do not push to this URL. |

The following flagged repositories had a reachable origin (`ls-remote` exit 0) and zero unpushed current or other local branches at verification: `.claude\plugins\marketplaces\neon` (`main=0`); Hermes plugins `hermes-app-push`, `hermes-app-widgets`, `opencode-free-acp` (each `main=0`, plugin push/widgets are detached HEAD); `searxng\src` (`master=0`); `xps-reference` (`master=0`); `Documents\projects\siftech` (`main=0`); this repo `C:\Users\sifat\hermes-companion` (`experimental-ui=0`, `master=0`); `leila` (`main=0`); `mtkclient` (`main=0`); `clipkeep` (`master=0`); `jworra` (`main=0`); portfolio copies (`feat/live-snapshot-rebuild`, `feat/siftion-design-system-rewrite`, `fix/gsap-strict-mode`, `footer-sifat-bhatia`, `main`: all 0); `Siftion-Design-System` (`main=0`); `backbeat` (`main=0`); `caption` (`main=0`); and `Signet` (`main=0`). **Zero commits ahead is not a backup of dirty or untracked files.**

## Ordered push plan

Commands below are intentionally not run. First inspect and stage only reviewed user files: several worktrees contain generated output, backups, logs, data, or build artifacts. Do not `git add -A` indiscriminately. Commit commands are suggestions, not authorization to commit.

### A. Safe to push now (committed history only)

The audit marked two repositories PUSH-NOW. The live Hermes checkout is the sole true push-now case (28 ahead). The projects checkout was already current at verification, so no push needed. Use the urgent command above. No other listed worktree is safe to push just because it has a remote: their uncommitted changes would remain local.

### B. Commit reviewed work, then push

For each reachable-origin repository below, review `git status`, stage selected paths, commit with the suggested message, and push the named branch. `git add -A` is deliberately omitted.

| Repo / branch | Audit dirty inventory; review warning | Suggested message / push |
|---|---|---|
| `%LOCALAPPDATA%\hermes\plugins\hermes-app-push` (detached) | 1 untracked file; live status shows `__pycache__/` only. No user edit identified. | Inspect first; do not commit cache. |
| `%LOCALAPPDATA%\hermes\plugins\hermes-app-widgets` (detached) | 1 modified, 2 untracked; live `store.py`, `__pycache__/`, `core.py.bak-pre-desktop-fallback`. Avoid cache/backup; review store.py. | `Preserve widget store changes`; push only after attaching a named branch (detached HEAD). |
| `%LOCALAPPDATA%\hermes\plugins\opencode-free-acp` `main` | 2 modified: `constants.py`, `plugin.yaml`. | `Update OpenCode ACP plugin configuration`; `git push origin main`. |
| `C:\Users\sifat\code\sifs-utilities` `cleanup/portfolio-ready` | 51 modified, 26 untracked; major product/UI work plus `.motion-evidence/`. Separate from 3 unpushed commits. Inspect generated evidence. | `Finish portfolio-ready utilities refresh`; push with `git push -u origin cleanup/portfolio-ready`. |
| `...\xps-reference` `master` | 14 untracked ACPI `.dsl` files under `EFI-PREINST/OC/ACPI`. Verify intended user files, not generated/vendor artifacts. | `Add XPS 9700 ACPI reference tables`; `git push origin master`. |
| `C:\Users\sifat\hermes-companion` `experimental-ui` | 3 untracked: Android assets, `docs/ui-inventory/`, audit scripts. **This report is being written in this active checkout; do not stage the report blindly.** | Review assets and scripts; `Add UI inventory and audit tooling`; `git push origin experimental-ui`. |
| `C:\Users\sifat\leila` `main` | 4 modified, 2 untracked; includes `backups/` and `AGENTS.md`; inspect backup contents/secrets before staging. | `Update launcher settings and quick settings`; `git push origin main`. |
| `C:\Users\sifat\mtkclient` `main` | 2 modified, 2 untracked; `hwparam.json`, `logs/` may contain device-specific/sensitive data. Do not push without review/redaction. | `Update device port handling`; `git push origin main`. |
| `OneDrive\...\clipkeep` `master` | 58 modified, 73 untracked, extensive app work; many `.next-*` verification/build dirs and local data. Check secrets and generated files; archived copy has clean HEAD only. | `Update Clipkeep app and backup flows`; `git push origin master`. |
| `OneDrive\...\jworra` `main` | 5 modified, 11 untracked; includes `.bak` files, images/fonts/brand assets. Review backups and assets. | `Add Dialogxe catalog and brand assets`; `git push origin main`. |
| `OneDrive\...\sifat-portfolio-nextjs` `feat/siftion-design-system-rewrite` | 5 untracked: `AGENTS.md`, `CLAUDE.md`, dev logs, `.next/`. Logs/build output likely not commit material. | Review and stage only instructions worth keeping; push branch explicitly. |
| `OneDrive\...\sifat-tech-rebuild` `feat/live-snapshot-rebuild` | 49 modified, 47 untracked, substantial current site work; JSON/draft/log files may be local data. Review before staging. | `Rebuild portfolio snapshot and journal`; `git push origin feat/live-snapshot-rebuild`. |
| `OneDrive\...\Siftion-Design-System` `main` | 47 modified, 22 untracked, substantial brand/font/sound work. | `Expand Siftion design system and brand guide`; `git push origin main`. |
| `C:\Users\sifat\projects\backbeat` `main` | 4 modified, 6 untracked; `.wrangler/` generated local state, inspect before excluding. | `Add public site preview`; `git push origin main`. |
| `C:\Users\sifat\projects\caption` `main` | 10 untracked brand-guide files/assets. Verify generated fonts/site output. | `Add Namesake brand guide`; `git push origin main`. |
| `C:\Users\sifat\projects\Signet` `main` | 2 untracked `backups/`, `verification/`; inspect for generated/sensitive files. | `Add Signet verification artifacts` only if desired; `git push origin main`. |
| `C:\Users\sifat\veyra-workspace\PlayTorrioV3` `main` | 11 modified, 10 untracked. Large external-player implementation; origin unavailable. Resolve remote before any push. | `Add external mpv player support`; see group C. |
| `.claude\plugins\marketplaces\neon` `main` | 1 modified marketplace config; tool-managed plugin clone of same repo as `.cache\plugins` at `ed8a081`. | Avoid pushing local marketplace config to upstream unless intended; preserve separately if needed. |
| `%LOCALAPPDATA%\searxng\src` `master` | Audit says 1017 modified + 40 untracked; live status is mass deletion/reappearance of the vendor tree. | **Do not commit or push.** This is an installed SearXNG application tree, not the user’s project. Reinstall/re-download it. |

Template for the deliberate stage/commit/push sequence (run separately in each repo only after reviewing paths):

```powershell
git -C 'REPO-PATH' status --short
git -C 'REPO-PATH' add -- 'REVIEWED/PATH'
git -C 'REPO-PATH' diff --cached
git -C 'REPO-PATH' commit -m 'SUGGESTED MESSAGE'
git -C 'REPO-PATH' push origin BRANCH
```

### C. Create/fix a remote first; retain work before reinstall

These are projects, not tool caches. No remote was configured for these repos; do not invent an upstream or push to a project you do not own. Create a private repository on the intended host, then set its URL and push. Preserve dirty/untracked files with a reviewed commit or a separate full working-tree backup.

| Repo | Audit size / HEAD date | Duplication evidence and recommendation |
|---|---:|---|
| `C:\Users\sifat\Documents\hermes-agent\polina-mail-explorer` (same checkout also in OneDrive) | 445.9 MB; `612a2d1`, 2026-10-07 | Both paths same hash and 11 dirty entries in inventory/audit 6 modified + 5 untracked. `ls-remote origin` fails because absent. Create private remote; commit reviewed dirty work and push, or retain full tree. |
| `C:\Users\sifat\OneDrive\Documents\hermes-agent\rage-parties` | 441.4 MB; `442b26e`, 2026-11-02 | 10 modified + 4 untracked; no matching remote repo in supplied inventory. Create private remote and preserve dirty tree. |
| `D:\bc\hermes-agent` | 573.8 MB; no commit date exposed by inventory (audit identifies as no-remote) | Compare full commit IDs to both Hermes checkouts before disposition; repo may be an upstream clone. Do not discard based on name alone. If it has a distinct local commit, push to an owned private remote or retain it. |
| `D:\bc\veyra` | 1896.3 MB; no commit date exposed | Likely overlaps `C:\Users\sifat\veyra` (`b68b6b66500`, 2026-07-30) but hash comparison was not performed. Compare full HEAD and subjects; if same project and no unique work, keep the reachable `sifatbhatia/veyra` clone. Otherwise private remote or retain. |
| `I:\2026 - archiive\downloads\Compressed\proj\willcall-redesign` | 2314.7 MB; no commit date exposed | Compare to reachable `C:\Users\sifat\projects\willcall-redesign` (`ae7ba0a`, 2026-12-09) and `veyra-workspace\willcall-redesign`; do not assume duplicate from title. Keep unique history/files or retain as-is. |
| `C:\Users\sifat\Documents\hermes-agent\cherry-tooth` | 222.3 MB; inventory shows no date | Exact commit `c15087f` also appears at OneDrive path; same repo content likely duplicate. Preserve any unique files, otherwise retain one copy only. |
| `C:\Users\sifat\OneDrive\Documents\hermes-agent\cherry-tooth` | 222.4 MB; inventory shows no date | Same `c15087f`; duplicate of Documents path. No remote. Keep one verified copy; push only to an owned remote if it is actual authored work. |
| `C:\Users\sifat\OneDrive\Documents\hermes-agent\polina-mail-explorer` | 445.9 MB; same `612a2d1`, 2026-10-07 | Duplicate path of Documents checkout, not a separate remote backup. Dirty work is present at both. |
| `D:\bc\clean-weather` | 1.1 MB | No commit metadata in inventory; inspect project files and hash/subject before classifying. If authored project, private remote or retain; otherwise junk. |
| `D:\bc\cdex wathcr` | 21.6 MB | No commit metadata; inspect before disposition. |
| `D:\bc\cursorremote` | 9.6 MB | No commit metadata; inspect before disposition. |
| `D:\bc\WindowsDeveloperConfig` | 2.6 MB | No commit metadata; likely configuration repo; retain or push only to owned private remote if customized. |
| `I:\2026 - archiive\downloads\tcl-fota-tool` | 1.0 MB | No commit metadata; inspect before disposition. |

**NO-REMOTE junk/cache classification:** do not push any of these: `C:\tmp\...\cache\uv\sdists-v10`, `%LOCALAPPDATA%\uv\cache\sdists-v9/v10` (package caches); `%USERPROFILE%\.codex\.tmp\plugins` and `D:\bc\.codex\.tmp\plugins` (plugin caches); `.codex\memories` / `memories_v2` (tool-managed memory, export separately if important); `gittest` (test repo); `D:\.openclaw\workspace*`, `D:\bc\.openclaw*\workspace` (tool workspaces); `D:\bc\.codex\vendor_imports\skills` and `.cursor\plugins\cache\...` (vendored/plugin cache); `D:\backup\wsl-ubuntu\home` (already a backup image/tree, inspect separately). `D:\bc\cdex wathcr`, clean-weather, cursorremote and tcl-fota-tool remain unclassified until inspected; no remote/commit evidence means do not discard automatically.

### D. Do not push

- `%LOCALAPPDATA%\searxng\src`: installed/vendored application checkout with roughly 1,000+ tree changes (audit: 1017 modified, 40 untracked; inventory: 1057 dirty). The live status shows wholesale deletions alongside untracked replacements. This is not a user source project. **Never push this state to `searxng/searxng`.** Preserve only intentional local config separately, otherwise reinstall the application.
- Tool caches, vendored skills, generated `.next*`, `.wrangler`, `__pycache__`, logs, and device-local data are not automatic commit candidates.
- The 19 `SAFE-TO-DROP` verdicts are safe only for the checked-out committed tree; do not delete/move during this plan. They include clean clones with reachable remotes. Remote reachability was not checked for every clean clone in this report.

## The 16 staged archive copies

Manifest says 16 copies were moved; **do not treat the archive as disposable**. It records HEAD and dirty counts, not a file-level comparison. The archive is an additional local copy, not a remote backup.

| Archived `from` (abbreviated) | HEAD / dirty at move | Finding |
|---|---|---|
| `C:\ck\clipkeep` | `3ed8017`, 0 | Same committed HEAD as current OneDrive Clipkeep; no unique committed history shown. |
| `hermes-app-research\hermes-agent` | `4ae91d1a`, 0 | Older than current Hermes; verify this historical source version is represented upstream before dropping. |
| `veyra-workspace\sifs-utilities` | `699cc6c`, 28 | Same base as remote main, but 28 dirty files are unique unless separately preserved; retain/archive until reconciled with `code\sifs-utilities`. |
| `veyra-workspace\jworra` | `2802cc0`, 8 | Same base as current OneDrive repo, 8 dirty files. Compare/archive before deciding; not pushed by current HEAD. |
| `Documents\hermes-agent\jworra` | `3f12955`, 0 | Older commit than current OneDrive `2802cc0`; check whether its commit is ancestor/upstream. |
| `Documents\hermes-agent\sifat-tech-rebuild` | `e867481`, 83 | 83 dirty entries; current similarly named repo has distinct work. **Must preserve/reconcile**; archive contains potentially unique work. |
| `Documents\hermes-agent\sifat-portfolio-nextjs` | `e867481`, 38 | Same base but dirty; archive until every intended file is reconciled. |
| `C:\Users\sifat\sifat-portfolio-nextjs` | `1e4eb5b`, 1 | Distinct older HEAD; inspect its single dirty file and history. |
| `Documents\hermes-agent\Siftion-Design-System` | `aee0c9b`, 42 | Dirty historic copy; keep until compared against current OneDrive design system. |
| `hermes-companion-android-lumiere` | `e9fc811`, 12 | Dirty; distinct from the active root repo snapshot. Preserve until reconciled. |
| `hermes-companion-android-snapshot` | `e9fc811`, 11 | Same base, dirty; compare with previous archived snapshot and active checkout. |
| `interfrange-ios-ipa-build` | `e9fc811`, 10 | Dirty build checkout; retain until source changes are identified and copied/committed. |
| `projects\hermes-agent-reconcile` | `6edcc65454`, 18 | Dirty; compare with `hermes-agent-interfrange-isolated` (same HEAD) and active branch; retain unique work. |
| `projects\hermes-agent-interfrange-isolated` | `6edcc65454`, 9 | Dirty; same base as reconcile; reconcile unique files before dropping either. |
| `veyra-workspace\Signet` | `9039067`, 41 | Dirty historic copy; distinct from current `projects\Signet` HEAD `c3fd89d`; preserve until reconciled. |
| `veyra-workspace\willcall-redesign` | `05947aa`, 12 | Dirty historic copy; current `projects\willcall-redesign` differs; preserve until reconciled. |

Manifest `kept` copies also hold dirty work: `code\sifs-utilities` (77), OneDrive `jworra` (16), OneDrive portfolio (5), OneDrive design system (69), active companion (3), and Signet (2). Manifest `skipped` includes `sifat-tech-rebuild` (96) and other protected copies; those were not moved. These are separate from the 16 staged copies and must also be backed up.

## NO-REMOTE projects: duplicate-check evidence still needed

The supplied inventory exposes commit date/hash for user-profile repos, but not for the `D:\bc` and `I:\` entries. The audit exposes size only. **No subject/hash comparison was fabricated:** run `git -C PATH log -1 --format="%H %cs %s"` and compare full hashes / subjects against candidate remote clones before declaring duplicates. `cherry-tooth` and `polina-mail-explorer` duplicate evidence above is based on identical short HEAD IDs in inventory, not proof that dirty trees match.

## CI / Actions side effects

The verification sweep checked whether `.github/workflows` exists on flagged repositories. Repos with workflows present: `.claude\plugins\marketplaces\neon`, `hermes-agent` live and projects checkout, `opencode-free-acp`, `searxng\src`, `PlayTorrioV3` (remote unavailable), `hermes-companion`, `mtkclient`. A push to their configured GitHub branches may trigger Actions; workflow presence does not guarantee a run (branch/path filters and permissions apply). Others in the flagged push list returned `WORKFLOWS=False`. The safe-to-drop clean clones were not all checked for workflow files.

## Final checks after each successful push

```powershell
git -C 'REPO-PATH' status --short --branch
git -C 'REPO-PATH' rev-list --count BRANCH --not --remotes
git -C 'REPO-PATH' ls-remote --heads origin BRANCH
```

Keep the archive and all dirty working trees until the remote commit is visible **and** every uncommitted file has either been deliberately committed or retained in another verified backup. Git push does not back up uncommitted, ignored, or untracked files.
