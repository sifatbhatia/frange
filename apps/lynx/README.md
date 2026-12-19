# Interfrange UI (Lynx)

The iOS and Android hosts load one ReactLynx conversation UI. Windows stays native WinUI 3.
The separate browser client shares protocol and transcript logic, not the mobile renderer.

## Commands

```bash
npm ci
npm run dev        # dev server, prints a bundle URL / QR for Lynx Explorer
npm run build      # dist/main.lynx.bundle  (what the shells embed)
npm run typecheck  # tsc --noEmit
npm test           # Vitest, including stream order, Stop and recovery
```

Build before packaging either phone app. Android Gradle embeds the result as `assets/main.lynx`;
iOS stages `Resources/main.lynx.bundle` before XcodeGen. See [Android](../android/README.md)
and [iOS](../ios/README.md). TypeScript checks do not exercise native hosts.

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

## Streaming and pairing

Pair through the app. Do not put a token in source, logs or event-stream URLs. The bundle
enables `enableFetchAPIStandardStreaming` for authenticated `fetch` reads. A runtime without
a readable response body displays the reply at completion rather than token by token.

`src/ui/turn-stream.ts` displays the first text immediately and batches later chunks,
flushing before tool calls. `src/ui/recovery.ts` watches accepted runs after a dropped
stream; it never resends. Switching threads cancels the local reader, not the remote run.