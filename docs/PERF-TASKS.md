# Performance & integration task list (executed 2026-12-12)

Plan: docs/INTEGRATION-PERFORMANCE-PLAN.md. Windows first, then ports. Cheap checks only.

- [x] T1 Windows: windowed transcript rendering (P1) — tail window (60) + "Load earlier", scroll pinning unchanged.
- [x] T2 Apple: LazyVStack transcript (P2) + memoized/throttled markdown parse (P3, ~16 Hz while live).
      Implemented; compile verification deferred to Apple CI (T7) — no Apple toolchain on this host.
- [x] T3 Android: throttled markdown parse while streaming (P4, ~16 Hz coalescing).
- [x] T4 All: backstop poll only while SSE is down (P5) — Windows timer, Apple backstop, Android both loops.
- [x] T5 Bridge: SWR cache for /api/automation (5 s fresh / 30 s stale) + invalidation on cron mutations (P6).
      /api/agents left uncached: local synchronous read, no RPC to amortize.
- [x] T6 Verify: Windows build 0 errors + 150 tests; Android unit tests + APK; bridge automation tests + typecheck.
- [x] T7a Shared contract fixtures (I1): tests-shared/contracts/{cron,media,reconnect}.json +
      pure CronContract builders on Android/Apple + harnesses on all four platforms.
      153 Windows tests, Android green, 78 bridge fixture checks. Apple compile pending CI.
- [x] T7b Bridge↔edge drift guard (I2): scripts/edge-contract.test.ts (20 checks). It found real
      security drift; edge media.rs aligned to the stricter bridge rules (.envrc, .config,
      Library/Keychains, whatsapp/session, matrix/store, home deny, HERMES_HOME root,
      any-depth profile credential checks). cargo check clean.
- [x] T7c Fast-reply evaluation (I3): docs/FAST-REPLY-DECISION.md — DEFER (stateless proxy bypasses
      run ownership/HITL/transcript/reconnect invariants; zero callers, unmeasured benefit).
- [x] T7d Single sync-owner refactor (I4): push SSE + 60s backstop scheduling moved out of the
      shells into the model layer on all three platforms. Windows: SidebarViewModel.StartSync/
      StopSync/RefreshAfterRun (ChatPage only renders + signals pane visibility; post-run cascade
      now cancellable and UI-thread marshalled). Android: WorkspaceViewModel owns one loop pair
      for both shells (fixes the experimental backstop skipping catalogue), ConnectionMonitor
      gained dispose() wired into ChatModel.dispose, RoomScreenModel.close resets started.
      Apple: SidebarModel.runSync(chat:) with the view's .task(id: scenePhase) owning cancellation,
      refreshCatalogue in-flight guard (dedupes double initial fetch), presence push now forces
      the probe (Android parity), RoomScreenModel.close resets started.
      Verified: Windows 0 errors + 153 tests; Android unit tests + APK; Apple CI green
      (FrangeKit tests + iPhone + macOS builds, run 49094601462).
      Apple CI compile of T2/T7a was already CONFIRMED green by release run v1.1.25.
- [x] T8 Track 3: tag-driven release workflow (.github/workflows/release.yml) building
      Android APK + unsigned Windows MSIX + Mac app + unsigned IPA on v* tags, tests gated,
      prerelease until 1.0 verification; docs/RELEASE-CI.md. First run (v1.1.24) failed 4/5 jobs:
      upload-artifact rejects '..' paths (android staging fixed), missing 'item:' labels at 5
      CronContract.mutation call sites, and Swift 6 nonisolated async-let closures reading
      MainActor state in WorkspaceView (loops moved to @MainActor methods). Fixed in v1.1.25;
      see docs/RELEASE-CI.md "First-run lessons". v1.1.25 run fully green: all four assets
      attached to the prerelease (APK 74 MB, unsigned IPA 3.8 MB, Mac zip 8.3 MB, MSIX 41 MB).
- [ ] T9 Track 3 remainder: signing/notarization + store distribution, embedded version sync to tag,
      coding-agent features (file/image sends, approval modes, project picker, session import, diff view),
      HTTPS pairing guides, Windows self-update.
