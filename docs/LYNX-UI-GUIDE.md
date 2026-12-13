# Interfrange UI guide for ReactLynx

Working reference for the Lynx UI hosted by Interfrange (SwiftUI `LynxView` on iOS; Android host in progress). Lynx elements are not DOM nodes. Treat this as a native-rendered UI with React-like authoring, two JS threads, and host-provided services—not as a web page.

## 1. Five rules that break builds if ignored

| Rule | Do this |
|---|---|
| Text belongs in `<text>`. | Wrap every visible string, including labels and button text, in `<text>`. Nest `<text>` for inline text. |
| There is no DOM. | Do not use `window`, `document`, `document.querySelector`, or DOM element types. Use Lynx APIs, refs, and elements. |
| Scroll with Lynx elements. | Use `<scroll-view scroll-y>` / `scroll-x`, or `<list>` for virtualized data. `overflow: scroll` is unsupported. |
| Background-only work stays background-only. | Native modules, `fetch`, timers, and other background APIs must run in effects, event handlers, or a function marked `'background only'`—never in render or component top-level code. |
| No `useLayoutEffect`. | Lifecycle hooks are asynchronous on the background thread. Use `main-thread:bindlayoutchange` when layout timing matters. |

Sources: [Lynx mental model](https://lynxjs.org/llms.txt), [ReactLynx best practices](https://lynxjs.org/react/best-practices.md), [lifecycle](https://lynxjs.org/react/lifecycle.md).

## 2. Threading model in practice

| Where | Responsibility | Typical code |
|---|---|---|
| Main thread | First-frame UI, layout/rendering, and explicitly marked main-thread scripts. Keep interaction work small and synchronous. | `'main thread'` handlers, direct style updates through `MainThread.Element`. |
| Background thread | ReactLynx scheduling, lifecycle/effects, ordinary event handlers, fetch and native module work. | `useEffect`, API calls, stateful business logic. |

Most ordinary ReactLynx code does **not** mean “browser main thread.” Event handlers normally execute on the background thread. Use a main-thread script only where a round trip is visibly harmful (for example scroll-linked transforms or gesture feedback).

```tsx
import { useMainThreadRef } from '@lynx-js/react';

function Transcript() {
  const header = useMainThreadRef<MainThread.Element>();
  function onScroll(event: MainThread.IScrollEvent) {
    'main thread';
    header.current?.setStyleProperty(
      'transform',
      `translateY(${event.detail.scrollTop}px)`,
    );
  }
  return (
    <view>
      <view main-thread:ref={header} />
      <scroll-view scroll-y main-thread:global-bindscroll={onScroll}>
        {/* transcript rows */}
      </scroll-view>
    </view>
  );
}
```

This is the right shape for a scroll-linked visual response: the scroll event and direct style mutation stay on the main thread. Keep the handler self-contained; do not set React state on every scroll tick.

```tsx
// Anti-pattern: background round-trip + React rerender for every scroll event.
function onScroll(event) {
  setScrollTop(event.detail.scrollTop);
}
<scroll-view global-bindscroll={onScroll}>
  <view style={{ transform: `translateY(${scrollTop}px)` }} />
</scroll-view>
```

Main-thread rules:

- Prefix the element event with `main-thread:` (for example `main-thread:bindtap`, `main-thread:global-bindscroll`); put `'main thread'` as the function's first statement.
- Use `useMainThreadRef()` and `main-thread:ref` for node access/state that is used by main-thread scripts. `MainThread.Element` operations are synchronous.
- Main-thread captured values are snapshotted through JSON serialization: captures must be JSON-serializable and cannot be modified from the script. Do not capture callbacks or class instances.
- For explicit asynchronous thread crossings use `runOnMainThread` / `runOnBackground`; arguments must be JSON-serializable. Do not directly call a function defined for the other thread.
- Any non-component function that uses native/background-only APIs should begin with `'background only'`; this is especially important through custom hooks or passed-through callbacks.
- Hoist truly static JSX outside components when it is not compiler-hoisted; large static SVG is a useful case.

Sources: [best practices](https://lynxjs.org/react/best-practices.md), [Lynx mental model](https://lynxjs.org/llms.txt), [main-thread scripts](https://lynxjs.org/react/main-thread-script.md).

## 3. Elements and layout

| Element | Use |
|---|---|
| `view` | General container; not a text container. |
| `text` | Text and inline text composition. |
| `image` | Image content. |
| `scroll-view` | Bounded horizontal/vertical scrolling. |
| `list` | Large or virtualized lists; rows are created/reused on demand. |
| `input`, `textarea` | Native text entry primitives. |
| `svg` | SVG element; docs describe `content` markup or `src` URL. |
| `overlay` | Overlay layer. |
| `refresh` | Refresh interaction. |
| `page` | Page/root-level container. |

These are common built-ins, not necessarily the complete set; consult the element reference for platform-specific details.

| `display` | Choose it for |
|---|---|
| `linear` | Simple sequential layout; vertical main axis by default. Use `linear-direction` / `linear-weight` for distribution. |
| `flex` | Flexible row/column layouts and adapting children to available space. |
| `grid` | Two-dimensional rows/columns. |
| `relative` | Sibling/parent-relative positioning; mobile-oriented. |

Layout notes: elements are block-like by default; `rpx` adapts dimensions to screen size; `box-sizing` defaults to `border-box`; margins do not collapse. `position: absolute` positions within layout; `fixed` nodes are promoted directly under the root. Use `fixed` sparingly and verify stacking/host safe areas on device.

Sources: [Lynx mental model](https://lynxjs.org/llms.txt), [elements](https://lynxjs.org/guide/ui/elements-components.md), [layout](https://lynxjs.org/guide/ui/layout/index.md), [scrolling](https://lynxjs.org/guide/ui/scrolling.md), [list lifecycle](https://lynxjs.org/react/lifecycle.md).

## 4. Styling and theming

- CSS variables (`--token`) and class-based theme switching are supported. Prefer semantic tokens for chat surfaces, text, borders, and status colors.
- Normal CSS properties do **not** inherit by default. Opt in with `pluginReactLynx({ enableCSSInheritance: true })`, or selectively configure `customCSSInheritanceList`. Logical direction properties also depend on inheritance being enabled.
- Lynx adds mobile-oriented `-x-` CSS properties (for example `-x-auto-font-size`); use only documented properties.
- `@font-face` is supported by the styling system, but the **host must implement font loading**. A CSS declaration alone does not guarantee fonts load in SwiftUI or Android embedding.

Sources: [Lynx mental model](https://lynxjs.org/llms.txt), [theming](https://lynxjs.org/guide/styling/custom-theming.md), [CSS variables](https://lynxjs.org/api/css/properties/css-variable.md), [styling](https://lynxjs.org/guide/ui/styling.md).

## 5. Liquid Glass: available inside the Lynx page on iOS

**Real Apple Liquid Glass is available inside a Lynx page on iOS. Glass surfaces do not have to be native-only.** `<blur-view>` supports `blur-effect="light|extra-light|dark|glass|glass-container"` on iOS 4.0+; `glass-style="clear|regular"`, `glass-tint-color`, and `glass-interactive` configure the material. `spacing` controls how close elements must be before they merge. `glass-container` combines multiple glass elements.

On Android, `android-capture-target` selects the view to capture; its target must have `flatten={false}`. `flatten={false}` may also be needed on the blur-view's containing/capture layers. The blur source is only the overlap with the target. The docs do **not** describe Liquid Glass refraction on Android. Web uses CSS `backdrop-filter`: native presets, Liquid Glass, and Android capture controls are unsupported there.

Floating composer capsule:

```tsx
<view className="composer-glass-target" id="composer-backdrop" flatten={false}>
  <view className="composer-glass-wrap" flatten={false}>
    <blur-view
      android-capture-target="composer-backdrop"
      blur-effect="glass"
      glass-style="regular"
      glass-tint-color="rgba(245, 247, 255, 0.22)"
      glass-interactive="true"
      style="border-radius:999px; overflow:hidden;"
    >
      <view className="composer-row">
        <input className="composer-input" placeholder="Message your agent" />
        <view className="send-button" bindtap={sendMessage}>
          <text>Send</text>
        </view>
      </view>
    </blur-view>
  </view>
</view>
```

Several elements merging in one glass container:

```tsx
<view id="glass-scene" className="glass-scene" flatten={false}>
  <view className="glass-group" flatten={false}>
    <blur-view
      android-capture-target="glass-scene"
      blur-effect="glass-container"
      glass-style="clear"
      spacing={18}
      style="border-radius:28px;"
    >
      <view className="glass-chip"><text>Hermes</text></view>
      <view className="glass-chip"><text>Connected</text></view>
      <view className="glass-chip"><text>3 tools</text></view>
    </blur-view>
  </view>
</view>
```

These examples show the documented attributes; validate exact layout and capture behavior on both hosts. Use glass for floating controls, compact status/chip groups, or overlays where underlying content should remain perceptible. Use a flat opaque surface for long transcript regions and dense text. **Never put glass under body text**: legibility must not depend on whatever happens to be behind the text.

Source: [`<blur-view>`](https://lynxjs.org/api/elements/built-in/blur-view.md).

## 6. Components

`@lynx-js/lynx-ui` is the official headless ReactLynx component library. For the full library configure:

```ts
pluginReactLynx({ enableNewGesture: true })
```

The full package requires Lynx Engine **>= 3.2** and supports iOS and Android. Individual component packages are an alternative when compatibility constraints require narrower dependencies.

Interfrange fit:

| Component | Use |
|---|---|
| `List` | Transcript/history rows; virtualized long content. |
| `Input` / `TextArea` | Composer entry. `Input` supports controlled/uncontrolled use; keyboard avoidance is via `KeyboardAwareRoot`, `KeyboardAwareResponder`, and `KeyboardAwareTrigger`. |
| `Sheet` | Model picker or contextual selection; supports snap points, drag, backdrop dismissal, controlled and imperative usage. |
| `Switch` | Boolean settings. |
| `Dialog` | Confirmations and modal decisions. |
| `SwipeAction` | Row actions revealed by swipe. |
| `FeedList` | High-performance feed with pull-to-refresh support. |

Use the component's actual documented API rather than assuming web/React Native prop parity. `List` examples use `list-item` children with stable keys; `Sheet` is composed from `SheetRoot`, `SheetView`, `SheetBackdrop`, and `SheetContent`.

Sources: [lynx-ui introduction](https://lynxjs.org/ui/introduction.md), [Input](https://lynxjs.org/ui/components/input.md), [List](https://lynxjs.org/ui/components/list.md), [Sheet](https://lynxjs.org/ui/components/sheet.md), [component index](https://lynxjs.org/llms.txt).

## 7. Data and events

### HTTP and streaming

Lynx `fetch` is available on the background thread, subject to the host's HTTP service. Auth headers can be supplied in the ordinary request options:

```ts
const response = await fetch(`${bridgeUrl}/api/threads/open`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  },
  body: JSON.stringify({ threadId }),
});
```

Catch errors. For streaming, the networking guide describes `response.body.getReader()` and decoding chunks with `TextCodecHelper.decode`; it calls this experimental and says to enable the page's `enableFetchAPIStandardStreaming = true` config. The mental-model summary also names `lynxExtension.useStreaming`; check the exact host/page configuration supported by the engine version being shipped. PrimJS does not provide `TextEncoder` / `TextDecoder`; use `TextCodecHelper.encode/decode`.

`lynx.EventSource` is documented for SSE. **Custom-header support / the EventSource no-headers limitation is not documented here.** For bearer-authenticated bridge SSE, use streaming `fetch` if headers are required, unless the host's tested EventSource implementation establishes otherwise.

### Interfrange bridge event names

The upstream Lynx pages do not define Interfrange's AG-UI contract. The bridge contract used by this app emits:

`RUN_STARTED`, `RUN_FINISHED`, `REASONING_MESSAGE_START`, reasoning/text message deltas and completion, tool-call lifecycle events, and `ACTIVITY_SNAPSHOT` for generated UI cards. Treat payloads and ordering as the bridge contract, not as a Lynx API; consult the bridge implementation/contract before changing event handling.

### Host-provided route/init data

The host supplies initial data when it loads a template; ReactLynx reads it with `useInitData`. For Interfrange, pass the route/session context from the iOS or Android host as init data rather than reaching for browser globals. Exact route object shape is app-defined; **not documented here**.

Sources: [networking](https://lynxjs.org/guide/interaction/networking.md), [Lynx mental model](https://lynxjs.org/llms.txt), [host data](https://lynxjs.org/guide/use-data-from-host-platform.md). Storage page fetched but returned no substantive content; see [storage](https://lynxjs.org/guide/interaction/storage.md).

## 8. Agent-generated UI

Lynx offers two native ReactLynx rendering directions:

| Option | Model | Fit |
|---|---|---|
| A2UI (`@lynx-js/genui/a2ui`) | Agent sends schema-constrained protocol messages; the app defines a catalog of allowed components/actions; renderer maps validated messages into Lynx-native UI. | Strong control over component vocabulary, native look, and app design-system reuse. |
| OpenUI (`@lynx-js/genui/openui`) | Agent streams OpenUI Lang expressions; app owns a Library of registered components and separately gates tools/actions. Renderer incrementally parses and renders recognized expressions. | Streaming generated surfaces within a controlled component library. |

Interfrange currently emits OpenUI-style `ui-spec` cards, **not the upstream OpenUI Lang format**: fenced specs carry `html`, `css`, `jsFunctions`, and `jsExpressions`. The current bridge/client card contract applies strict CSP, `--frange-*` theme variables, and a constrained host API. The existing card renderer is a sandboxed document, not a native ReactLynx tree.

**Open architecture question:** keep the sandboxed-document card approach (which needs a webview-capable element/host integration) or migrate card generation to a native A2UI catalog. A2UI would constrain output to app-owned native components; keeping the current route preserves the existing HTML/CSS card contract. The supplied Lynx docs do not document an Interfrange-specific webview element or this migration.

Sources: [A2UI](https://lynxjs.org/react/genui/a2ui.md), [OpenUI](https://lynxjs.org/react/genui/openui.md). Interfrange card/event details are app-specific, not specified by those upstream pages.

## 9. Done checklist

- [ ] Build the Lynx bundle with the workspace's configured build script; run the root `pnpm typecheck`. Exact Lynx package scripts are **not documented by the upstream pages**; verify them in the app package before running.
- [ ] Confirm `engineVersion` / bundle target matches the Lynx engine embedded by each host. Bundle/engine mismatch is a compatibility failure, not just a cosmetic warning.
- [ ] Check both runtimes' syntax constraints: main-thread scripts support ES2019; background runtime supports ES2015. Ensure the bundler transpiles background code appropriately.
- [ ] No `window`/`document`, bare text children, `overflow: scroll`, `useLayoutEffect`, or native/background APIs called from render.
- [ ] Exercise on a real iPhone in the SwiftUI LynxView and a real Android device: keyboard appearance/dismissal with composer focused, safe-area placement, scroll-to-latest and long transcript virtualization, tool/approval events, reconnect/stream cancellation, auth failures, and glass capture/legibility.
- [ ] Test glass over representative moving/dense content on iOS; test Android capture target and `flatten={false}`; verify web fallback only if web is a supported target.
- [ ] Verify host HTTP service and streaming config; do not assume browser `TextEncoder`/`TextDecoder`.
- [ ] Confirm fonts are actually loaded by the native host.

Sources: [compatibility / engine coupling](https://lynxjs.org/guide/compatibility.md), [Lynx mental model](https://lynxjs.org/llms.txt), [networking](https://lynxjs.org/guide/interaction/networking.md), [blur-view](https://lynxjs.org/api/elements/built-in/blur-view.md).
