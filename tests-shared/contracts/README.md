# Shared pure-client contract fixtures

One canonical set of pure client-contract test data for every platform (Windows
`apps/windows.tests`, Android `app/src/test`, Apple `FrangeKitTests`, bridge
`apps/bridge/scripts/shared-fixtures.test.ts`), in the same pattern as
`tests-shared/transcript`. When a feature touches a pure payload/parsing
contract that every client implements, add a case here once instead of writing
parallel inline fixtures per platform.

## Layout

- `cron.json` — `/api/automation/cron` payload construction (create / pause /
  resume / remove), evaluated against each platform's pure `CronContract`
  builder (Windows `Services/CronContract.cs`, Android `kit/CronContract.kt`,
  Apple `FrangeKit/CronContract.swift`).
- `media.json` — `frange-media:` URL parsing, evaluated against each platform's
  existing `MediaRef.parse`.
- `reconnect.json` — the stream-recovery backoff ladder, evaluated against
  `StreamRecovery.BackoffMs` (Windows), `Reconnect.backoffMs` (Android) and
  `Reconnect.backoff` (Apple).

## `cron.json` shape

```json
{
  "name": "cron",
  "description": "…",
  "cases": [
    { "name": "…", "op": "create",  "input": {…}, "expect": {…payload…} },
    { "name": "…", "op": "create",  "input": {…}, "expectError": "…" },
    { "name": "…", "op": "pause" | "resume" | "remove" | "toggle" | "mutation",
      "input": {…}, "expect"|"expectError": … }
  ]
}
```

- `op` is the operation under test. `pause`/`resume`/`remove` call the
  mutation builder with that action; `toggle` derives the action from
  `input.enabled` (`true` → `pause`, `false` → `resume`) exactly as each app's
  toggle call site does; `mutation` takes `input.action` verbatim (for
  unsupported-action cases).
- `input` for `create`: `name`, `schedule`, `prompt`, `deliver` — all optional
  in the fixture except as the builder requires; a missing key means
  null/absent. Builders trim every value, reject a blank schedule or prompt,
  and omit blank/missing `name`/`deliver`.
- `input` for mutations: `jobId`, `profile`, `enabled`, and optional `kind`
  (default `"cron"`). The payload uses the canonical `job_id` key (trimmed,
  never the display name) plus `profile` only when non-blank after trimming.
  `enabled` is context for `toggle` and is otherwise ignored by the builder.
- `expect` is the exact payload map (string → string): same keys, same
  values, nothing extra. Create payloads carry `action: "add"`.
- `expectError` is the canonical rejection message (the .NET/JVM builders
  throw it; Swift throws the matching `CronContractError` case). A case has
  exactly one of `expect` / `expectError`.

Direct `cron.manage` RPC callers (Settings, Bot detail) are **not** covered
here: by contract they pass `name = job.id`, which is a different shape from
the `/api/automation/cron` payloads above.

## `media.json` shape

```json
{
  "name": "media",
  "description": "…",
  "cases": [
    { "name": "…", "url": "frange-media:…", "expect": {…}, "roundTrip": true },
    { "name": "…", "url": "https://…",      "expect": null }
  ]
}
```

- `url` is the exact string handed to `MediaRef.parse`.
- `expect` is `null` (parse must reject: foreign/uppercase scheme, empty id,
  empty string) or the parsed ref: `id`, `name`, `mime`, `size` (bytes, `-1`
  when `s=` is absent), `isImage`, `isAudio`. Only the fields present are
  asserted, but fixtures assert all of them.
- Missing `t=` (or an octet-stream `t=`) falls back to inference from the file
  extension; an explicit non-octet `t=` always wins. Cases only use inference
  extensions every platform's table agrees on.
- `roundTrip: true` means the harness rebuilds
  `frange-media:<id>?n=<enc name>&t=<enc mime>` (plus `&s=<size>` when
  `size >= 0`) from the parsed ref and asserts it re-parses to the same ref.
  Encoding may differ per platform (`%20` vs `+`); equality is on the ref.

Cases cover `parse` only. Whole-line markdown tag handling (`MediaRef.tagLine`
/ `tag`) intentionally differs — the label fallback for bare historical refs
exists on Windows/Android but not Apple — so it stays in the per-platform
suites.

## `reconnect.json` shape

```json
{ "name": "reconnect", "description": "…", "backoffSeconds": [1, 2, 4, 8, 8, 8] }
```

`backoffSeconds` is the ladder in seconds. Each harness converts its platform
constant (Windows/Android milliseconds, Apple `Duration`s) and compares
exactly.

## Adding a case

1. Add the case to the JSON file here — inputs in wire shape, expectations
   platform-neutral.
2. Every platform's `ContractFixtureTests` picks it up automatically (they
   read the three files above); the bridge's `shared-fixtures.test.ts`
   validates the shapes.
3. Run what you can: `dotnet test` (apps/windows.tests),
   `gradlew.bat :app:testDebugUnitTest` (apps/android),
   `npx tsx scripts/shared-fixtures.test.ts` (apps/bridge). Apple compiles in CI.
