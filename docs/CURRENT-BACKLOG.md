# Interfrange working backlog, 2026-12-11

This is a reconciliation of the requested work, current trees, and the earlier handoff. The older ROADMAP and HANDOFF describe historical states and are not proof of the current live system.

## Reconcile the worktrees before integration

- The requested checkout `C:\Users\sifat\interfrange-ios-codex` is detached at `e9fc811` and has substantial uncommitted Windows, Apple, Android, bridge, and Expo edits. `C:\Users\sifat\hermes-companion` is on `master` at `6dd8fcf`, six commits ahead, including Android experimental shell, iOS navigation and shell fixes, connection editing, and model picker changes. Preserve both trees and reconcile differences before treating either as a release candidate. The Android APK installed during this review was built from the detached checkout, so it does not include every later master change.
- The local Hermes checkout in `AppData\Local\hermes\hermes-agent` is `frange-live` at `6edcc65454` with uncommitted provider, profile inheritance, account rotation, and rename work. `C:\Users\sifat\projects\hermes-agent` contains commit `f7a1ff1b52` for native ACP agents and terminal, plus untracked `scripts/frange-native-routes.wip.patch`. Its implementation is not present in the local gateway checkout. Reconcile, inspect and test it in isolation before deployment; do not revive the old bridge as a dependency.

## User-facing issues and delivery

- Custom provider setup: native route now derives names, keeps existing names during edits, validates HTTP(S) URLs, and discovers models. Disposable fake-provider API check passes. The running gateway has not been restarted and does not yet serve this change. Verify a real authorized endpoint and iOS save after an approved deployment, without exposing its key.
- Android: current debug APK installed and launched on S21; conversation list and rename menu were observed. Complete rename success/conflict against a disposable native gateway, and verify experimental shell, inline media, composer and network switching on device. Current installed APK is from the older detached checkout.
- Apple: build app and widget on a supported Apple host, then verify tabs, both back paths followed by opening a different thread, preview dismissal, model selection/send, native glass, minimal spacing, and real device rendering. Compile and inspect the experimental SVG motion and compact Island, including Reduce Motion, activity lifecycle and deep links. No physical-iPhone verification is established for these changes.
- iOS delivery: archive integrity, signing/installability, a fresh build and an on-device test are separate. The earlier corrupted IPA remains unresolved; no fresh signed or unsigned IPA was produced from this tree.
- Restart: Windows and legacy bridge code and fake checks exist, but the native Hermes route does not currently expose `/api/restart`. Integrate and verify with an isolated disposable gateway, preserve unknown-execution safeguards, and exercise actual Windows reopen flows. Do not restart the live gateway without approval.
- Rename: native and legacy routes and Windows, Apple, Android and Expo client changes exist. Fake endpoint checks passed; UI success/conflict/remote-update workflows remain unverified. Bot Chat, coding-agent sessions, local drafts and sessions with an unknown authoritative title are excluded.
- Codex account rotation: fake quota, alias, refresh and concurrency checks pass; no real OAuth grant or real inference was used. Verify deployed behavior with only explicitly authorized accounts and without replaying partial turns.
- Profile inheritance: focused fake tests pass for providers, tools, skills, and MCP opt-out. MCP inheritance may spawn a process per profile. Confirm the user's actual provider availability and bot capabilities after approved deployment without printing keys.
- Remote access: the prior iPhone report used a LAN endpoint and off-LAN `/health` failed for Tailscale addresses. Verify the saved endpoint, Tailscale reachability and DNS, auth, and reconnect on cellular. Do not expose ports or change routing as a shortcut.

## Broader roadmap requiring a fresh product decision

- Signed iOS and Android release paths, clean Windows installation, and automated release artifacts.
- Device coverage for pairing, streaming, approvals, generated cards, terminal, accessibility and long-session performance.
- Existing ROADMAP ideas, including durable cards, event replay, bot configuration, workflow editing, voice, and additional platforms, are proposals rather than verified current commitments.
