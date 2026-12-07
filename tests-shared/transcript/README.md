# Shared transcript fixtures

One canonical set of transcript/history test data for every platform (Windows `apps/windows.tests`,
Android `app/src/test`, Apple `FrangeKitTests`, bridge `apps/bridge/scripts/shared-fixtures.test.ts`).
When a feature touches how transcripts or history render, add a case here once instead of writing
parallel inline fixtures per platform.

## Layout

- `history/*.json` — a stored thread as the bridge serves it from `POST /api/threads/open`
  (the `messages` array), plus the rendering every platform must produce from it.
- `scenarios/*.json` — a live event sequence applied on top of an optional seed, plus the
  transcript state every platform must end in. This is where `hermes.reaction` row-targeting
  and streaming-in-progress cases live.
- `generate.mjs` — regenerates `history/long-thread.json` (`node generate.mjs`); edit the script,
  not the generated file.

## The canonical message shape

`messages` is the bridge's `AguiHistoryMessage[]` (`apps/bridge/src/threads.ts`):

```
id        string   — "h-<rowId>", pieces add "-r" (reasoning), "-p<n>" (text after a card),
                     "-ui<n>" (a card), "-res" (tool result). Row ids need not be contiguous.
role      "user" | "assistant" | "reasoning" | "tool" | "activity" | "system"
content   string   — the text; absent on pure tool-call assistant rows
ts        number   — seconds; durations render from differences, so fixtures use exact integers
toolCalls [{id, type:"function", function:{name, arguments}}] — on assistant rows
toolCallId string  — on tool rows, references an earlier toolCalls id
activityType/activityContent — role "activity": the open-generative-ui card spec
contentPending bool — tool output held back by lazyTools; fetched when the fold opens
reactions [{emoji, author}] — stored reactions riding on their message
tone      "machinery" — on role "system" rows: a gateway-injected notice (process completion,
            delegation completion, cron wake…), never something the user typed
summary   string   — system rows: the single dim line that renders collapsed
detail    string   — system rows: the full raw payload, shown only when the row is expanded
```

## `history/*.json` expectations

`expect` holds either `items` (the full rendered outline, exact and in order) or
`itemCount` + `head` + `tail` (for bulk fixtures). Outline entries:

```
{"kind":"user",      "id","text","files":[chips],"reactions":[emoji]}
{"kind":"assistant", "id","text","reactions" optional — only assertable where the model can hold them}
{"kind":"work",      "label","live", "entries":[{"kind":"reasoning","text"} |
                     {"kind":"tool","name" (hermes_ prefix stripped),"text" (the arguments),
                      "result" (null = assert no result),"done","pending"}]}
{"kind":"activity",  "id","status","html","initialHeight"}
{"kind":"system",    "id","summary","detail"}
```

Only the fields present are asserted, except `"result": null` which asserts the output is empty.

## `scenarios/*.json` expectations

```
seed.history   messages array, rendered through the platform's HistoryBuilder first
seed.liveUser  strings appended live (appendUser); referenced in expectations as "live:0", "live:1"…
events         AG-UI events exactly as they arrive off the wire, applied in order
expect.reactions   {"h-<row>" or "live:N": [emoji in order]} — checked on the platform's
                   reaction-carrying items (user messages on Android/Windows, any item on Apple)
expect.assistant   {"<messageId>": {"text","streaming"}}
expect.system      [{"summary","detail","beforeAssistant"}] — system items in transcript order;
                   beforeAssistant asserts the notice paints ahead of that reply (live machinery)
expect.itemCount   total rendered items after the events
expect.platforms   {"apple"|"android"|"windows": {...}} — per-key replacement of the expectations
                   above, for the rare case platforms diverge by design; the divergence must be
                   documented in the fixture's description
```

Windows note: the live transcript is bound to WinUI and not unit-testable, so the Windows harness
fully drives scenarios whose events are all `hermes.reaction` customs (through the pure
`HistoryBuilder.ReactionTarget` the app itself uses) and validates the rest as data only.

## Adding a case

1. Add one JSON file here — inputs in the exact shape the bridge produces, expectations platform-neutral.
2. Every platform's `SharedFixtureTests` picks it up automatically (they iterate the directories);
   the bridge's `shared-fixtures.test.ts` validates the shape.
3. Run what you can: `dotnet test` (apps/windows.tests), `gradlew.bat :app:testDebugUnitTest`
   (apps/android), `npx tsx scripts/shared-fixtures.test.ts` (apps/bridge). Apple compiles in CI.
