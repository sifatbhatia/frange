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
- [ ] T7 Follow-up (next pass): shared contract fixtures (I1), bridge↔edge table contract test (I2),
      fast-reply evaluation (I3), single sync-owner refactor (I4), Apple CI compile of T2.
