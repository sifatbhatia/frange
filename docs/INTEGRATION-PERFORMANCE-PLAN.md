# Integration & performance plan — audit results (2026-12-12)

Scope: native clients (Windows WinUI, Android Compose, Apple SwiftUI) + bridge/edge.
Method: full-code read audit (platform subagents unavailable: free-tier limit; completed directly).
No live gateway, device, or model-heavy testing. Implement in small test-backed slices, Windows first.

## Performance findings (confirmed in code)

### P1 — Windows transcript is not virtualized (HIGH)
`apps/windows/Views/ChatPage.xaml` ~580–637: `ScrollViewer > Grid > StackPanel > ItemsControl`
with a `StackPanel` ItemsPanel. Every history row (each owning a `MarkdownView`, media views,
work folds) is realized at once; a 200-row chat builds 200 markdown trees on open and keeps
them alive. Fix: windowed rendering (render tail N + "load earlier" button, already capped at
`MaxHistoryItems=200`) or a virtualizing `ItemsRepeater`/`ListView` with the template selector;
keep bottom-pinning logic in `ChatPage.xaml.cs`.

### P2 — Apple transcript builds all rows eagerly (HIGH)
`apps/apple/Frange/Views/ChatView.swift` ~114–146: `ScrollView { VStack { ForEach(suffix(200)) } }`.
All 200 rows (markdown + media) construct on open and on every state change that re-runs body.
Fix: `LazyVStack` with stable ids inside the existing `ScrollViewReader`; keep `.defaultScrollAnchor(.bottom)`
and the pin-on-running behaviour.

### P3 — Apple markdown re-parses in `body` with no memoization (HIGH)
`apps/apple/Frange/Views/MarkdownView.swift:27` calls `Markdown.parse(text)` inside `body`, and
`inline()` builds a fresh `AttributedString(markdown:)` per paragraph per evaluation. During
streaming this is a full reparse per delta, plus reparses whenever any observed state changes.
Fix: compute blocks once per text value (init-time `let blocks` or `@State` + `.task(id: text)`),
and throttle streaming reparses (~10 Hz) like Windows' coalescing.

### P4 — Streaming reparse cost on Android/Windows (MEDIUM)
Android `ui/MarkdownView.kt:53` `remember(text) { Markdown.parse(text) }` reparses the whole row
per delta (only visible rows thanks to LazyColumn — good). Windows `MarkdownView.cs` coalesces
via low-priority dispatcher and diffs blocks (good) but still Markdig-parses the full text per
update. Fix: throttle parse during `streaming` (coalesce deltas to ~10 Hz); keep final parse exact.

### P5 — Four concurrent sync loops per platform (MEDIUM)
Each client runs: push SSE (`/api/frange/events`) + 60 s backstop + 3 s remote-run watch +
10 s `/health` monitor (Android also sidebar presence probes). Windows `ChatPage.xaml.cs`
(`_refreshTimer`, `RunPushSyncAsync`), `ConnectionMonitor`; Apple `WorkspaceView.swift` push+backstop,
`ChatModel.watchRemote`, `setForeground` health; Android `ExpChatsTab`/`WorkspaceView` loops,
`ChatModel` watch, `ConnectionMonitor`. Fix: one scheduler per connection: SSE primary; backstop
timer armed only while SSE is down; remote watch only while a run is active; health only foreground.
Also removes the duplicate loop now living in both `ExpChatsTab` and `WorkspaceView.SidebarContent`.

### P6 — Bridge SWR cache covers only sessions/bots (MEDIUM)
`apps/bridge/src/server.ts:394,492` cache `/api/sessions` and `/api/bots`; `/api/agents`,
`/api/automation`, `/api/rooms` reads are uncached despite being poll-heavy. Cron mutations do not
invalidate any cache key. Fix: add short-fresh SWR entries for agents/automation/rooms with
invalidation on their mutations and on push events; keep `threads/open` uncached by design.

### P7 — Media pipelines are mostly healthy (LOW / verify)
Android `MediaFetcher` uses `Dispatchers.IO`; Windows decodes via platform `BitmapImage`; Apple
awaits `MediaStore` off the main actor. Verify Apple `MediaBlockView` image construction and
`ImagePrep` downsampling stay off-main; add explicit decode-size caps for very large images.

## Integration findings (deeper app↔codebase integration)

### I1 — Single-source the duplicated pure contracts (HIGH)
Four parallel implementations with parallel tests exist for: reconnect ladder
(`kit/Reconnect.kt`, `FrangeKit/Reconnect.swift`, `Services/StreamRecovery.cs`), cron payloads
(`Services/CronContract.cs` vs inline Android/Apple maps), rename eligibility (4 clients),
media ref parse + `frange-media:` URL contract (4×), room merge/cadence (3×), mention parsing (3×).
The repo already has the right pattern: `tests-shared/transcript` fixtures consumed by all four
platform harnesses. Extend it with contract case files (input → expected output) for cron, rename,
media refs, reconnect, room merge; optionally generate shared constants (backoff, MIME/denylist
tables) from one JSON at build time. Native implementations stay; drift becomes test-fatal.

### I2 — Bridge↔edge table drift (MEDIUM)
Media validation/denylist and cron allowlists exist in both `apps/bridge/src/{media,automation}.ts`
and `apps/edge`. Add a cross-implementation contract test (same case vector against both) or
generate the tables from one source so the Rust and Node paths cannot diverge.

### I3 — Unused backend capability: edge fast-reply (EVALUATE)
`apps/edge/src/lib.rs:95` exposes `/api/edge/fast-reply`; no client calls it. Evaluate semantics
and adopt for first-token latency if it preserves run/HITL invariants; otherwise document why not.
Also surface `/api/edge/stats` in a debug surface instead of leaving it invisible.

### I4 — One sync owner per app (MEDIUM, ties to P5) — ADDRESSED (T7d, 2026-12-13)
Android now has sync loops in `ExpChatsTab`, `WorkspaceView.SidebarContent`, and
`SidebarModel.initialLoad`; Windows/Apple similar spread. Move scheduling into the workspace/model
layer so shells only render; this is the structural fix that makes P5 stick.
Done: Windows `SidebarViewModel.StartSync/StopSync/RefreshAfterRun`, Android
`WorkspaceViewModel.setForeground/startSync` (one loop pair for both shells), Apple
`SidebarModel.runSync(chat:)`. Also fixed en route: Android experimental backstop skipping
catalogue, `ConnectionMonitor` disposal, room-model `close()` restart on Android/Apple,
Apple catalogue in-flight dedupe and presence-force parity. Remaining (deliberate, separate
slices): rooms-catalogue 15s view polls on Android/Apple, room-detail poll cadence.

## Recommended implementation order

1. P2 + P3 (Apple lazy transcript + memoized markdown) — biggest felt win, low risk, CI-verifiable.
2. P1 (Windows windowed/virtualized transcript) — biggest desktop win; needs scroll-pinning care.
3. P5 + I4 (single sync scheduler per platform) — removes redundant network/CPU work.
4. I1 (shared contract fixtures) — prevents the class of bugs this whole session fixed.
5. P6 + I2 (cache coverage + bridge/edge contract test).
6. P4, P7, I3 — follow-ups.

Verification per slice: platform unit/build + shared fixtures + bridge contract tests only.
Device/live checks deferred until the user is home.
