# Interfrange roadmap

Where Interfrange is heading. These are priorities, not promises: there are no dates, and the order can change as people
use it. If something here matters to you, or something is missing, [open an issue](../../issues) and say so.

**The principles stay the same.** A calm interface. Native on every platform: WinUI 3 on Windows, SwiftUI on iPhone
and Mac, Jetpack Compose on Android. Your conversations and files stay on your own machines (Interfrange talks to your
Hermes and your coding agents, not to a service of ours). And the [status table](README.md#status) stays honest about
what has been exercised and what has only been built.

How to read the marks: **Done** = shipped and exercised. **Built** = shipped, compiles and passes its tests, not yet
exercised on a real device. Everything else is not started.

## Just shipped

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

## Getting to a solid 1.0

What stands between today and calling it 1.0 is verification on real devices, not features.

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

- **Automatic releases.** **Done** (`.github/workflows/release.yml`, first full ship v1.1.25): every tagged version
  ships with its Windows installer, Mac app, Android APK and iPhone build attached, built and tested by CI. Mac and iPhone releases also include the required embedded widget/signing artifacts
  where applicable. Windows and Android artifacts must not displace existing checks; signed releases are separate from
  local debug/unsigned builds.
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
- **Cards that remember.** A card keeps its state when it scrolls out of view and when the thread is reopened;
  today it starts again.
- **Cards that fill in as they are written,** instead of a placeholder until the block ends.
- **Native pieces for common results.** File diffs, search results, plans and to-do lists drawn with each platform's
  own controls rather than as a web card.
- **A light theme through the same variables,** so every existing card follows it without being rewritten.
- **Save a card** as an image or a standalone page.
- **Say what a card loads.** Show which outside libraries a card asked for, and let a chat be set to "no network".

## Then: polish and depth

- **Long conversations open whole and fast,** however many messages they hold (the list is capped at the last 200
  items today).
- **Approvals that show their scope.** What the agent will read, write or run, the target path, and a second
  confirmation for destructive commands.
- **Replayable streams.** Numbered stream events, so a reconnect replays exactly what was missed instead of reloading
  the thread, and a coding agent's partial reply is visible from a second device.
- **Accessibility pass:** a screen-reader walkthrough, a high-contrast theme, keyboard-only use and text scaling.
- **Windows on ARM.**
- **A cleaner hand-off to Hermes.** Today Interfrange adds a private note to the first message of a chat. A proper way to
  tell Hermes which app it is in would remove it.
- **Retire or keep the Expo web client.** It is the browser path today; the native apps have passed it everywhere else.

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
