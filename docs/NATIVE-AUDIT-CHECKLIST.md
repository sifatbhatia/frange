# Native app audit and repair checklist

Scope: Windows (reference), Android native Compose, and Apple native SwiftUI. Expo/web is legacy and is not a product verification target. Bridge tests are allowed only when they verify a contract used by the native apps.

## Audit

- [x] Windows native code: run isolation, restart handoff, automation contracts, binding lifetime, async/error handling, uploads, room reuse.
- [x] Android native code: experimental shell, embedded workspace, insets, chat empty state, bot presence, automation contracts and mutation guards.
- [x] Apple native code: automation contracts, Live Activity routing/lifecycle, stale session state, empty/error states, Reduce Motion.
- [x] Read-only Seaglass audits completed for all three native platforms.

## Windows-first repairs

- [x] Scope streaming events and finalization to the originating conversation/run; reject stale events after switching conversations.
- [x] Clear stale session/bot/steer/metrics state on reset and publish a newly learned session id.
- [x] Prevent conversation switching while a local run/open is active; dispose stale monitors/timers/push loops on bridge replacement.
- [x] Clear restart/toast/bot handoffs on disconnect, unauthorized, and bridge replacement.
- [x] Make bot config saves fail closed after a failed read; preserve unedited multi-provider fallback chains.
- [x] Upload all attachments before committing the optimistic message; restore draft/attachments on upload failure.
- [x] Fix Enter-after-steer redirect routing and do not send a replacement turn when interrupt fails.
- [x] Centralize cron create/pause/resume/remove payloads; use canonical `job_id` and preserve profile scope.
- [x] Surface in-band cron failures instead of treating them as empty/successful results.
- [x] Guard automation mutations and version list/detail requests so stale responses cannot overwrite newer state.
- [x] Replace stale room rows when rendered source changes, including speaker and approval payload changes.
- [x] Correct dynamic chat/room bindings and convert pasted clipboard bitmaps to real PNG bytes.
- [x] Guard high-risk async event boundaries and fallback-provider selection indexing.

## Native ports

- [x] Android: canonical cron payloads, native row-id aliases, in-band cron failure reporting, null-safe job fields.
- [x] Android: fail-closed bot config saves and fallback-chain preservation.
- [x] Android: classic/explicit safe-area and keyboard insets; drawer sheet; embedded bot/room chrome; ellipsis; centered empty chat.
- [x] Android: meaningful bot presence only; forced presence refresh on push; automation mutation guards.
- [x] Apple: canonical cron payloads, native row-id aliases, in-band cron failure reporting.
- [x] Apple: fail-closed bot config saves and fallback-chain preservation.
- [x] Apple: Live Activity links work in classic and experimental shells and resolve thread handles safely.
- [x] Apple: opening an already-running conversation starts a Live Activity when none exists.
- [x] Apple: clear stale session/metrics state; add empty transcript, tool-output retry, automation load/detail failure states, and Reduce Motion for work status.

## Cheap verification

- [x] Windows native project build: 0 errors.
- [x] Windows native unit tests: 150 passed.
- [x] Android native unit tests and debug APK build: passed.
- [x] Bridge automation contract tests: 6 passed.
- [x] Python syntax check for the native automation route compatibility change.
- [x] `git diff --check`.

## Remaining follow-up (not claimed verified)

- [ ] Apple CI/build and physical-device validation on an Apple host/device.
- [ ] Android physical-device validation of insets, keyboard, drawer, media, composer, and network switching.
- [ ] Deeper Windows media-service failure contracts and shared attachment-ingestion refactor.
- [ ] Explicit server-side cancellation policy for every conversation-switch path (current pass prevents overlapping local switches and isolates stale events).
- [ ] Malformed approval/clarify payload visibility and protocol-level refusal handling.
- [ ] Apple settings address/token editor exposure and broader media open/save/share error reporting.
- [ ] No live gateway restart, real account rotation, real inference, or repeated device/model-heavy testing in this pass.
