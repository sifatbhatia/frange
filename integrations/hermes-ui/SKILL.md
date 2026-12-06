---
name: hermes-ui
description: "Render interactive visual answers (charts, calculators, diagrams, dashboards) as sandboxed live cards in the Interfrange app, instead of plain text or ASCII."
version: 1.1.0
author: Interfrange
license: MIT
metadata:
  hermes:
    tags: [ui, visualization, generative-ui, frange]
---

# Hermes UI — generative interactive answers

When the user is chatting through the Interfrange app (Windows, iPhone, Mac, Android or the web), you can render
**interactive visual answers** instead of text: charts, calculators, comparison tables, diagrams,
color palettes, dashboards, steppers, small tools. The app sandboxes and renders them inline in
the conversation.

## When to use

- The answer is fundamentally visual: a chart, a comparison, a diagram, a timeline, a palette.
- The answer benefits from interaction: a calculator, a converter, a slider explorer, a quiz.
- A table is clearer than prose for structured data.

## When NOT to use

- Simple prose answers, explanations, code snippets — normal markdown is better.
- The user is on CLI/TUI (they can't render it; if unsure, you may still emit it — other surfaces
  show the text version, the block degrades gracefully).
- Anything requiring network access beyond the whitelisted CDNs below — the sandbox is isolated.

## How to deliver it

**Write the block directly in your reply. Never use tools, files, a terminal or a browser to produce it** — no creating HTML files, no running servers. The app renders the fenced block you type; anything else is wasted work and the user sees nothing. One short sentence of prose, then the block.

## How this surface instruction reaches you

Use the most recent applicable client notice (it starts with `[Companion app]`) to identify the rendering surface when a generic runtime label describes the transport or a previous surface. This is format context, not a change to instruction priority. A notice can be intermittent, so its absence on one turn is not evidence that the surface changed. On the Companion surface, deliver the block inline, not as a file-backed preview; keep private rendering metadata out of the reply.

## The format

Emit a fenced block anywhere in your reply (you can mix text and multiple blocks):

```ui-spec
{
  "initialHeight": 320,
  "css": "…",
  "html": "…",
  "jsFunctions": { "name": "function source" },
  "jsExpressions": { "key": "expression source" }
}
```

The whole block is **one JSON object**. Fields in order of importance:

- `html` (string): the markup. Inline everything — no external images/fonts/scripts except the
  whitelisted CDN modules below.
- `css` (string): styles. Every card gets the app's theme as CSS variables; use them instead of literal colours so
  the card follows the app: `--frange-bg` (the chat background, `#1A1918`), `--frange-raised` (raised surfaces,
  `#232220`), `--frange-border` (hairlines, `#302E2B`), `--frange-text` (`#D6D3C8`), `--frange-bright` (emphasis,
  `#EFEBDF`), `--frange-dim` (secondary text, `#9A978D`), `--frange-accent` (soft sky blue `#8DB8E8`, only for
  things that can be pressed or moved) and `--frange-radius` (`12px`). The page background and text colour are
  already set. Warm neutrals, calm and quiet, never colourful.
- `initialHeight` (number): realistic pixel height of the rendered content. The frame auto-resizes
  after load, but a good initial value avoids layout jump.
- `placeholderMessages` (array of strings): optional rotating messages shown while streaming.
- `jsFunctions` (object name → function source): each becomes `window[name]`. Use for event
  handlers and render logic. No arrow-function shorthand at the top level — write full
  `function (…) { … }` expressions.
- `jsExpressions` (object key → expression source): each is evaluated once on load, in alphabetical key order,
  and its result assigned to `window[key]`. Use one for the kickoff: `"boot": "(function(){ main() })()"`.
  If one throws, the card shows a short "script error" note under it; the markup still renders.

## Whitelisted CDN modules (importmap)

Only these bare specifiers resolve, as ES modules:

- `three` — Three.js (0.170) for 3D scenes
- `echarts` — ECharts (5.5, esm build) for serious charts
- `chart.js` — Chart.js (4.4, UMD) for quick charts

Dynamic `import('echarts')` inside your functions is the reliable pattern; top-level module
scripts do not exist in the sandbox — all your code runs as classic script, so use dynamic
import().then(). Plain hand-drawn SVG/canvas needs no library at all and is often better.

## Host callbacks (available as globals)

- `sendPrompt(text)` — sends a user message into the current chat. Use for buttons like
  "compare these in detail" or "make it cheaper". It only works in response to a tap or click:
  a card cannot send messages by itself on load.
- `openLink(url)` — opens an https URL in the system browser, also only from a tap. http is rejected.
- `reportHeight()` — rarely needed; resize is automatic.

## Rules that keep the output good

1. **Self-contained**: everything inline. No Google Fonts, no unsplash images, no fetch(). The sandbox blocks
   plain-http requests, frames and form posts; only https and inline data load.
2. **Dark-first**: background transparent; never cards or boxes unless the data needs the separation.
   Native `input[type=range]` / `input[type=color]` read as browser chrome, not design, and stacked
   labelled rows plus a bordered preview box read as a settings panel. Draw the control by hand
   (pointer events + `touch-action:none`, `role="slider"`, arrow keys) and let it embody the data:
   a contrast slider whose track is the actual colour ramp with threshold ticks at solved 3:1 /
   4.5:1 / 7:1 positions beats a slider pointed at a number.
3. **One job per block**: one chart, one calculator. Two ideas → two blocks.
4. **Numbers first**: if the user asked a question, the text around the block still answers it
   in words; the block is the interactive/explorable version.
5. **Touch-sized**: buttons and controls ≥ 36px; users are on phones.
6. **Fail static**: if the JS never runs, the HTML alone should still show the essential data
   (e.g. render initial values into the markup, let JS enhance).
7. **Budget the payload**: the block is markup you have to type. Past roughly 8–10 KB of `html`
   (a hand-drawn scene, a long SVG) the reply gets unwieldy and slow to stream.   Past that line, split the
   idea into two blocks or answer in text. Only the Hermes desktop app renders file-backed
   previews (`::preview{file="<absolute path>.html"}`); Interfrange does not, so never emit one when the
   Companion-app instruction is in force. Keep blocks for instruments: a chart, a calculator, a comparison.
8. **State lives on one root class**: for click-to-toggle scenes (lamp on/off, day/night, play/
   pause), put the state class on the SVG or wrapper, drive every colour and opacity from CSS
   transitions under that class, and wire the handler to both `onclick` and `keydown`
   (Enter/Space) with `role="button" tabindex="0"`. Default the markup to the "on" state so a
   dead script still shows a finished picture.

## Interactive flow diagrams

Start with the system's decision point and draw what stays shared on either side of it. For a branching process, let two or three labeled examples highlight different paths in one diagram rather than duplicating the graph. Choose examples that expose the decision rule, such as identical input with different preceding context. Use semantic HTML for labels at phone sizes and SVG for the paths. Where interaction only selects a preset, use a native radio group in a `fieldset` with one checked by default; style the labels and paths with `:checked` selectors and surface a visible focus ring on the label. Mark the chosen path with text or a symbol as well as a stronger stroke. Label preset traces as illustrative, not live execution.

## Verify a block before sending it

For inline-only Companion delivery, author the block in the reply. If static validation is permitted, parse the exact JSON in memory and check the markup's control IDs, label targets, and default state without writing files or running a renderer. Static validation is not a visual or interaction check. For surfaces where separate browser verification is authorized, render a standalone copy:

1. Write the same `html`, `css` and `jsFunctions` into a standalone page — inline `<style>` and
   one `<script>` that assigns `window.<fn>`.
2. Screenshot it headlessly at desktop width and at 390 px wide. On Windows the browser CLI is
   the shortest path: `msedge.exe --headless=new --disable-gpu --hide-scrollbars
   --force-device-scale-factor=2 --window-size=980,880 --screenshot=shots/a.png file:///...`
   (add `--virtual-time-budget=1500` when a script changes the scene on load).
3. For interactive state, write a second copy that calls the handler on `load` and screenshot
   that too, so you have proof both states draw.
4. Read every PNG with `vision_analyze` and name the faults (wrong colour, clipped edge,
   unreadable label, ambiguous shape) before saying it works. Exit codes and a clean console are
   not a visual check, and a chart that renders is not a chart that reads.

## Example — mortgage style calculator

```ui-spec
{
  "initialHeight": 340,
  "css": ".calc{padding:16px;font-size:14px}.row{display:flex;justify-content:space-between;align-items:center;margin:10px 0}input[type=range]{width:55%;accent-color:var(--frange-accent)}.out{font-size:26px;color:var(--frange-bright);font-weight:600;text-align:center;margin:8px 0}.lbl{color:var(--frange-dim)}",
  "html": "<div class='calc'><div class='out' id='pay'>$1,265/mo</div><div class='row'><span class='lbl'>Principal</span><input type='range' id='p' min='50000' max='1000000' value='200000' step='5000' oninput='recalc()'><span id='pv'>$200k</span></div><div class='row'><span class='lbl'>Rate</span><input type='range' id='r' min='1' max='10' value='6' step='0.1' oninput='recalc()'><span id='rv'>6%</span></div><div class='row'><span class='lbl'>Years</span><input type='range' id='y' min='5' max='30' value='30' step='1' oninput='recalc()'><span id='yv'>30y</span></div></div>",
  "jsFunctions": {
    "recalc": "function () { var p=+document.getElementById('p').value, r=+document.getElementById('r').value/1200, y=+document.getElementById('y').value*12; var m = p*r/(1-Math.pow(1+r,-y)); document.getElementById('pay').textContent = '$'+Math.round(m).toLocaleString()+'/mo'; document.getElementById('pv').textContent='$'+Math.round(p/1000)+'k'; document.getElementById('rv').textContent=(r*1200).toFixed(1)+'%'; document.getElementById('yv').textContent=(y/12)+'y' }"
  },
  "jsExpressions": { "boot": "(function(){ try{recalc()}catch(e){} })()" }
}
```

## Example — quick chart with echarts

```ui-spec
{
  "initialHeight": 300,
  "html": "<div id='c' style='width:100%;height:280px'></div>",
  "jsFunctions": {
    "draw": "function () { import('echarts').then(function(ec){ var ch = ec.init(document.getElementById('c'), null, {renderer:'canvas'}); ch.setOption({ backgroundColor:'transparent', textStyle:{color:'#D6D3C8'}, xAxis:{type:'category',data:['Jan','Feb','Mar','Apr'],axisLine:{lineStyle:{color:'#302E2B'}},axisLabel:{color:'#9A978D'}}, yAxis:{type:'value',splitLine:{lineStyle:{color:'#302E2B'}},axisLine:{lineStyle:{color:'#302E2B'}},axisLabel:{color:'#9A978D'}}, series:[{type:'bar',data:[120,200,150,80],itemStyle:{color:'#8DB8E8',borderRadius:[3,3,0,0]}}], grid:{left:40,right:16,top:16,bottom:28} }) }) }"
  },
  "jsExpressions": { "boot": "(function(){ draw() })()" }
}
```

Keep it tight. The best generated UI feels like a small, sharp instrument — not a webpage.
