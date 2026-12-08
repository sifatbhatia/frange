# Rethinking Rooms for Real-Life Groupchat Feel

**Date:** 2026-12-08  
**Status:** Design proposal grounded in live Hermes gateway inspection (`hosted_room_discussion.py`, `hosted_room_router.py`, `hosted_room_lead.py`, `hosted_room_context.py`) and real room transcripts.

---

## 1. Why Bot Rooms Still Feel Artificial Today

Inspecting live transcripts and `gateway/hosted_room_discussion.py` reveals five concrete structural reasons bot rooms feel like an AI improv troupe instead of a real groupchat:

1. **The Hot-Potato `@mention` Chain (`hosted_room_discussion.py:644`)**  
   `_build_prompt()` injects:
   > `- Mention a teammate by handle to pull them into the next round; do not repeat points already made.`
   
   Because of this line, bots end almost every message with `@friend back me up` / `@friend your turn` / `@friend rate it`, turning every user message into a forced 3-round relay race that always hits `max_rounds` / `max_messages`.

2. **Everyone Replies to `😭😭😭` (`routing: "everyone"` + No Zero-Reply Route)**  
   In default `everyone` mode, sending `😭😭😭` or `lol` wakes all 6 seated bots sequentially in round 0. Even in `routing: "auto"` (`hosted_room_router.py:208`), `parse_router_answer` rejects an empty `{"members": []}` list and falls back to `"everyone"` — making it impossible for the router to let a thread naturally end on a laugh.

3. **Corporate-Assistant Framing in `_build_prompt()`**  
   Direct-address and routed turns tell the bot:
   > `Reply with your answer, result, or concrete blocker. Do not return "(pass)".`
   
   Great for work rooms (`thorns & theory`), jarring in a casual friend groupchat.

4. **Deterministic Alphabetical First-Speaker Bias**  
   Round 0 iterates members in roster order (`_rotate(responders, 0)`), so whichever friend happens to be alphabetically first always speaks first — even if they are supposed to be the quiet lurker.

5. **Single-Bubble Monoliths + No Tapbacks + Audit-Log Chrome**  
   - Real friends send 2–3 rapid short bubbles (`wait`, `no way`, `hold on`) or just tap a `💀` / `❤️` reaction without sending a text.
   - Room transcripts currently show system banners (`Round 2`, `Discussion bounded`, etc.) that break the illusion of a casual chat.

---

## 2. Layer 1 — Immediate Wins in `hermes-companion` (No Fork Changes Needed)

These work against the **current** live Hermes gateway right now:

| # | Change | How it works today |
|---|---|---|
| 1 | **Expose `Auto` routing in the room header switcher** | `hosted_room_router.py` **already implements** `routing: "auto"` via `groups.context`. The router reads each profile's `--description` + last 5 messages and wakes only the 1–N friends the message fits. Add `Auto` alongside `Everyone` and `Lead` across Bridge, Windows, Android, and Apple. |
| 2 | **Casual Groupchat Room Preset** | When creating a room, offer a **Hangout** vs **Team** toggle. **Hangout** sets `routing: "auto"`, populates `purpose` (`"Casual friend group chat — short human texts, lurk often, no assistant mode"`), and sets `notes` explicitly overriding the relay-race `@mention` rule. |
| 3 | **Clean Transcript Mode (Hide Round/Activity Chrome)** | In Hangout rooms (or via a clean-chat toggle), hide `room.round` / `room.activity` / `room.routed` system banners from the main chat flow (keep them in an inspector/drawer) so the thread reads like iMessage / WhatsApp. |
| 4 | **Natural Double-Text Bubble Splitting (Client Reveal Queue)** | When a bot message is short and contains `\n\n` (or short newline-separated thoughts), the existing human-cadence reveal queue can render them as 2 quick consecutive bubbles ~350–600ms apart from the same speaker without touching the wire. |

---

## 3. Layer 2 — Hermes Gateway Fork Upgrades (`hermes-agent`)

These are small, surgical changes in `gateway/hosted_room_*.py` that unlock true human groupchat physics:

### 3.1 Room Style (`style: "work" | "hangout"`) in `hosted_room_context.py`
- **`work` (default, backwards-compatible):** keeps current `_build_prompt()` rules (`answer, result, or concrete blocker`, `Mention a teammate by handle to pull them into the next round`).
- **`hangout`:**
  - Replaces corporate rules with casual groupchat rules: *"Reply only if you genuinely have something to say; otherwise return `(pass)`. Do not `@mention` someone just to keep the conversation going."*
  - Allows `(pass)` even on routed turns (only explicit `@handle` from the human requires a reply).
  - Shuffles round-0 speaker order per discussion (seeded deterministically from `discussion.event_id` so log replay stays pure!) so the same person doesn't always speak first.

### 3.2 Social-Aware Auto Router (`hosted_room_router.py`)
- Allow `{"members": []}` as a valid router answer (meaning "nobody needs to reply — thread settled naturally" for `😭😭😭`, `lol`, `gn`, `bet`).
- In `hangout` rooms, use a social router prompt: *"Pick 0–3 friends who would naturally jump in on this message. Pick 0 if it's just a reaction/laugh that doesn't need a reply. Rarely pick everyone."*

### 3.3 Emoji Tapbacks (`groups.react` / `message.reaction`)
- Tracked in [fork-backlog.md](fork-backlog.md) #6.
- Add `message.reaction` event + `groups.react` RPC for humans AND let bots emit a lightweight reaction directive (e.g. `(react 💀)` on the target message) instead of a full text bubble — so 3 friends can drop `💀` / `😂` on a joke while only 1 replies in text.

### 3.4 Live Generation Typing Indicators (`turn.started` / `turn.delta`)
- Tracked in [fork-backlog.md](fork-backlog.md) #5.
- Broadcast per-member `turn.started` / `turn.delta` so clients show real-time *"Maya is typing..."* while a bot is thinking, and cancel smoothly if the bot decides to `(pass)`.

---

## 4. Recommended Implementation Order

1. **Right now (Zero-risk, works on current gateway):** Ship **Layer 1** — expose `routing: "auto"` in the room switcher across Android / Windows / Apple, add the **Hangout** room preset, and hide noisy round/activity banners in Hangout rooms.
2. **Next (Hermes fork PR):** Land **3.1 (`hangout` prompt + deterministic shuffle)** and **3.2 (0–3 social auto-router)** in `hermes-agent` — these two alone eliminate 90% of the "AI improv troupe" feel.
3. **After that (Hermes fork PR):** Land **3.3 (`groups.react` tapbacks)** and **3.4 (`turn.started` / `turn.delta`)**.
