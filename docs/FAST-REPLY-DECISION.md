# Edge fast-reply — adoption decision

**Decision: DEFER. No native client should adopt `/api/edge/fast-reply` now.**
Nothing is wired to it today, and this doc keeps it that way until the latency
case is measured and the guards in §4 exist. (This is PERF item I3 in
`docs/INTEGRATION-PERFORMANCE-PLAN.md`: "Evaluate semantics and adopt for
first-token latency if it preserves run/HITL invariants; otherwise document
why not." This is that document.)

Verified 2026-12-12 against source. The handler lives in
`apps/edge/src/fast_path.rs:42` (`fast_reply_handler`), routed from
`apps/edge/src/lib.rs:95` — it is not defined in `lib.rs` itself.

## 1. What it does today

- **Route & auth.** `POST /api/edge/fast-reply` is an explicit Axum route
  (`lib.rs:95`), registered before the `smart_proxy_handler` fallback
  (`lib.rs:106`). The global middleware (`lib.rs:499-542`) requires the edge
  bearer token (`EdgeConfig::token_matches`, constant-time `config.rs:72-88`)
  on every route except `/health`. So callers need the same bridge token;
  there is no finer-grained permission — any model the caller names is allowed.
- **Request** (`fast_path.rs:32-40`, `:46-49`): `{prompt, system?, model?,
  stream=false, temperature?}`. `prompt` is trimmed and required (empty →
  `400 {"error":"prompt is required"}`). There is **no session/thread id, no
  history, no attachments, no tools, no submission id**.
- **Key resolution** (`fast_path.rs:51-66`): `OPENROUTER_API_KEY` from the edge
  process env, else from `<hermes_home>/.env` via `read_dotenv`
  (`photon.rs:571-587`; note it does not handle `export` prefixes). No key →
  `503`. `hermes_home` honours `$HERMES_HOME`, else `%LOCALAPPDATA%\hermes`
  if that dir exists, else `~/.hermes` (`config.rs:42-54`).
- **Upstream call** (`fast_path.rs:68-101`): direct
  `POST https://openrouter.ai/api/v1/chat/completions` (hardcoded URL, `:15`),
  45 s timeout, `Authorization: Bearer <key>`, `HTTP-Referer: https://frange.local`,
  `X-Title: Interfrange hermes-edge`. Model = caller-supplied trimmed value, or
  default `nvidia/nemotron-3.5-lightning-30b-a3b` (`:16`). Messages = optional
  caller `system` (verbatim) + the single user prompt. `temperature` passes
  through if present. No `max_tokens`, no tools, no provider/response shaping.
- **Responses.**
  - `stream=true` + upstream 2xx: `200 text/event-stream`, body is the upstream
    byte stream passed through verbatim (`:105-113`). No parsing, no error
    framing mid-stream, no usage capture.
  - `stream=false` + 2xx: `200 {"ok":true,"edgeFastPath":true,"model":…,
    "text": choices[0].message.content ?? "", "usage": …}` (`:115-133`).
    A missing content field silently yields empty text.
  - Upstream non-2xx → `502 {"error":"upstream <status>: <body>"}`; transport
    error → `502`; JSON parse error → `502`.
- **Stats only.** `FastPathStats` (`requests`/`errors`, relaxed atomics,
  `fast_path.rs:18-21`) is the only instrumentation, surfaced as
  `fastPath` in `/api/edge/stats` (`lib.rs:146-149`). Counters increment only
  around the upstream call: `400`/`503` rejections count as neither. There is
  no tracing/logging and no latency histogram in the handler. **No test in
  `apps/edge` exercises it** (grep: only routing, stats, and the handler).
- **What it bypasses (by construction).** Because it is an explicit route that
  never touches the fallback proxy (`proxy.rs:27-62`), the run never reaches:
  Python (the sole `state.db` writer), the SWR cache (`swr_cache.rs` has no
  fast-reply policy), the Photon durable queue (`photon.rs:180` enqueue —
  no seq, no dedup, no cursor, no retry), the SSE hub (`sse.rs:46`
  `publish_change` is never called, so no other surface sees the exchange),
  or the WAL offline fallback. It also works while Python is down — which is
  precisely when its answers diverge most from the transcript.
- **Current callers: none.** A repo-wide grep for
  `fast-reply|edgeFastPath|fastReply` finds only the route, the handler, this
  doc's predecessors (`AGENTS.md` topology note, PERF docs). No client in
  `apps/android`, `apps/windows`, `apps/apple`, `apps/mobile`, and no bridge
  code or script calls it.

This is therefore **not a faster Hermes turn**. It is a bare, stateless LLM
chat completion that happens to share the edge token. The Hermes agent's
tools, skills, memory, MCP, cron/kanban, subagents, surface note, upload
staging, and media rewrite pipeline (`rewriteAgentMedia`, ui-spec cards) are
all absent — contrast the bridge fusion router (`apps/bridge/src/fusion-router.ts`),
whose header states the invariant fast-reply breaks: *"A decision never
answers the user."* Fusion only picks lead-vs-sidekick (confidence ≥ 0.85,
sensitive/long/command/attachment context never forwarded, any doubt → lead);
the chosen model then runs a **real** turn through `prompt.submit`.

## 2. Invariants an adoption must preserve

| Invariant | Enforced today | Fast-reply today | Requirement if adopted |
|---|---|---|---|
| **Run ownership** — one writer, correlated turn | Python owns `state.db`; bridge subscribes *before* `prompt.submit {session_id, text, submission_id: uuid}` and correlates every event by the returned `admission_id` (`apps/bridge/src/agent.ts:320,331-355`); steer/interrupt require the learned `execution_generation` fence (`apps/bridge/src/threads.ts` `learnFences`, `:404,456,489`) | No session, no fence, no admission; the answer is never written to any transcript | A fast answer must never masquerade as a Hermes turn. Either it stays visibly ephemeral (§4) or it goes through a real turn (fusion/sidekick routing) |
| **Approval / clarify blocking (HITL)** | Canonical `approval.request`/`clarify.request` events carry `prompt_id` + `execution_generation`, render as `hermes_prompt_*` tool calls, and are answered via `approval.respond`/`clarify.respond {session_id, execution_generation, prompt_id, choice\|answer}` (`apps/bridge/src/translate.ts:445-460`, `threads.ts:485-499`); server requests block the agent thread and replay on reconnect | Impossible by construction: no tools ⇒ no HITL can occur — but also no tool *work* can occur | Only prompts gated as needing no tools/actions may use this lane; a misclassified action prompt must fall back to a normal turn, not receive plausible text instead of an action |
| **Transcript stitching** | Open = metadata-only resume (`omit_messages`) + `session.transcript` paged backwards to the latest compaction; a reopen reads one newest page (limit 200) and stitches it onto cached rows at the first `row_id` anchor, or replaces the tail at a compaction (`threads.ts:226-247,256-282`); rows render as `h-<row_id>` (`threads.ts:696`) | The answer is not a transcript row: it vanishes on reopen/poll, and a locally-spliced copy would be overwritten or duplicated by the next stitch | Ephemeral text must never take an `h-<row_id>` identity, never enter the rows fed back as history, and must be discarded when a transcript page/reopen replaces state |
| **Reconnect** | Clients classify transport-vs-HTTP failure, show "Reconnecting…", retry the open call with backoff 1/2/4/8/8/8 s, then **replace the transcript from history** and reattach remote-watch (`AGENTS.md`; `Reconnect.kt` / `StreamRecovery.cs` / `Reconnect.swift`); Hermes turns keep running server-side while a surface is gone | Single 45 s request: a disconnect loses the answer (nothing server-side to reattach to — unlike Photon seq/cursor or the SSE relay's `ready` event); a retry is a brand-new, possibly different, billable completion | Adoption must define retry semantics: idempotency key + dedup (so retry returns the same answer), or explicit loss with an "ephemeral, not saved" label. Transcript-replace recovery cannot apply because nothing persisted |
| **Config fidelity** | Turns use the session's model/profile/memory/skills and the one-time `[Companion app]` surface note (`agent.ts:307-316`) | Hardcoded default model or *caller-chosen* model; verbatim caller system prompt; profile memory never consulted | Server-side model allowlist (edge config), not client choice; answers inconsistent with the configured lead are a product bug, not a shortcut |
| **Cost / privacy gate** | Fusion router screens before anything leaves the PC: ≤600 chars, no code blocks/URLs/secrets/`/`-commands, ambiguous follow-ups stay on lead (`fusion-router.ts:54-69,97`) | Full unscreened prompt to OpenRouter; arbitrary caller model; no rate limit, no idempotency | Same screens as fusion, applied server-side (edge cannot trust the client), plus refusal → normal-send fallback |
| **Media / generative UI** | Answers pass `rewriteAgentMedia`/`presentMediaImages` and ui-spec card parsing; attachments referenced as `upload:<id>` | Raw text only; no attachments in or out | If shown at all, render through the same pipeline or restrict the lane to plain-text small talk |

## 3. Recommendation: defer (with reasons)

1. **The gain is unmeasured and probably small.** The only prompts this lane
   serves safely are standalone small talk needing no tools/context — exactly
   fusion's sidekick criteria, which already get a real, recorded sidekick
   turn. Fast-reply's marginal saving is avoiding the gateway round-trip and
   transcript write (the known ~0.4 s gateway resume cost is on *open*, not
   on submit). With zero callers there is zero `fastPath` data, no first-token
   comparison, and no profiling. PERF I3 asks for evaluation first; adopting
   blind trades known invariants for an unknown number.
2. **The invariant cost lands on every client.** Ephemeral-message lifecycle,
   discard-on-stitch/reopen rules, reconnect semantics, and cross-surface
   confusion ("the phone answered, the PC transcript doesn't know") must be
   implemented and tested four times (Android, Windows, Apple, Expo) — the
   same surfaces that just hardened reconnect/stitching.
3. **Split-brain by design.** A fast answer the user then follows up on is
   absent from the history the lead model sees. The follow-up turn will lack
   the context the user believes exists — a worse failure than a slow answer.
4. **Wider abuse/cost surface than fusion.** Unscreened prompts and
   client-chosen models behind the shared bearer token turn any old/compromised
   client into an open OpenRouter proxy on the user's key. Fusion's
   conservative screens exist precisely because this traffic leaves the PC.
5. **Weak contract.** Streaming is an unframed passthrough; non-streaming
   silently returns `""` on missing content; `400`/`503` are invisible in
   stats; nothing is logged. There is nothing to alert on and no test to
   regress against.

If first-token latency for small talk is the goal, the cheaper path is
already built: keep the turn on Hermes, let fusion route it to the sidekick,
and profile where the time actually goes (edge `Server-Timing: edge;dur=…`
header exists in middleware, `lib.rs:537-540`). Photon already shows the
correct pattern for instant feedback without an LLM call — durable-queue
read/typing acks from Rust in <100 ms while Python owns the turn
(`photon.rs:453-546`).

## 4. Adoption sketch (only if measurement justifies it)

Trigger to revisit: a measured p50 first-token delta vs. the fusion sidekick
path large enough to matter (e.g. >300–500 ms) **on gated small-talk prompts**,
or a genuinely ephemeral use case (e.g. a settings "ping the sidekick model"
diagnostic). Until then, do not wire clients.

1. **Harden the edge lane first (no client changes).**
   - Server-side model allowlist from edge config (default: the current
     nemotron only); reject others with `400`.
   - Port fusion-router's screens into the handler (`fusion-router.ts:54-69`):
     length cap, sensitive-content/URL/code-block/`/`-command rejection,
     ambiguous-follow-up rejection → `{"error":"use normal send","route":"lead"}`,
     plus a separate refusal counter.
   - Require an `Idempotency-Key` (client-generated UUID per quick-ask) with a
     short in-edge dedup cache (key → completed text, TTL minutes) so reconnect
     retries return the same answer instead of re-billing.
   - `max_tokens` cap; structured tracing (model, prompt chars, duration,
     status — never the prompt body).
   - Ship non-streaming only at first; the streaming passthrough has no error
     framing or resume semantics and should not be the v1 contract.
   - Kill switch: env flag making the route return `503`, no client release needed.
2. **Handler tests** (none exist today): empty prompt `400`, no key `503`,
   model-allowlist refusal, screen refusals, dedup replay, mock-upstream
   success / non-2xx / malformed-JSON `502`s, counter behaviour.
3. **Client lane: a separate ephemeral surface, never the transcript.**
   - Opt-in affordance only (not the composer default), owned by the workspace
     model layer, rendered as a clearly-labelled ephemeral card
     ("Quick answer — not saved to this chat").
   - No `h-<row_id>` identity; never included in history sent on follow-up;
     discarded on thread switch, reopen/stitch, and reconnect-replace.
   - Any non-200 (gate refusal, `503`, `502`) falls back to sending a normal
     Hermes turn (`prompt.submit` + `submission_id`); fast lane retried at
     most once, texts never mixed.
   - Shared contract fixtures in `tests-shared/` for discard-on-stitch and
     reconnect cases, per platform.
4. **Preferred alternative if persistence is wanted:** don't use this endpoint
   at all — extend the fusion/sidekick routing so gated small talk runs as a
   real (recorded, HITL-capable, reconnect-safe) turn on the sidekick model.
   Direct edge answers should be chosen only when the measurement in §3.1
   proves the gateway overhead itself is the problem *and* ephemeral answers
   are acceptable product behaviour.
5. **Rollout:** per-device flag, default off; compare first-token latency
   against normal sidekick turns; watch `/api/edge/stats` `fastPath`
   requests/errors before widening.
