# Rewriting Hermes slowly: language decision and strangler plan

Status: **PARKED (user decision 2026-12-13): too soon for a rewrite — focus is stabilizing the
current apps.** Phase 0 pilot in `tools/rune-pilot` stays as proven groundwork (sandboxed Rune
embedding, tested locally); nothing here touches the live gateway, and no phase is scheduled.
Every phase below remains contract-gated and reversible if this is ever revived.

## The language question

Hermes today: Python gateway (`hermes-agent`, authority for sessions/runs/tools/MCP/rooms/cron)
+ Rust edge (`hermes-edge`, cache/media/proxy). Candidates for a gradual rewrite:

| Option | Verdict | Why |
|---|---|---|
| **Rust (native core)** | **Pick for core** | Already in the repo (edge), cargo toolchain proven, memory safety + no GIL for the hot paths (stream fanout, transcript stitching, media). Strangler boundaries already exist: RPC/SSE contracts + `verify-contract.ps1` + shared fixtures. |
| **Rune (embedded in Rust)** | **Pick for scripting only** | Sandboxed, hot-reloadable, async-capable user scripts: cron hooks, approval policies, bot workflows, card post-processing. Pre-1.0, single maintainer — never let it own session fencing, DB writes or HITL blocking. |
| Rhai | Fallback scripting | More mature than Rune but no native async/select; choose only if Rune's pre-1.0 risk bites. |
| Go | Reject for core | Fine language, but adds a third ecosystem and GC pauses on the streaming path; no advantage over the Rust momentum we already have. |
| TypeScript/Deno | Reject for core | Same dynamic-language class as Python; rewrite would buy ecosystem, not safety/perf. |
| Python + PyO3 modules | **Valid alternate route** | Rewrite hot Python modules as in-process Rust extensions (maturin): zero wire changes, GIL released per module. Use for GIL-bound leaves; use edge strangler for whole subsystems. |

Decision: **Rust core via two strangler routes (edge subsystems + PyO3 leaves), Rune for the
user-script layer only.** Python remains the tool/MCP/provider authority until parity is proven.

## Phases (each gated, each reversible)

- **Phase 0 — pilot (done).** `tools/rune-pilot`: compile+call, sandbox (no fs/net/process),
  wall-clock guard, hot reload, diagnostics. Tests green locally.
- **Phase 1 — Rune hooks in edge, flag-gated.** `HERMES_EDGE_RUNE=1` (default off): user cron
  hooks / approval policies run in the sandbox with instruction+time budgets; never on the
  run-ownership path. Gate: pilot tests + edge contract tests + shadow-run comparison.
- **Phase 2 — single-source pure leaves in Rust.** Media policy, transcript projection, cron
  allowlists move to one Rust implementation served to both bridge and Python (today they are
  duplicated tables pinned by `edge-contract.test.ts`). Gate: drift test goes to exact equality.
- **Phase 3 — PyO3 leaves in Python.** GIL-bound hot modules (transcript merge, markdown/media
  prep) become native extensions with identical signatures; Python keeps orchestration.
  Gate: existing Python tests + shared fixtures, module-by-module.
- **Phase 4 — run ownership in Rust.** Session fencing/admission/execution-generation move to
  the Rust host; Python becomes a tool provider behind RPC. Gate: `verify-contract.ps1` +
  reconnect/HITL scenario fixtures + live shadow compare before cutover.
- **Phase 5 — agent loop.** Last, only after 0–4 are exercised on devices; Rune scripts define
  tools/workflows, native Rust owns the loop. Python retired module-by-module, never big-bang.

## Rules

- Python stays authoritative until a phase's parity gate passes on live traffic (read-only shadow first).
- No live gateway restart without explicit approval; every phase ships behind a flag.
- Rune never owns: session fences, state.db writes, approval/clarify blocking, reconnect reattach.
- Pre-1.0 dependency risk: pin Rune version, keep the Rhai escape hatch, budget every VM call.

## Watchlist: Blood (anomalyco/blood)

Evaluated 2026-12-13 as a candidate rewrite language. As of that date the repo is one commit,
README only — the compiler and stdlib are unreleased ("drops next week"); only 5 prebuilt CLI
tools with vendor benchmarks are installable. There is no public toolchain to write Hermes in
today, so it cannot be a foundation. The design idea worth tracking: typed effects/capabilities
(`needs Fs/Net/Tasks`) would enforce at compile time the sandbox rules we currently enforce at
runtime for scripts. Revisit when a compiler ships; until then, Rust core + Rune scripting stands.
