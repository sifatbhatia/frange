# Bots integration & group chats in Interfrange — the map

Status: design, updated 2026-12-06 after the contract re-vendor (Track 0 done).
All type facts below are verified against the re-vendored
`packages/hermes-gateway/src/gateway-contract.generated.ts` (267 legacy + 59
canonical methods) and the fork implementation in
`C:\Users\sifat\projects\hermes-agent\gateway\hosted_room_*.py`.

## What the gateway already is (and the apps don't use)

The Hermes gateway (now the frange-live fork) is a multi-bot operating system:

- `profiles.*` — create/describe/configure bots, assets
- `bot_relay.*` / `bot_delivery.*` — DM delivery, outbox, receipts
- `groups.*` — **24+ methods**, the complete hosted-rooms surface
- Per-bot persistent browsers (deployed), DM side-lane steering (deployed),
  machinery display taxonomy (`display_kind` on transcript rows)

The bridge uses `profiles.list` + `profiles.configure` and nothing else.
The apps render a bot list and bot DMs. Everything else is unbuilt surface.

## Rooms are event-sourced — the central design fact

A room is NOT a chat transcript. It is an append-only event log
(`groups.log` → `RoomEvent[]`, each with `seq`, `event_id`, `kind`, `actor`,
`payload`, `created_at`). The bridge's job is projecting events into
transcript rows the apps already know how to render.

### Event taxonomy (from `hosted_room_discussion.py`)

| kind | meaning | payload keys |
|---|---|---|
| `message.user` | user message into the room; each one opens a discussion thread | `thread_id`, `text`, optional `attachments` (manifest) |
| `message.member` | a bot member's reply in a round | `member_id`, `text`, `thread_id`, `round_index`, `member_index`, `task_id`, `turn_id`, `discussion_event_id` |
| `turn.tools` | tool activity marker | — |
| `turn.settled` | turn finished | `passed`, optional `message_event_id` |
| `turn.failed` | turn failed | `error`, `reason_code` |
| `turn.deferred` | turn deferred | `reason` |
| `room.activity` | room-level status | `status` ∈ `settled` / `bounded` |
| `room.stop_requested` | stop marker | — |
| lead-routing assignment + router routed/continued kinds | routing decisions | (see `hosted_room_lead.py` / `hosted_room_router.py`) |

Terminal events are epoch-stamped; validation is strict per-kind
(`DiscussionValidationError`). Actor shapes: `kind` ∈ `user` / `gateway` /
`member` / `job`; member actors carry `profile`, `display_name`, and (for
peers) `connection_id`. `groups.send` hard-codes the actor server-side — a
client cannot impersonate.

### Mentions are real

`resolve_mentions` parses `@handle` in message text; `@all` / `@everyone`
broadcasts to the whole roster. When a user message mentions nobody and is
not a scheduled job, **all members are addressed by default**. Members can
reply with silence — the literal text `pass` (any casing, optional parens)
means "I have nothing to add" and settles the round. Bots can cite each
other with mentions; `_unaddressed_member_mentions` finds peers cited by a
bot who haven't spoken since, and the router can wake them.

**UX consequence: the room composer needs @mention completion over the
room's member handles.**

### The conversation engine

- Rounds are serial within a discussion thread; `round_index` is 0-based.
- Routing modes (`RoomContext.routing`): `everyone` | `lead` | `auto`.
  `lead` names a `lead_member_id` that routes turns.
- `groups.continue` takes a `discussion_event_id` — it re-opens THAT
  discussion thread for more rounds.
- `max_rounds` / `max_continues` bound the discussion budget
  (`RoomDriverStatus` reports them).
- `groups.stop` cancels running work (`cancelled` count returned).
- `groups.retry` retries a failed task by `task_id` (+ optional
  `member_id`/`execution_generation`), returns a `RoomTaskReceipt`.
- `groups.approve` is in-room approval: `member_id` + `task_id` +
  `execution_generation` + `choice` (`once|session|always|deny`) +
  `request_id`. Room approvals surface in `pending_actions` with
  `kind: approval` and run/session context.

### `groups.state` is the presence goldmine

```ts
RoomDriverStatus {
  running, working, blocked: boolean
  counts: Record<string, number>
  pending_actions: Record<string, unknown>[]   // approvals, retries
  member_activity?: RoomMemberActivity[]        // LIVE per-member presence
  last_error?: string | null
  max_rounds?, max_continues?: number
  routing_modes?: string[]
  peer_routes: PeerRouteStatus[]
}
RoomMemberActivity {
  member_id: string
  status: 'queued' | 'running' | 'stopping'
  thread_id?, round_index?, started_at?, tool?, progress_at?
}
```

`member_activity` even names the tool a member is in right now — the room
view can show "seawitch · running browser" per-speaker live.

### Updates are event-driven, not polled

`GroupsStateResult.change_events` — when true, the backend broadcasts
`groups.changed` (`{room_ids?, broadcast_id?}`) whenever the room moves.
The client's poll is only a backstop. The bridge already maintains a
persistent gateway connection that receives events — wire `groups.changed`
into the SSE stream like `sessions.changed` and the apps get live rooms
for free. (Verify the flag on the live fork before relying on it.)

### Membership & lifecycle — corrected facts

- **Membership = `groups.members.update`** (new in the re-vendored
  contract): full roster replacement, `expected_revision` fencing,
  `event_id` idempotency. NOT promote/demote.
- **`groups.promote` / `groups.demote` are authority transfer between
  gateways** (which machine hosts the room) — irrelevant in v1: one
  machine, always the authority.
- `groups.create` requires a client-minted `room_id` + `name` +
  `members: RoomMemberInput[]` (`profile`, `handle`, `display_name`).
  `validate_roster` owns the exact rules; reads `seatable_profiles` from
  `groups.capabilities` before offering bot choices.
- `groups.rename` (event_id + name), `groups.disband` (tombstone;
  cancelled running work, revokes peer routes, retries peer-unreachable
  failures — the UI needs a retry path on `peer_unreachable`).
- `groups.context` sets purpose/notes/routing/lead — the room settings UI.
- Attachments exist (`groups.attachment.upload/download`) — v2.

### `groups.capabilities` gates everything

`seatable_profiles` (which bots may sit in rooms), `features`, `methods`,
`max_log_limit`, `room_link` status, execution policy (approval mode,
max_iterations). The bridge should probe this once per connection and the
apps degrade gracefully when rooms are unavailable (`reason`).

## Track 1 — machinery rows stop impersonating users (IN FLIGHT)

Synthetic user-role rows (`[IMPORTANT: Background process …`, truncation
scaffolding, todo snapshots) render as user bubbles. DM-delivery completions
are the worst: raw JSON with the reply embedded, even though the reply ALSO
arrives as a proper assistant message.

The gateway already classifies these rows (`display_kind`). The bridge
history builder honors it: machinery kinds (`process_complete`,
`async_delegation_complete`, `internal_notification`) become system rows —
one dim line, expandable detail, never a bubble, never raw JSON. Fallback
prefix matching for old transcripts. Live SSE path filtered too. Shared
fixtures enforce it in every suite.

## Track 2 — bots as first-class citizens

Bot detail screen (all apps), entry from the bots list:

- `profiles.describe` — model/provider, toolsets, memory/skills presence,
  description/avatar assets
- live status: working/idle/needs-answer — the attention poll the
  notification lane is building extends to per-bot presence. NOTE: the
  re-vendored contract adds profile-aware `sessions.changed` /
  `projects.changed` invalidation events — presence can be event-driven
  with the poll as backstop, same pattern as rooms.
- cron jobs owned by the bot (cron list filtered by profile)
- browser state + viewer entry (browser surface lane)
- actions: open DM (existing), open browser, pause/resume cron entries

Bots list gains presence dots (green working / dim idle / amber
needs-answer).

## Track 3 — group chats (the build plan)

### Bridge layer — `/api/rooms*` over `groups.*`, additive

Probe `groups.capabilities` at attach; cache `seatable_profiles`.

- `GET /api/rooms` — `groups.list` shaped for apps: id, name, member
  handles+display_names, state (idle/running/blocked), updated_at,
  latest_seq
- `POST /api/rooms` — `groups.create`; server mints `room_id`
  (`room-<uuid>`), members from profile list with handles derived from
  profile names (lowercased, validated)
- `POST /api/rooms/open` — `groups.state` + `groups.log` projected:
  - `message.user` → user row (with mention chips?)
  - `message.member` → assistant row with speaker attribution
    (member_id → handle/display_name/color from roster)
  - `turn.failed` → error system row with retry affordance (`task_id`)
  - `turn.deferred`/`room.activity`/`room.stop_requested` → dim system rows
  - routing events → collapsed by default (detail expansion)
  - round separators derive from `round_index`/`thread_id` transitions
  - driver_status.member_activity → per-speaker live presence block
  - pending_actions → approval cards where kind=approval
  - Paging: `since_seq` cursor, `has_more`, `max_log_limit` respected
- `POST /api/rooms/send` — `groups.send` with payload
  `{thread_id: minted, text, attachments?}`; client `event_id` for
  idempotency (retry-safe). THREAD MODEL: each user message opens a new
  discussion thread — the composer is always "new discussion"; replying-in-
  discussion is `groups.continue` semantics (confirm exact thread_id
  conventions against `hosted_room_service.py` before building — pin down
  whether thread_id is client-minted per message or room-persistent).
- `POST /api/rooms/control` — stop / continue(discussion_event_id) /
  retry(task_id) / approve behind one endpoint
- `POST /api/rooms/members` — `groups.members.update` (read revision from
  state first, full roster replace, retry once on revision conflict)
- `POST /api/rooms/rename`, `/api/rooms/context` (settings: purpose, notes,
  routing mode, lead), `/api/rooms/disband` (confirm + peer_unreachable
  retry surfacing)
- SSE: forward `groups.changed` → room list/state invalidation

### App surfaces — v1 scope, list-first philosophy

- Rooms section in navigation beside bots: name, member count, state dot,
  last activity
- Room view: multi-party transcript —
  - per-speaker rows: bot name + color chip on member rows; user rows
    distinct as today
  - live presence line per active member ("running browser…")
  - round separators subtle
  - header controls while running: stop/continue — NOT in the composer
    (same principle as the refresh eviction)
  - failed-turn inline retry button (uses task_id)
  - approvals render as the existing approval cards
- Composer: plain text + @mention completion over member handles;
  `@all`/`@everyone` pseudo-handles
- Create room: name + bot picker (from seatable_profiles), optional routing
  mode + lead
- v1 excludes (documented, not built): cross-machine peer invites,
  attachments, replication state, authority transfer

### v2 (documented, not built)

- `groups.peer.invite/register/revoke` — cross-machine rooms. The grant-
  based flow: authority mints a grant (ttl), the peer machine registers
  with `target_url`/`catalog`; `replicate`/`replica_state` sync history.
  This is the feature OpenBot architecturally cannot match — federated
  rooms across users' own machines.
- Attachments in rooms
- Authority transfer UX (promote/demote) for multi-machine owners

## Implementation order

1. ~~Track 0 — contract refresh~~ DONE
2. Track 1 — machinery rows (in flight)
3. Track 2 — bot detail + presence
4. Track 3 — rooms bridge first (with a CLI smoke script against the live
   gateway: create room with two bots, send, read log, verify projection),
   then Android room view (reference platform), then Windows/Apple/Expo

## Resolved verification answers (2026-12-06, live system)

1. **thread_id semantics — RESOLVED.** The client mints thread_ids. User
   messages sharing a thread_id form one conversation strand;
   `_thread_messages` accumulates all messages in the strand as context.
   Only the LATEST user message per thread is a pending discussion — a
   follow-up in the same strand supersedes the unfinished one gracefully
   (it inherits the strand's full context). The user message event's
   `event_id` becomes the `discussion_event_id` rounds reference.
   **v1 bridge model: one thread per room** (`thread_id = room_id`) — a
   continuous conversation, exactly what a group chat user expects.
   Multi-strand rooms are a v2 UX decision.
2. **seatable_profiles — RESOLVED.** Live probe answered `["default"]`
   because seating is dynamic (bots hot-serve when first used). Fixed
   declaratively: added `hosted_rooms.profiles` entries to the live
   gateway config mapping all nine bot names to their profile homes.
   The roster re-reads config on every poll — no restart. Verified live:
   `seatable_profiles` now lists all nine bots + default, `driver: true`,
   20 groups methods. Config backup at `config.before-hosted-rooms-20261206.yaml`.
3. **groups.send admission contract — RESOLVED.** If validation fails
   before the user event commits, the error carries `admitted: false` —
   the client may hand the words back to the composer. After commit the
   message IS in the room even if preparation fails; the driver retries
   and reports in-room. Never treat a post-commit error as unsent.
4. `groups.changed` emission — still to verify on first real room.
5. Cache warmth of member turns — still open; read `hosted_room_work_*`
   before promising cost behavior. Not a blocker.

## Parked: live browser surface (needs fork work first)

Verified 2026-12-07: the contract's `browser.manage` is CDP connect
management only (action/url/session_id/profile → connected/url/messages)
and `browser.progress` is a text progress event. **No RPC exposes per-bot
browser state, tabs, URLs, or screenshots.** A viewer surface therefore
requires gateway work in the fork first: e.g. `browser.state` /
`browser.screenshot` per profile over the existing per-bot browser
sessions (camoufox, persistent profiles). Until that exists there is
nothing for the bridge to proxy or the apps to render — the lane is
parked as fork backlog, not app work. Note: with `headed: true` the
bots' browsers are visible windows on the PC itself; the app surface
matters for remote visibility from phone/away.

## Bridge/gateway gaps found by the bot-detail lane (2026-12-07)

- **Per-profile cron is unreachable through the bridge**: `cron.manage`
  with `profile: artdirector` fails `profile_mismatch`; only the launch
  profile's store is readable. Apps label cron rows unattributed unless
  the response carries `scoped`. Fix lives in the fork/bridge: host-scoped
  or multiplexed cron access.
- **Amber needs-answer is rarely provable**: canonical waiting/open-request
  state is not exposed per profile in a cheap way. `session.active_list`
  upstream classifies waiting/working/starting/idle but is not usable
  through the current bridge constraints; `session.list` `running` means
  "loaded", not "executing", and thread-targeted calls reject the bridge's
  session_id injection. Presence therefore uses metadata-only
  `session.resume` probes (each a real gateway op, fan-out capped).
  Fork opportunity: a cheap per-profile presence RPC.
- `profiles.describe` takes `name`, not `profile` (`profile` mismatches).
