# Windows reinstall inventory

Captured 2026-12-13 on this Windows host. This is an inventory/runbook, not a complete disk image. Back up user data and application state before reinstalling. **Do not restore credential files blindly**: use provider sign-in / credential rotation as appropriate.

## Evidence and limits

- `winget export -o "$env:TEMP\winget-export.json" --include-versions` ran. Export is at `%TEMP%\winget-export.json`; it contains **80 package entries** (78 winget-source + 2 Store-source). It printed many “not available from any source” warnings, and CapCut/HDR Calibration require license agreement. Export can be restored with `winget import -i <file> --accept-source-agreements --accept-package-agreements`, but review it first; packages can be absent, version-pinned, licensed, or incompatible.
- `Get-AppxPackage | Select Name, Version` ran. The host has many Windows/framework packages; useful non-Microsoft/app-specific entries observed include Samsung Flow/Screen Recording, Intel Graphics Command Center, Thunderbolt Control Center, Killer Control Center, Waves MaxxAudio, Canon Print Assistant, Affinity, 1Password, OpenBubbles, Frange, Telegram, Netflix, Gamebar Browser, Typedown, Otty, Caption, PostFold, Namesake, Codex, and Unigram. Reinstall from Store/account or vendor as applicable; Appx names alone are not reliable install commands.
- `where.exe` and version commands were run for toolchains below. `sdkmanager` was not on PATH. `python3` resolved to a Windows Store execution alias and reported Python not found; use `py`/`python`.
- `wsl --list --verbose` reported Ubuntu, stopped, WSL 2. Its `ext4.vhdx` is `C:\Users\sifat\AppData\Local\Packages\CanonicalGroupLimited.Ubuntu_79rhkp1fndgsc\LocalState\ext4.vhdx`, **36.93 GiB** on disk. Back up/export the distro before formatting.
- Android SDK directory exists at `%LOCALAPPDATA%\Android\Sdk`, with `cmdline-tools`, `platform-tools`, `platforms`, `build-tools`, `ndk`, `licenses`; individual installed platform/build-tools/NDK versions were not determined. `adb` is additionally exposed from `C:\ProgramData\chocolatey\bin\adb.exe` (37.0.0-14910828).
- No matching non-Microsoft Windows services were returned by the project-related service query. This does not mean there are no relevant user-level processes.

## Installed software

Notable entries from the 80-entry winget export (exact complete evidence retained in `%TEMP%\winget-export.json`):

| Area | Exported packages / versions |
|---|---|
| Dev | Git 2.55.0.3; GitHub CLI 2.103.3; Node LTS 24.19.0 (note actual active node below is 22.23.2); Python 3.13.15; Rustup 1.29.1; .NET SDK 10.0.401; Microsoft OpenJDK 21.0.12.101 and 25.0.4.101; VS Build Tools 17.14.40 (NativeDesktop workload); VS Code 1.148.0; Windows SDK 10.0.26100.7705; WSL 2.7.13.0 |
| Everyday/dev tools | PowerToys 0.101.2362; 7-Zip 26.02; ripgrep 15.2; FFmpeg 9.0.1; Poppler 25.07; Google Cloud SDK; Docker not evidenced; Tailscale 1.104.5; ProtonVPN 5.1.9; 1Password 8.12.48.25; Chrome Dev, Edge, Min, Yandex, Comet |
| Media/productivity | Affinity 3.3.3.5004; DaVinci Resolve appears installed but not exported; LibreOffice 26.8.0.3; CapCut (license required); Zoom 7.2.5; Spotify; Google Drive |
| Games / utilities | Steam, Epic Games Launcher, Epic Online Services, WinRAR, WizTree, JDownloader, IDM, Glary Utilities, WebCopy, Smartmontools |

MSIX/Store observations above are a filtered selection of `Get-AppxPackage`; the full raw command output included hundreds of OS/framework entries. Store account/library may be needed for Frange/Interfrange and other private/unlisted packages.

**Not reliably winget-restorable / manual/vendor installers:** 3uTools, WSM (identity not established), AndroidDesktop, DaVinci Resolve and control panels, GPU/audio/chipset/Thunderbolt drivers, Samsung USB/mobile drivers and Mobile Upgrade S, UFS Explorer, RaiDrive, Paragon macOS File Systems, GlideX, Freebuff, and games/content. Several games (Fall Guys, Party Animals, Counter-Strike 2, GTA VI, etc.) were reported unavailable to winget export; reinstall through their launchers. Restore hardware drivers from the PC manufacturer/vendor, not by copying driver files.

## Toolchains, versions, locations

Evidence from `where.exe` (each line is a distinct resolution):

| Tool | Observed result |
|---|---|
| node | `C:\Users\sifat\AppData\Local\hermes\node\node.exe` — 22.23.2 |
| npm | `...\hermes\node\npm`, `...\hermes\node\npm.cmd` — 10.9.8 |
| pnpm | `...\hermes\node\pnpm`, `...\hermes\node\pnpm.CMD` — 12.23.0 |
| Python | `...\Programs\Python\Python313\python.exe`, then WindowsApps alias — 3.13.15 |
| py | `...\Programs\Python\Launcher\py.exe` — selects 3.13.15 |
| rustc/cargo | `C:\Users\sifat\.cargo\bin\{rustc,cargo}.exe` — rustc 1.98.1, cargo 1.98.1 |
| dotnet | `C:\Program Files\dotnet\dotnet.exe` — SDK 10.0.401 |
| Java/Javac | `C:\Program Files\Microsoft\jdk-25.0.4.101-hotspot\bin\...` then JDK 21 equivalents — Java/Javac 25 active |
| adb | `C:\ProgramData\chocolatey\bin\adb.exe` — 37.0.0-14910828 |
| sdkmanager | Not found by `where.exe` |
| git | `C:\Program Files\Git\cmd\git.exe` — 2.55.0.windows.3 |
| gh | `C:\Program Files\GitHub CLI\gh.exe` — 2.103.3 |
| wsl | `C:\Windows\System32\wsl.exe` and WindowsApps alias — WSL 2.7.13.0 |

`dotnet --list-sdks`: `10.0.401 [C:\Program Files\dotnet\sdk]`. Runtimes: .NET/ASP.NET Core 6.0.36 and 10.0.12; WindowsDesktop 6.0.36 and 10.0.12. Java PATH has both 25 and 21; machine `JAVA_HOME=C:\Program Files\Microsoft\jdk-25.0.4.101-hotspot\`. Android SDK is `%LOCALAPPDATA%\Android\Sdk`. SDK subfolder version inventory was not captured.

Current user PATH additions include InVideo, Codex CLI, Cargo, agy, Hermes node/bin, Python 3.13 + Scripts + Launcher, WindowsApps, VS Code, PowerToys DSC modules, winget ripgrep/FFmpeg/Poppler, Cua, portable Chocolatey, gogcli, Google Cloud SDK, `.local\bin`, Cursor agent, Devin CLI, dotnet tools, VS Code Copilot shim, Ollama, and Hex. Machine PATH includes JDK 25/21, Git, NVIDIA PhysX, Chocolatey/mpvio, dotnet, VS Code, GitHub CLI, Tailscale, and Otty. Preserve/recreate only intentional entries; installers add many automatically.

## Services / scheduled tasks

`Get-ScheduledTask -TaskName 'Hermes*'` and `Export-ScheduledTask` showed:

| Task | State | Action and trigger |
|---|---|---|
| HermesDevinBridge-Watchdog | Ready | `wscript.exe /B "%LOCALAPPDATA%\hermes\devin-bridge\watchdog-launcher.vbs"`; every 5 min from 2026-11-10 11:14 |
| HermesOpenCodeBridgeV2-Watchdog | Ready | `wscript.exe /B "%LOCALAPPDATA%\hermes\opencode-bridge\watchdog-launcher.vbs"`; every 5 min from 2026-11-10 11:14 |
| Hermes_Bot_Backend | Ready | `wscript.exe //B //Nologo "...\Documents\Codex\2026-11-03\close-all-browsers-immediallty\work\hermes-bot-autostart.vbs"`; logon + every 5 min |
| Hermes_Edge | Running | `wscript.exe //B //Nologo "%LOCALAPPDATA%\hermes\gateway-service\Hermes_Edge.vbs"`; user logon |
| Hermes_Gateway | Running | `wscript.exe //B //Nologo "%LOCALAPPDATA%\hermes\gateway-service\Hermes_Gateway.vbs"`; logon delayed 30 sec |
| Hermes_Gateway_Watch | Disabled | `wscript.exe //B //Nologo "...Documents\Codex\2026-11-03\...\hermes-gateway-watch-hidden.vbs"`; minute repetition, disabled |
| Hermes_Kilo_Free_Relay | Ready | Python 3.13 `pythonw.exe` runs `...\OpenAI.Codex...\LocalCache\Local\hermes\kilo-relay\kilo_free_relay.py`; logon + every minute |
| Hermes_Patch_Restoration_20261015 | Ready | PowerShell runs `Documents\Hermes-Recovery-20261015\install-test-runner.ps1`; no trigger. Likely temporary/recovery task; inspect before recreating. |
| Hermes_Path_Probe_Temporary | Ready | WScript runs `Documents\Codex\2026-11-04\ther\work\Hermes_Path_Probe_hidden.vbs`; no trigger; clearly temporary. |

Additional `Codex_Hermes_*` tasks were found (CLIRepair, LaunchDesktop, LauncherProbe, PostUpdate), but their full actions were not captured. `CleanupTemporaryState` also appeared in the broader task query. Export task definitions before reinstall if still needed. Project-related Windows service query returned no services.

## Environment and agent/editor state

Relevant non-secret variables observed:

- User: `HERMES_HOME=C:\Users\sifat\AppData\Local\hermes`; `HERMES_GIT_BASH_PATH=C:\Program Files\Git\bin\bash.exe`.
- Machine: `JAVA_HOME=C:\Program Files\Microsoft\jdk-25.0.4.101-hotspot\`.
- No `FRANGE_*` or `ANDROID_*` environment variables were present in the displayed user/machine/environment queries. SDK is conventionally located under `%LOCALAPPDATA%\Android\Sdk`.
- PATH additions are listed in the toolchain section.
- Secret-looking variables/values are intentionally withheld. Do not copy auth/credential stores into a public backup.

Observed config/data roots:

- `%USERPROFILE%\.codex`: `config.toml`, `AGENTS.md`, `rules`, `skills`, `plugins`, `packages`, `memories`, `sessions`, `thread_history` and other state. Large SQLite/session history exists. Back up selectively; exclude auth/secret material from ordinary archives and use secure storage for anything retained.
- `%USERPROFILE%\.claude`: `settings.json`, `.claude.json`, `skills`, `plugins`, projects/sessions/history. Credentials file exists—do not expose or casually restore it.
- `%USERPROFILE%\.cursor`: `cli-config.json`, `mcp.json`, ACP config, `plugins`, `skills-cursor`, projects/chats/sessions. Review MCP config for secrets before backup.
- `.openclaw` was not found in the checked home location.
- OpenCode config under standard `%APPDATA%\opencode` / `%LOCALAPPDATA%\opencode` was not confirmed. OpenCode runtime/config state is present at `%LOCALAPPDATA%\hermes\opencode-bridge`; the repo and installed app may hold further settings.
- `%LOCALAPPDATA%\hermes` contains gateway/bridge and agent support data; preserve required app data, scripts, config and skills. Exact contents are not reproduced to avoid disclosing secrets.
- OpenAI/Codex and Claude sessions, plugin marketplaces, skills, local MCP configuration, and project histories are the painful-to-rebuild portion. Back up those roots securely after reviewing for tokens, credentials, and private conversations.

## Restore checklist (dependency order)

1. **Windows + hardware:** install Windows updates, then OEM BIOS/chipset/network/GPU/audio/Thunderbolt drivers. Verify Device Manager and connectivity.
2. **Package manager and core apps:** install/enable App Installer, then review and import the captured export:
   ```powershell
   winget import -i .\winget-export.json --accept-source-agreements --accept-package-agreements
   ```
   First install Git, VS Code, GitHub CLI, Node, Python, Rustup, .NET, JDKs, VS Build Tools (NativeDesktop), WSL, and PowerToys. Verify with `where.exe git node python rustc dotnet java` and each `--version`.
3. **Hermes Node runtime / JS package manager:** current active runtime is the Hermes-managed Node 22.23.2, not exported Node LTS 24.19.0. Restore/install the Hermes distribution under `%LOCALAPPDATA%\hermes\node` and ensure it precedes other Node paths; run `node --version; npm --version; pnpm --version`. Install project dependencies from the repository with `pnpm install` only where that project uses pnpm (mobile legacy app uses npm per repo instructions).
4. **Android:** install Android command-line tools/SDK, then platform-tools, required platforms/build-tools/NDK and accept licenses. Restore SDK packages from the backed-up SDK or Android Studio. Verify `adb version`, `adb devices`, and `sdkmanager --list`.
5. **WSL:** enable WSL/virtual machine platform, install WSL, import the saved Ubuntu distro (prefer `wsl --import` from a backup rather than relying on old package data). Verify `wsl --list --verbose`, then inside Ubuntu verify user, packages, SSH/Git settings and project data.
6. **Project and agent state:** restore repositories and data, then securely restore reviewed `.codex`, `.claude`, `.cursor`, Hermes, and OpenCode config/skills/plugins as needed. Reauthenticate rather than copying tokens. Verify agent CLIs, MCP integrations, skill discovery, and the project tests.
7. **Manual apps / scheduled automation:** reinstall vendor apps (3uTools, WSM, AndroidDesktop, DaVinci Resolve, drivers, etc.) and Store apps by account. Recreate only needed scheduled tasks from exported XML after validating script paths and credentials. Verify Hermes backend health and task actions before enabling automation.

Exact install command alternatives for core packages if import is too broad:
```powershell
winget install --id Git.Git -e
winget install --id GitHub.cli -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Python.Python.3.13 -e
winget install --id Rustlang.Rustup -e
winget install --id Microsoft.DotNet.SDK.10 -e
winget install --id Microsoft.OpenJDK.21 -e
winget install --id Microsoft.OpenJDK.25 -e
winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--wait --passive --add Microsoft.VisualStudio.Workload.NativeDesktop --includeRecommended --norestart"
winget install --id Microsoft.WSL -e
```
After Rustup restore, `rustup show` and `rustup toolchain list`; use Android Studio/SDK Manager for Android packages. Pin versions only if the corresponding installer still offers them.

## Pain points / unknowns

The 36.93-GiB WSL virtual disk and large Codex conversation/session database are the largest stateful items and need a real backup. Several running services are user-task-driven scripts in Hermes directories, not Windows services. Task paths include old Codex worktrees and may be stale. Winget export is not an authoritative installer list; Store licensing, hardware drivers, games, manual utilities and the exact Android SDK package versions remain unverified. The filesystem may contain additional configs outside the locations checked.
