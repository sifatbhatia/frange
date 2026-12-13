# C: reinstall backup — non-Git data

**Audit date:** 2026-12-13. Scope is irreplaceable/non-Git data on C:. This uses the supplied 2026-12-13 disk inventory (2,175,346 files; 27,278 read errors) plus targeted listings of key profile folders. Sizes are inventory estimates, rounded GB; nested categories can overlap. Read errors mean “not found” is not proof of absence. Do not copy only files with familiar names: preserve databases with their sidecars and keep secrets private.

## Copy first — valuable and not safely reproducible

| Path | Size | Verdict / reason |
|---|---:|---|
| `C:\Users\sifat\Documents\` excluding verified Git checkouts and clearly re-downloadable images/installers | up to 43.04 GB total | **Must copy.** User documents, research, recovery evidence, project assets and arbitrary non-Git work. Includes `Documents\Codex` (contains generated outputs and recovery images as well as git-backed work); inspect and preserve non-repo outputs. Do not omit files just because they sit near a repo. |
| `C:\Users\sifat\OneDrive\` | 32.23 GB | **Must copy/verify cloud first.** Local files may be cloud-only or unsynced; the OneDrive copy may be the only complete copy. Check sync status and verify from OneDrive web before relying on it. Exclude Git checkouts only if their uncommitted/non-Git sibling data is separately retained. |
| `C:\Users\sifat\indexroom-library\` | 17.12 GB | **Must copy.** Library/work/archive/source data; not listed as a Git checkout. Contents are user-maintained and not reproducible from a clone. |
| `C:\Users\sifat\veyra-workspace\` non-Git content only | 13.69 GB total | **Must copy.** Inventory identifies multiple Git directories, but parent also has `atrium`, `atrium-backup-*`, `local-singles`, `sifat-tech-preview`, `stratus`, `tasks`, `uniprime-next`; preserve non-Git assets, local databases, backups and uncommitted content. Repo agent handles Git. |
| `C:\Users\sifat\leila\backups\` and any non-Git data under `C:\Users\sifat\leila\` | 2.58 GB parent | **Must copy.** `leila` is a repo, but has a distinct `backups` directory; do not treat that as cloneable. Inventory reports dirty files too (repo handling is separate). |
| `C:\Users\sifat\Videos\` and `C:\Users\sifat\Pictures\` | 1.27 GB + 0.33 GB | **Must copy.** Personal recordings, captures, screen recordings, photos and Resolve project backups. Also check Documents/OneDrive for media. |
| `C:\Users\sifat\AppData\Local\hermes\` excluding disposable caches/builds and Git checkout contents | 27.93 GB targeted recursive measurement | **Must copy.** Hermes agent state, sessions, memories, attachments, profile data, config, credentials, vault, databases and backups. The live `state.db` alone is 1.13 GB; `backups\state.db.pre-cleanup-20261210` is 1.46 GB. Copy the whole Hermes home for a first pass, then omit known caches only if space requires it. Preserve SQLite `-wal`/`-shm` with database or stop the owning app and make a consistent backup. |
| `C:\Users\sifat\.codex\` | 5.08 GB | **Must copy selectively.** Agent memories, sessions, attachments, auth/config and local state are not all recoverable from Git. Prioritize `memories*`, `sessions`, `archived_sessions`, `attachments`, `auth.json`, `config.toml`, `secrets`, `rules`, `AGENTS.md`; omit package/cache/vendor material if needed. |
| `C:\Users\sifat\AppData\Roaming\devin\` | 2.95 GB DB + small config | **Must copy.** `cli\sessions.db` contains agent session history; also retain `config.json` and `credentials.toml` securely. |
| `C:\Users\sifat\AppData\Local\Microsoft\Outlook\bsifat@gmail.com.ost` | 4.69 GB | **Must preserve/export.** Outlook OST is often a server cache and may be rebuildable for Exchange, but can contain unsynced mail. Ask whether all mail is server-backed; export important mail to PST before reinstall. Do not assume OST is a portable backup. |
| `C:\Users\sifat\hermes-backups\` | 1.34 GB | **Must copy.** Existing named pre-v1 Hermes backup; useful independent recovery point. |
| `C:\Users\sifat\AppData\Local\Vivaldi\User Data\Default\` | 9.68 GB targeted recursive measurement; `MailSearchDB` 1.52 GB | **Preserve profile if browser state matters.** Bookmarks/history/extensions/profile settings and browser mail state may be local; login database is protected by Windows DPAPI and is not reliably portable. Export bookmarks/passwords securely and verify sync first. |
| `C:\Users\sifat\AndroidDesktop\` | 13.60 GB | **Selective must-copy.** Android AVD may contain user-created emulator data/screenshots/app state; SDK and system images are re-downloadable. Preserve AVD user data only if needed (see decision below). |
| `C:\Users\sifat\.ssh\` | <0.01 GB | **Must copy securely.** SSH private key and host config may be the only access to remote systems. |

### Recommended copy set (190 GB target)

Order of importance; estimates are conservative directory totals, so actual selected copy should fit:

1. **Credentials/state bundle (under 40 GB):** Hermes home (27.93 GB), `.ssh`, `.codex` selected data (up to 5.08 GB), Devin config/session DB (about 2.96 GB), Hermes backups (1.34 GB). Keep encrypted and restrict access.
2. **Personal and work data (up to ~110 GB):** Documents (43.04 GB, excluding known ISO/duplicate/re-downloadable and verified Git trees), OneDrive (32.23 GB), indexroom-library (17.12 GB), non-Git veyra-workspace (allow up to 13.69 GB), leila backups/non-Git (allow up to 2.58 GB), Pictures and Videos (1.60 GB).
3. **Mail/browser (allow ~15 GB):** Outlook OST (4.69 GB; preferably PST export), Vivaldi profile (9.68 GB; include if local browser state matters).
4. **AVD user data only if wanted:** the full AndroidDesktop folder is 13.60 GB; omit SDK/system images and snapshots if reclaiming space.

**Expected set:** roughly **160–180 GB** if the stated data is distinct and browser/AVD selection is included; about **145–165 GB** if browser profile and AVD images are omitted and known generated/re-downloadable content is filtered. This leaves little slack at the high end. Do not include the 42 GB WSM disk or 37.8 GB WSL disk in this baseline—decide below. If copying whole listed folders rather than filtering, total could exceed 190 GB; measure destination selection before starting. OneDrive data may overlap Documents; avoid duplicate copies only after verifying identical/cloud-complete content.

## Re-downloadable / regenerate

| Path | Size | Source / disposition |
|---|---:|---|
| `C:\Users\sifat\AppData\Local\Programs\WSM\runtime\reims-ctl\installers\macOS-Tahoe-26.7.3-25G342-offline-installer.img` | 18.34 GB | macOS installer image; re-download from Apple/software source if still offered. Keep only if bandwidth/source availability makes it valuable. |
| `C:\3uTools9\Firmware\iPhone18,3_27.0.1_24A446_Restore.ipsw` | 11.88 GB; firmcache files include 8.38 GB + 2.19 GB | Apple firmware/3uTools cache; normally fetch again from Apple/3uTools. Firmware cache is not personal data. |
| `C:\Users\sifat\Documents\Fedora-Workstation-Live-45_Beta-1.3.x86_64.iso` and duplicate under `Documents\Codex\...\outputs\...\Download\` | 2.78 GB each | Fedora download; re-download from Fedora. Keep at most one if desired. |
| Android system images / SDK under `C:\Users\sifat\AndroidDesktop\sdk\` | included in 13.60 GB | Android SDK Manager / Google; re-download. `downloads\android17.zip` (2.17 GB) is likewise an installer/archive, unless it contains custom modifications. |
| `C:\Users\sifat\Documents\WSA_...\` | includes 0.95 GB `system.vhdx` | Android/WSA system image; downloadable, but user data/config inside WSA is not assumed disposable. |
| `C:\games\` | 46.19 GB | Game installations/archives; re-download via the legitimate store/source. Check saves/mods separately; preserve saves if not cloud-synced. |
| `C:\Users\sifat\AppData\Local\Stremio\stremio-cache\...` | 5.92 GB | Streaming cache; regenerate. |
| `C:\Users\sifat\AppData\Local\Programs\WSM\runtime\...` except selected VM disk and installer | not totaled | Runtime binaries/installers are reinstallable; keep custom VM data only. |
| Windows/app installers, SDKs, package archives, `node_modules`, Python venvs, Gradle/NuGet/npm caches | 51.34 GB node_modules; 46.89 GB app-cache; further build/venv caches in inventory | Recreate through package managers/installers. |

## Disposable / do not back up

| Path/category | Size | Reason |
|---|---:|---|
| `C:\pagefile.sys` | 32 GB | Windows paging file; regenerated. |
| `C:\Windows\MEMORY.DMP` | 30.86 GB | Crash dump; omit unless actively diagnosing a crash. |
| `C:\Windows\Panther\setupact.log` | 0.87 GB | Setup log; not user data. |
| Browser/app caches, shader/D3D cache, Google updater cache, Stremio cache | includes 5.92 GB Stremio and large cache buckets | Recreated automatically. |
| `node_modules`, Next build outputs, Python venv/site-packages, pycache and other build outputs | 51.34 GB node_modules; 10.86 GB Next builds; 12.58 GB Python env/site-packages | Reinstall dependencies/rebuild. Preserve source/outputs that are not generated artifacts. |
| `C:\Users\sifat\AppData\Local\Temp\`, `C:\tmp\` test runs and crash dumps | not fully itemized; inventory cache `crash-dumps` 0.27 GB | Temporary/test data. The supplied inventory found many reparse points in `C:\tmp`; avoid following junctions blindly. |
| Android AVD `snapshots\default_boot\ram.img` | 4.00 GB | Volatile boot snapshot; recreate. |
| `C:\Users\sifat\AppData\Local\D3DSCache\...` and app shader caches | largest listed 0.54 GB | Regenerated graphics cache. |

## Decide with user before wiping — opaque VM/container disks

| Path | Size | What cannot be inferred | Cheap check / exact question |
|---|---:|---|---|
| `C:\Users\sifat\AppData\Local\Packages\CanonicalGroupLimited.Ubuntu_79rhkp1fndgsc\LocalState\ext4.vhdx` | 36.93 GB | Linux home files, databases, keys and work may exist inside. **Do not delete based on size/name.** | Ask: **“Is there anything in your Ubuntu WSL environment you need after reinstall?”** Run `wsl --list --verbose`; if yes, export with `wsl --export <DistroName> <backup.tar>` (or inspect `/home` and important service data before deciding). |
| `C:\Users\sifat\AppData\Local\Programs\WSM\runtime\reims-ctl\vms\wsm-default\disk.qcow2` | 41.17 GB | Unknown WSM/macOS VM contents; may contain a configured OS, work or only disposable test state. | Ask: **“Does the WSM VM contain files/settings you need, or can it be rebuilt?”** Open WSM and inspect its VM list; boot it and list user folders, or mount the qcow2 read-only using the VM tooling. Keep disk if uncertain. |
| `C:\Users\sifat\AndroidDesktop\avd\AndroidDesktop17.avd\userdata-qemu.img.qcow2` | 2.97 GB | Emulator user-installed apps/files may matter. | Ask: **“Is there unique app/test data in this Android emulator?”** Start the AVD and inspect `/sdcard`/app data or export needed files. Copy userdata if yes; discard `ram.img` snapshot. |
| `C:\Users\sifat\AppData\Roaming\devin\cli\sessions.db` | 2.88 GB | Session history may be useful but may also be regenerable from service. | Ask whether Devin session history must be retained; preserve regardless in baseline. |

## Secrets and account recovery — paths only, never print values

Copy encrypted/offline; these can grant account or machine access. Re-authenticate services after reinstall if necessary. Targeted listings confirmed the paths below; other credentials may be embedded in application data. Inventory is not an exhaustive semantic secret scan.

- **Hermes:** `C:\Users\sifat\AppData\Local\hermes\.env` and all `.env.backup*`/`.env.bak-*`; `auth.json` and backup; `config.yaml` and backups; `credentials\`, `secrets\`, `vault\`, `mcp-tokens\`, `browser-profiles\`, `gateway\`, `state.db`, `shared-state.db`, `kanban.db`, and profile directories. Also `C:\Users\sifat\AppData\Local\hermes\.copilot_jwt.json`, `.room-link-grant-secret`.
- **Hermes roaming auth:** `C:\Users\sifat\AppData\Roaming\hermes\secure-token-storage.json`, `active-profile.json`, `windows-gpu-stack-cookie-fallback.json`.
- **SSH:** `C:\Users\sifat\.ssh\veyra_ed25519` (private key), `veyra_ed25519.pub`, `config`; `known_hosts` files are host metadata.
- **Codex:** `C:\Users\sifat\.codex\auth.json`, `secrets\`, `.sandbox-secrets\`, and local auth/state files.
- **Devin:** `C:\Users\sifat\AppData\Roaming\devin\credentials.toml`, `config.json`.
- **Browser:** `C:\Users\sifat\AppData\Local\Vivaldi\User Data\Local State`; `...\Default\Login Data*`, `Cookies*`, `Web Data`, `trusted_vault.pb`, and browser profile. DPAPI-protected values may not restore on a fresh Windows install; export credentials via browser/password manager and verify recovery methods.
- **Other likely credential/config stores to inspect before wipe:** `C:\Users\sifat\.config\`, `C:\Users\sifat\.claude\`, `C:\Users\sifat\.cursor\`, `C:\Users\sifat\.gemini\`, `C:\Users\sifat\AppData\Roaming\Code\User\`, and non-Git project `.env` files under Documents/OneDrive/workspaces. The targeted scan did not establish a complete list in these locations.
- **Repo overlap note:** `C:\Users\sifat\hermes-companion` is Git-backed, but do not assume secrets/state live in the repo. Runtime Hermes data is under `AppData\Local\hermes`; repo-only `.env` files should be retained only in the secure secret backup, not exposed in this report.

## Verification notes / unresolved scope

- Headline sizes come from the supplied disk-analysis JSON, not a fresh drive walk. The targeted folder listing confirmed directory names and secret/config filenames but the console rounds many file sizes under 10 MB to `0 GB`; treat the supplied aggregate measurements as the size evidence.
- Supplied inventory says `Documents` 43.04 GB, OneDrive 32.23 GB, indexroom-library 17.12 GB, veyra-workspace 13.69 GB, `leila` 2.58 GB, Pictures 0.33 GB, Videos 1.27 GB, AndroidDesktop 13.60 GB, and `.codex` 5.08 GB. Later targeted recursive measurements report Hermes home 27.93 GB, Devin roaming 2.96 GB, and Vivaldi `Default` 9.68 GB. Hermes differs from the inventory's 11.86 GB profile-area figure; use the larger targeted total for planning and investigate the scope discrepancy rather than assuming the smaller number is complete. Directory totals overlap (e.g. OneDrive may mirror Documents); do not add mechanically without checking.
- `C:\Users\sifat\Documents` contains obvious Fedora ISO plus Codex output/recovery images and many repo checkouts. The Git inventory identifies Git directories, not all untracked/non-Git files. For each Documents/OneDrive/workspace repo parent, copy sibling outputs, assets and backups separately.
- Before copying a live SQLite data directory, stop its application or use SQLite backup tooling. For OneDrive, verify every cloud-only file is hydrated/copied; a placeholder-only backup is not a backup.
- The other command that settles unclear non-Git contents is a **targeted** listing, not a whole-drive scan: `Get-ChildItem -LiteralPath '<folder>' -Force` (and `Get-ChildItem -LiteralPath '<folder>' -File -Recurse | Measure-Object Length -Sum` when a measured folder total is necessary).
