# Hermes fork and Interfrange roadmap

Where Interfrange is heading. These are priorities, not promises: there are no dates, and the order can change as people
use it. If something here matters to you, or something is missing, [open an issue](../../issues) and say so.

The clients talk to your own Hermes host. Windows uses WinUI 3, iOS and Android
share a ReactLynx interface, and the browser uses React. See [verification status](README.md#status)
for what has been exercised locally and [release CI](docs/RELEASE-CI.md) for packaging.

## The next four milestones

The test for continuity is simple: start a task at the desk, answer a question
from a phone, lose the network, then see the same result on both. Neither
client should submit the job again. Targets below are release gates, not
claims about measured performance.

### 1. A phone away from home

- **Fork:** report a non-sensitive build id, protocol level and supported
  operations on authenticated health. Avoid guessing capabilities from app
  versions. Only the PC owns gateway credentials, invitations and approval.
- **Clients:** expose the active connection type, expiry and a route back to
  private pairing. Keep a second paired phone working when the first leaves.
  Show restrictions before a user starts composing, especially for terminals.
- **Pass:** pair one iPhone and one Android over cellular with Tailscale off.
  Exercise web and native scanning, refusal, expiry, reconnect, file upload,
  stop and one pending approval. Revoke one phone during a reply; within two
  seconds its two streams must close. The other phone and LAN client keep
  working. Stop the helper and confirm the public address no longer serves
  the workspace. Record the tested builds, not the QR, hostname or content.

### 2. One turn, even on a bad train connection

- **Fork:** return an admission receipt for each submission and a monotonic
  event cursor per run. Retain a bounded replay window and fall back to
  authoritative history on a gap. Fence every stale session-list response
  across invalidation. A status-only poll must not rewrite the registry.
- **Clients:** reconcile live and stored ids, show an unknown delivery state
  rather than resending, and restore the reading anchor and unsent edits.
  Keep room member, task, execution and request ids on each decision.
- **Pass:** replay 100 deterministic network cuts across admission, tool
  output, approvals and completion with zero duplicate submissions or
  resurrected prompts. Run 1,000 unchanged polls with zero registry writes.
  For 200 fixture conversations, publish cold/warm p50 and p95 first-paint
  and bytes read; fail a greater than 10% warm p95 regression on the same host.

### 3. Work that can wait for you

- **Fork:** project a read-only inbox of work needing a decision, rather
  than running another agent. Each entry references the original session,
  execution and requested action. Invalidate it when any client answers.
- **Clients:** offer "Needs you" as a filter, not another dashboard. Resume
  directly at the question. Show what an approval allows before committing.
  Keep ACP choices session-scoped and Freebuff in its own terminal.
- **Pass:** open the same room and direct conversation on all four clients.
  Answer on one device; the other three retire the decision without a
  refresh. Switch, reopen and reject a model on each supported agent.
  A physical keyboard and screen reader can complete every decision.

### 4. An answer you can keep exploring

- **Fork:** extend [streaming comparisons](docs/design/streaming-comparisons.md)
  with versioned, declarative controls only where a real task benefits.
  Keep a readable static fallback. Never execute unfinished generated code.
- **Clients:** offer a side-by-side comparison pinned to its original turn.
  Keep edits local unless the user explicitly chooses to share a snapshot.
  Explain which values came from the model and which the user changed.
- **Pass:** change a value before a second row arrives, interrupt, reopen,
  then finish on each client. Keyboard focus, choice and units survive.
  A different thread or device never inherits the edit. Invalid or oversized
  data produces a notice, not a script, prompt or network request.

## How we release

Merge upstream into a disposable fork integration branch regularly, keeping
the previous working tip. Run the isolated gateway suite and the same
client fixtures before promoting the merge. Record the fork commit, app
commit and tested package digests together. Build one mobile UI, compare it
inside both packages, check the embedded iOS icon and validate the exact
Windows helper assets. Rehearse on an idle PC with a rollback installer.
Publish only after device checks and approval. A green build is neither an
installed update nor proof that the running process adopted it.

## In source since v1.1.29

- Opt-in [OpenTunnel phone access](apps/remote/README.md), one-time
  invitations, PC confirmation and per-device revocation.
- Shared Rooms directory and creation, verified agent model readback and a
  bounded, interactive comparison while the reply is arriving.
- The companion fork keeps the client thread id on history reopen, skips
  unchanged registry writes and detaches stale directory reads after a mutation.
  The longer reconnect and performance runs above remain release targets.

- Windows, web and the shared phone UI show search sources, task states and skill
  excerpts before raw tool details.
- Windows and web start long threads at the latest 60 rows, including after a cached
  preview reconnects. Earlier rows are available on demand.
- The [combined site](README.md#try-the-preview) includes a replayable sample,
  pausable waves, a responsive brand guide and a clean link to browser pairing.
- Release CI checks that both native phone packages contain the same tested UI.
  The iOS job checks the compiled app icon catalog. Signing and a visual check on an
  iPhone are separate steps.

## Windows and web delivery track

- **P0 — reliability.** Model changes are verified against a live readback
  instead of believed, Windows saves encrypted text drafts after a short delay, browser drafts last for this tab, and a cached
  copy is always read-only with live recovery once the gateway answers. Pending: a durable
  outbox for messages written while offline, continuity of a conversation across devices, and
  diagnostics you can hand over when something goes wrong.
- **P1 — chat and workspace parity.** Pending: full parity with the mobile apps, plus file
  and agent management.
- **P2 — turn metrics.** Built on the web (real `hermes.turn.metrics` values only, never
  estimated). Pending: routing, budgets, memory and context controls.
- **P3 — activity.** Built: per-thread subagent activity with expandable output. Pending:
  the global mission view, the inbox, and the workflow editor.
- **P4 — notes.** Built: per-conversation notes scoped to the tab, with `.md` export.
  Pending: the canvas, realtime voice, and continuity.

## Earlier milestones

These results refer to the clients tested at the time, including the older Compose,
Expo and SwiftUI apps. They do not certify the current phone hosts.

- **Generated cards, one contract everywhere.** A `ui-spec` block now behaves the same on Windows, iPhone, Mac,
  Android and the web: the same sandbox rules, the same theme variables, the same helpers
  (`sendPrompt`, `openLink`, `reportHeight`) and the same start-up order.
  - A placeholder appears the moment the agent starts writing a card, instead of nothing until it is finished.
  - Text written after a card now lands below it while the reply streams, not above it.
  - Slightly malformed card data is repaired; data that cannot be repaired shows one plain sentence, not a parser error.
  - A card whose script fails says so in one quiet line under it.
  - A card can only send a message or open a link in response to a tap.
  - Mentioning the format in prose no longer swallows the rest of a reply.
  - Windows: **Done** (the card document is run in the real browser engine by a test). Android, Apple, web: **Built**.
- **Coding agents can draw cards too.** OpenCode, Devin, Cursor, Codex, Claude Code and the other ACP agents are told
  the card format with their first message, and their cards render live and when a thread is reopened. **Built**
  (tested end to end with the test agent; no real agent has drawn one yet).
- **Cards without setup.** The format travels with the first message of a chat, so cards work for every bot and every
  profile without installing anything. The fuller guide ships as a Hermes skill in
  [`integrations/hermes-ui`](integrations/hermes-ui).
- **Pair a phone from the installed Windows app.** Settings shows a pairing code for each address the PC can be
  reached on. **Built** (the code is decoded back to the pairing link by a test; no phone has scanned it yet).
- **Long conversations reopen faster, and replies stream with less load on the PC.** Opening a chat used to fetch its
  whole history from Hermes twice over (16.8 MB for a 300-message chat with screenshots); the bridge now reads only the
  rows the apps show, and a reopen reads one page. That chat reopens in 1.4 s instead of 2.2 s through the bridge, and
  while a reply runs the apps' check every 3 seconds no longer pulls the whole history each time. **Done** (same
  rendering verified on real threads; every open still pays about 0.4 s inside Hermes).
- **Lighter opens and lighter waiting.** A reopened chat no longer carries every tool's output: each loads when its
  fold opens (1.1 of the 1.2 MB the QLO chat used to send). While a reply runs on another device, the apps ask only
  "is it still running?" every 3 seconds and read the history once at the end. Android, Windows and iPhone/Mac.
  **Done** on Android (S21: tool output loaded on opening its fold, a running reply followed from another device);
  Windows unit-tested; Apple compiled in CI.
- **Stays connected.** A dropped stream reconnects and picks the reply back up, on every app. **Built** (logic
  unit-tested on each platform; not yet tried over a real Wi-Fi to LTE switch).

## Device checks

- **iPhone and Mac, checked against a live bridge.** Pairing by QR, attachments, Live Activity updates, generated
  cards, the terminal and reconnecting, on the current native build. Today that build is only compiled and unit-tested
  in CI.
- **Android, a pass over what is new.** Generated cards (placeholder, order, error line), the terminal, the
  translucent composer and the Reconnecting banner on a phone, plus a real network switch mid-reply.
- **A phone scanning the Windows pairing code,** on the same Wi-Fi and over Tailscale.
- **Windows, proven on a clean machine.** Installing from the release on a fresh PC, and the full end-to-end script
  on every change instead of by hand.
- **A real coding agent drawing a card** (not only the test agent), and a decision on whether the note that teaches
  the format should be switchable per agent.

## Next: easier to install and to reach

- **Automatic releases.** The [current release workflow](docs/RELEASE-CI.md) targets Windows MSIX,
  Android APK, iOS IPA and a static web ZIP. Store signing and device checks are separate.
  The original Mac app and widget-enabled Apple client retain their own CI.
- **Installers you don't have to trust by hand.** Signing with a trusted certificate, then winget and the Microsoft
  Store; signing + notarization for Mac; trusted signing for Windows.
- **iPhone through TestFlight and the App Store,** as a signed build, alongside the sideloadable one.
- **Mac app through TestFlight / App Store and direct distribution,** as a signed + notarized build, once CI and live
  checks are complete.
- **A signed Android release.** A debug APK already comes from CI.
- **Coding agents, further:** send files and images to them, an approval mode (ask / auto-accept edits / full access)
  per thread, choose a project and add agents from the app, import an agent's existing sessions, a diff view for edits.
- **Safe access away from home.** Step-by-step guides for Tailscale and tunnels, and secure (HTTPS) pairing links, so
  the access token never travels unencrypted.
- **Updates that install themselves** on Windows.

## Then: generated UI, further

- **Open a card on its own:** full screen on a phone, its own window on a desktop, and pin one beside the chat.
- **Cards that remember.** Extend the in-memory comparison behavior to other
  reviewed controls. Ordinary HTML cards still wait for a complete block.
- **More native results.** Extend the tool summaries to file diffs and structured plans.
- **A light theme through the same variables,** so every existing card follows it without being rewritten.
- **Save a card** as an image or a standalone page.
- **Say what a card loads.** Show which outside libraries a card asked for, and let a chat be set to "no network".

## Then: polish and depth

- **Long conversations on phones.** Check memory use, scrolling and reading position
  when loading earlier history and recovering a stream on a physical device.
- **Approvals that show their scope.** What the agent will read, write or run, the target path, and a second
  confirmation for destructive commands.
- **Replayable streams.** Numbered stream events, so a reconnect replays exactly what was missed instead of reloading
  the thread, and a coding agent's partial reply is visible from a second device.
- **Accessibility pass:** a screen-reader walkthrough, a high-contrast theme, keyboard-only use and text scaling.
- **Windows on ARM.**
- **A cleaner hand-off to Hermes.** Today Interfrange adds a private note to the first message of a chat. A proper way to
  tell Hermes which app it is in would remove it.
- **Retire the Expo web client** after checking the remaining shared card-document dependency.

## Later: ideas

- **Bots:** create, rename and configure them from the app; conversations between bots.
- **Scheduled jobs and skills:** create and edit them, not only list and pause.
- **Inline previews** for PDFs, images and spreadsheets, and a way to browse a session's files.
- **Voice:** speak to Hermes and have replies read aloud.
- **Linux** desktop app.
- **Multi-window** and a quick-ask hotkey from the tray.
- **More languages.**

## Project housekeeping

- Choosing an open-source licence (until one is added, all rights are reserved).
- Contribution guidelines beyond the notes in the README, once the first outside contributions arrive.
