# Native Frange checklist

- [x] Create shared SwiftUI macOS and iOS targets.
- [x] Pairing: manual entry, pairing links and iOS QR scanning; health and token verification; Keychain with a private fallback when entitlements are missing.
- [x] Sessions: search, paging, open history and attachment presentation.
- [x] Chat: streamed text, reasoning/tools, approvals, stop, steer and redirect, Markdown and errors.
- [x] Bots, coding agents and recent agent threads.
- [x] Model selection, slash commands, file imports and photo attachments.
- [x] Generated UI and HTML/SVG previews with restricted WebKit; sounds and settings.
- [x] FrangeKit automated protocol and transcript tests on Linux.
- [ ] Build both Xcode targets and smoke-test pairing and Explore demo in the iOS simulator and on macOS.
- [ ] Verify with a live bridge: streaming, resume, prompts, stop/steer/redirect, bots, agents, model changes, attachments, and interactive cards.
- [ ] Verify VoiceOver, Dynamic Type, Reduce Motion, camera, haptics, and sounds on device.
- [ ] Unsigned IPA built for on-device signing; verify installation and live Windows bridge.

Live Hermes verification requires booting Windows and running the bridge; the macOS and Windows environments cannot run simultaneously on this laptop.

- [x] Add temporary offline demo conversations, bots, agents, model choices, approvals and simulated responses.
