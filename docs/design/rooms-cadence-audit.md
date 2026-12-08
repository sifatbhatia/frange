# Rooms UX audit — streaming, spam-feel, human cadence (2026-12-07)

User report: in group rooms, all bots reply at the same time — feels spammy — and there is no text streaming. Replies pop in as completed blocks. User direction: "maybe we need to add some kind of delay to feel like actual human texting — just replicate that feeling."

## Verified wire facts (do not re-derive)

1. **No token streaming exists for room member turns.** The `groups.*` namespace (24 methods) has no member-delta/partial-text event. Member output enters the room log ONLY as committed `message.member` events. The underlying member sessions stream internally, but nothing of it crosses the room wire. True streaming = fork work (a `groups` turn-delta event or per-member live-text surface). File on fork backlog.
2. **Presence IS live and honest.** `groups.state` already reports per-member working state — running, which tool, round. This is what powers the presence strip. It is real-time enough to drive a truthful "producer is typing…" indicator with zero new wire surface.
3. **Events are serial with real timestamps.** Replies do NOT actually happen simultaneously — they commit one after another in strict `seq` order, often seconds apart. The simultaneous-wall-of-text feel is a PRESENTATION artifact: invalidation/polling cadence batches several committed events into one re-render, so the user sees 3 bots "answer at once."
4. **Routing semantics**: an unmentioned user message addresses everyone → every member wakes in the same round → N replies per user message is BY DESIGN. Bots may `pass` (settle silently). Throttling who speaks is a routing/orchestration concern, separate from presentation cadence. Don't conflate them.

## The design: human-cadence presentation layer (v1, no fork work needed)

Replicate messaging-app feel honestly — pace real events, never invent content:

1. **Typing indicators from real presence.** When `groups.state` shows a member mid-turn, render a dim "producer is typing…" row at the transcript tail (per-member, with their color dot). This is truthful — the wire genuinely knows they're composing.
2. **Serialized reveal queue.** Client-side: never reveal more than one member message at a time. When a batch of committed events arrives, enqueue them and reveal in `seq` order with a short stagger (suggested 300–700ms, scale slightly with message length, cap ~2s). While a member is "revealing," others wait in queue — exactly like a real group chat where people type at different speeds.
3. **Don't re-delay history.** Cadence applies only to events that arrive while the room is open/live. Scrollback and initial open render instantly. Distinguish live tail vs history by comparing event seq to the seq at open time.
4. **Typing precedes reveal.** If presence says a member is working, show their typing indicator BEFORE their message lands; when the committed event arrives, the indicator morphs into the message. On fast rounds this collapses naturally to near-instant.
5. **Reduced-motion / instant preference**: respect platform reduced-motion — reveal instantly, skip stagger.

## What NOT to do

- Don't fake token streaming of committed text character-by-character as a substitute for real streaming — it reads as artificial jank. If anything, reveal per-paragraph. The staggered-message cadence carries the human feel without dishonesty.
- Don't fix spam-feel by hiding replies or dropping member turns — everyone-addressed multi-reply is the room's designed semantics.
- Don't implement the cadence in the bridge — it's presentation, belongs per-platform (Windows reference first, then port). Bridge already delivers everything needed: ordered events, presence, SSE invalidation.

## v2 (fork backlog — add to fork-backlog.md)

- `groups` member-turn delta events or a per-member live-text surface for TRUE streaming.
- Richer presence payload (member progress text — a `progress` field shape already exists in contract types; check if the gateway populates it live).

## Implementation shape (reference: Windows, port to Android/Apple/Expo)

- RoomViewModel gains: live-tail detection (seq watermark at open), reveal queue (FIFO of committed member events not yet shown), typing-indicator projection from presence entries (members working but without a revealed message this round), timer-driven reveal tick.
- Tests: batch-of-3 events arriving together reveal serially in seq order; history renders instantly; typing indicator appears only while presence reports working; pass/settled-silent members never produce phantom typing rows.
