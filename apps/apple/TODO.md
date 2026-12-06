# Native Interfrange checklist

- [x] Create shared SwiftUI macOS and iOS targets.
- [x] Pairing: manual entry, pairing links and iOS QR scanning; health and token verification; Keychain with a private fallback when entitlements are missing.
- [x] Sessions: search, paging, open history and attachment presentation.
- [x] Chat: streamed text, reasoning/tools, approvals, stop, steer and redirect, Markdown and errors.
- [x] Bots, coding agents and recent agent threads.
- [x] Model selection, slash commands, file imports and photo attachments.
- [x] Generated UI and HTML/SVG previews with restricted WebKit; sounds and settings.
- [x] FrangeKit automated protocol and transcript tests on Linux.
- [x] Use system navigation, sidebar search and model selection, with Dynamic Type sizing.
- [x] Add the iOS Live Activity widget and embed it in the unsigned IPA build.
- [ ] Build the current iOS (including FrangeWidgets) and macOS targets in Xcode; smoke-test pairing and native layout.
- [ ] Verify with a live bridge: streaming, resume, prompts, stop/steer/redirect, bots, agents, model changes, attachments, and interactive cards.
- [ ] Verify VoiceOver, Dynamic Type, Reduce Motion, camera, haptics, and sounds on device.
- [ ] Verify signed IPA installation with the widget retained; on an iPhone, check the Dynamic Island and Lock Screen for tool, approval, finish, error, and Stop states.
- [ ] Verify activity behavior when iOS suspends the app and the bridge run continues.
