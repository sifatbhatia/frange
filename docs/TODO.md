# To-do

Short-lived working list. Delete a line when it ships.

## iOS, first slice (branch `experimental-ui`)

- [x] `apps/ios`: native SwiftUI shell that owns Liquid Glass chrome (`glassEffect`, capsule status)
      around a `LynxView`. Scaffold only — written on Windows, so nothing is compiled yet.
- [ ] `apps/lynx`: Rspeedy project + the M0 spike (EventSource + token question). Nothing renders
      until this exists.
- [ ] Delete the SwiftUI iOS target from `apps/apple` (project.pbxproj + apple.yml). Needs a build
      to verify; cannot be done blind from Windows without turning Apple CI red.

## Next: Lynx rewrite (branch `experimental-ui`)

Decision: the next UI is a **Lynx (ReactLynx) app**, built on that branch, not a second Compose shell.
The Compose app on `master` stays as the reference implementation for behaviour.

Quick start (verified against lynxjs.org, Lynx 4.2):

- Node 20.19+ (22.12 also supported).
- `npm create rspeedy@latest` → Rspeedy (Rspack) project, entry `src/App.tsx`; `npm run dev` prints a
  QR code / bundle URL.
- Preview with **Lynx Explorer** (Android APK or iOS simulator) — no native toolchain needed.
- Production means either embedding a `LynxView` in the native app or building on a Lynx app
  framework; decide that before writing much UI.
- Debug with the Lynx DevTool desktop app.

Open questions for the rewrite:

- [ ] Which shell? Reuse the removed Experimental UI's shape (Chats / Bots / Automations tabs) or
      start from the Classic sidebar?
- [ ] Transport: the bridge is plain HTTP + SSE with a bearer token, so a `fetch`/EventSource client in
      Lynx should work — confirm SSE and streaming text against a real bridge early.
- [ ] The two non-negotiables to port first: the transcript (tool/prompt folding, reasoning rows) and
      the model menu (thinking level, `-900k` variant, context cap).
- [ ] Terminal (xterm) and the generated-UI card WebView have no Lynx equivalent yet — decide whether
      to drop them, iframe them, or keep a native escape hatch.

## Done recently

- [x] Experimental UI removed from `master`; preserved intact on branch `experimental-ui`
      (commit `3ec45ce`). Nothing to recover: check out that branch to see the old shell.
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