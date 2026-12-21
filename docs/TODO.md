# To-do

Short-lived working list. Delete a line when it ships.

## Verify the four clients

Start with the [build instructions](../README.md#run-from-source). The
[shared UI](../apps/lynx/README.md) runs in the Android and iOS hosts.
`apps/apple` is the separate SwiftUI app with the widget extension.

- [ ] Confirm the [remote route](../apps/remote/README.md) on cellular with
      Tailscale off. Revoke during streaming and check the second phone.
- [ ] Change a comparison mid-reply on each client and reopen after a network
      cut. Record the fork and client builds, never the invitation or transcript.

- [ ] Stage the new Rust edge and Python gateway together during an idle window.
      Check create, open, refresh and read-only Rooms on all four clients.
- [ ] Check switching, rejection and reopening with the actual signed-in ACP
      agents across devices. Keep local fixture results separate from device results.
- [ ] Freebuff: keep the official CLI in charge of model selection and login.
      Check mobile navigation, disconnection and resuming the same terminal.
- [ ] Check the [packaged iOS app](../apps/ios/README.md) on macOS. After signing
      approval, verify the icon on the Home Screen and in Settings on an iPhone.
- [ ] Run the APK on a device and check QR pairing, attachments, terminal reconnect
      and returning to a conversation from the native workspace.
- [ ] Open a running thread on two clients. Interrupt the network, reconnect, and
      confirm a pending approval appears once and is resolved on both clients.
- [ ] Try the web pairing flow over trusted private HTTPS on a real phone.
- [ ] Verify the signed Windows package on a clean machine before distributing it.

## Done recently

- [x] Forward room creation at the edge, distinguish empty and failed directories
      and expose Rooms in the shared iOS and Android interface.
- [x] Read and switch session-advertised ACP models, including legacy agents.
- [x] Stage Freebuff's /model command without submitting or replacing a draft.
- [x] Add readable search, task and skill summaries in the shared phone UI, web and Windows.
- [x] Check long-thread reconnect and text/tool order with replay fixtures.
- [x] Build and test the landing page, guide and browser pairing as one static site.
- [x] Model menu: thinking levels, large-context variant, context caps, bot-profile writing.
- [x] Backend: `/api/bots/config` reads/writes `agent.reasoning_effort` + `model.context_length`;
      `/api/threads/model` takes `reasoning`; `/api/threads/reasoning`; `/api/providers` keeps
      `capabilities`. Live at `fd0534113c`.

## Verify before calling the model work shipped

- [ ] Install `app-debug.apk` on the phone (last build had no device attached) and check, on device:
      - bot screen → Change model → pick a model, a thinking level, and a 512K cap → Save → reopen.
      - chat model sheet → Thinking chips change the level; Context switch flips to the `-900k` id.
- [ ] Read the same bot back over `GET /api/bots/config` and confirm `reasoningEffort`/`contextLength`.
- [ ] Provider inheritance parity: a provider added at the root profile must appear in a bot's picker
      (`/api/providers?profile=<bot>`) with no per-bot edit — spot-check two bots.

## Known gaps (deliberate, not bugs)

- Chat-level context is Standard/Extended only. A fixed smaller window (e.g. 512K on a 1M model) is a
  profile setting, because `session.mutate model` does not carry `context_length` — only config does.
- A context cap is route-bound: it applies to the profile's configured default model. A chat that
  overrides the model uses that model's own window.