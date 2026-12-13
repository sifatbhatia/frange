# Interfrange UI (Lynx)

The app's UI, written once in ReactLynx. Each native shell (`apps/ios`, the Android shell, later
Windows) loads `main.lynx.bundle` and passes a route in; none of them own the conversation UI.

## Commands

```bash
npm install
npm run dev        # dev server, prints a bundle URL / QR for Lynx Explorer
npm run build      # dist/main.lynx.bundle  (what the shells embed)
npm run typecheck  # tsc --noEmit
```

Verified on this machine: `typecheck` passes, `build` emits a ~113 KB `main.lynx.bundle`. It has
**not** been run inside Lynx Explorer yet — that is the next step, and it is why the spike screen
exists.

## Toolchain note

This is **Rsbuild + `@lynx-js/react-rsbuild-plugin`**, not the `create-rspeedy` CLI. That is the
combination Lynx's own React example uses, and the plugin's peer ranges are pinned to it. Versions
are exact:

| Package | Version |
|---|---|
| `@lynx-js/react` | 0.130.0 |
| `@lynx-js/react-rsbuild-plugin` | 0.22.7 |
| `@rsbuild/core` | 2.3.10 |

`apps/lynx` is deliberately **not** a pnpm workspace member: like `apps/mobile`, it keeps its own
npm lockfile so the root install stays untouched.

## M0 spike — what `src/App.tsx` is

One screen that answers the only question that could invalidate the whole plan: *can Lynx reach the
bridge the way the native clients do?* It probes, and reports exactly what happened:

1. **Runtime** — do `fetch`, `EventSource` and `TextCodecHelper` exist here?
2. **Health** — `GET /health` with no auth: can we reach the bridge at all?
3. **Authenticated REST** — a bearer token on `GET /api/fusion/status`: do headers survive?
4. **Streaming body** — `response.body.getReader()` on the event stream with the bearer token.
   A missing reader means the host has not enabled `enableFetchAPIStandardStreaming`; that is a
   page-config setting in the shell, not a transport failure.
5. **EventSource** — `GET /api/frange/events?token=…`, because a browser-style SSE client cannot
   set headers.

To run it: set `BRIDGE` to the PC's LAN or Tailscale address and paste the pairing token from
`~/.hermes-companion/bridge.json` into `TOKEN`, then open the bundle in Lynx Explorer.

### What the result decides

- **4 passes, 5 fails** → authorised streaming works, and the event stream should be read through
  `fetch` + a body reader. No bridge change; the shell enables streaming in its page config.
- **5 passes** → EventSource is enough, but the bridge must accept a token in the query
  (`/api/frange/events?token=…`), which it does not today. That is a real change with a real cost:
  URLs land in logs, so it would need a short-lived ticket rather than the long-lived pairing token.
- **Both fail** → the stream has to cross the bridge boundary through a native module. That changes
  the packaging answer, not just the transport one.

## Next

- Run the spike in Explorer and record the outcome here.
- Then port `ModelChoice`/`ReasoningEffort` (already pure and unit-tested in Kotlin) as the first
  honest vertical slice — small, and it proves the app's data flow end to end.