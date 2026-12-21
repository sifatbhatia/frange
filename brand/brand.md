# Interfrange brand guidelines

This file is the machine-readable version of the Interfrange brand. Rules marked **fixed** are not
negotiable. Rules marked **flexible** can bend when the situation needs it. If neither covers what
you are making, ask first — do not guess.

Interfrange is one native app for Hermes Agent and your coding agents — OpenCode, Devin, Cursor,
Claude Code, Codex and more — talking to a private bridge that runs on your own PC. In optics, the
interfrange is the distance between two bright fringes in an interference pattern: the space where
two waves meet. That is what the app is — the place where you and your agents meet.

## Values (fixed)

- **Calm.** Hairlines instead of boxes, one soft accent, and motion only when something is working.
- **Text first.** One chat column. The words lead and the interface steps back.
- **Private.** Sessions, files and tokens stay on your own PC, behind a bridge you run.
- **Honest.** We say what is tested and what is not. Status is never hidden.

Aim: one calm place for every agent — one chat, one column, on every surface.
Vision: software that stays out of the way — text first, private by default, owned by the person
using it.

## Color (fixed)

Warm ink on charcoal, with one soft sky-blue accent for things you can press. Neutrals carry the
interface, sky marks what is interactive, and the red is for errors only. Never add a second accent.
Most of any screen is charcoal and text.

| Name | Hex | Role |
| --- | --- | --- |
| Charcoal | #1A1918 | The main surface |
| Text bright | #EFEBDF | Brightest text on dark; the paper of print |
| Sky | #8DB8E8 | The one accent: pressable things, the prompt marker |
| Canvas | #121110 | Behind everything |
| Sidebar | #161514 | The sidebar surface |
| Raised | #232220 | Raised surfaces |
| Border | #302E2B | Hairlines |
| Border strong | #413F3A | Hairlines that need more presence |
| Text | #D6D3C8 | Reading text on dark |
| Text dim | #9A978D | Secondary text |
| Text faint | #6E6C65 | Hints and placeholders; large text only |
| Sky hover | #A5C8EE | Hovered interactive |
| Sky mid | #76A0CC | Pressed-adjacent states |
| Sky deep | #5F87B0 | Sky on light grounds where sky itself is too light |
| Sky pressed | #6F9BC9 | Pressed states |
| Error | #E07B6A | Errors only |
| Code string | #B5C99A | Strings in code |
| Code number | #D9A86C | Numbers in code |
| Code type | #C3A6D8 | Types in code |

Approved pairs (measured, WCAG): text bright on charcoal 14.7:1, text on charcoal 11.7:1,
sky on charcoal 8.5:1, bright on canvas 15.8:1, text on canvas 12.6:1, sky on canvas 9.1:1,
text on raised 10.6:1, text dim on charcoal 6.0:1, error on charcoal 6.0:1, charcoal on
text bright 14.7:1, charcoal on sky 8.5:1, sky deep on charcoal 4.7:1.

Never: text faint for anything but hints and large type (3.3:1 on charcoal); sky on text bright
or other light grounds for small text; error red for anything that is not an error; a second
accent color anywhere.

## Logo (fixed)

The emblem is four arcs facing each other across a quiet centre — two waves meeting, like the
fringes of an interference pattern. In colour it is sky on charcoal. Where colour is not available,
use the single-colour version in bone or ink. The arcs are never separated, reordered or redrawn.

The wordmark spells Interfrange in a light, evenly spaced grotesque: a capital I, then lowercase.
It is drawn artwork, not live type. Never retype the name in a font, or change its weight, spacing
or case.

The lockup sets the emblem to the left of the wordmark. The emblem is slightly taller than the
capital I and centred on it, with a gap of about half its width before the wordmark. Use the
horizontal lockup by default; the stacked version only where width is limited, such as a square
avatar or a poster.

- Clear space: keep a clear area around the lockup equal to x, the height of the capital I.
  Nothing — text, images or edges — enters this area. Near the edge of a screen or a page, keep
  at least x between it and the edge.
- Minimum sizes: lockup 96 px wide on screen, 24 mm in print. Emblem alone 16 px on screen,
  5 mm in print. Below that, drop the wordmark and use the emblem. Smallest uses: window title
  bar, favicon, lock screen.
- Grounds: Interfrange sits on charcoal, canvas black, paper or sky. The sky-blue emblem is for
  dark backgrounds only; on light ones use the single-colour version.
- App icon: the emblem in sky on a charcoal rounded square (#1A1918, corner radius 22%), arcs
  centred. Every platform icon is generated from the single source file brand/app-icon.svg.
  Do not redraw it per platform.
- Misuse: do not stretch, rotate, recolour, outline or add effects. Keep contrast. If a layout
  seems to need a change to the artwork, change the layout.

Files: brand/emblem.svg, emblem-ink.svg, emblem-bone.svg, emblem-mono-black.svg,
emblem-mono-white.svg, wordmark.svg, wordmark-bone.svg, lockup-horizontal.svg,
lockup-horizontal-ink.svg, lockup-horizontal-bone.svg, lockup-stacked-ink.svg, app-icon.svg.

## Typography (fixed)

Interfrange speaks in two voices: a clean grotesque for reading, and a monospace for labels,
dates, key hints and the prompt marker.

- **Inter** is the brand sans, the closest open typeface to the wordmark: headings and text.
  Brand material uses Inter. Product screens use each platform's system sans instead.
- **Cascadia Mono** is for labels, dates, key hints and code.

Weights: the wordmark is light. Interface text is regular, with medium for emphasis and titles,
and semibold used sparingly. Avoid bold and heavier weights. Hierarchy comes from size, space
and colour before it comes from weight.

Type scale (brand material; in the apps the same steps map to platform text styles):

| Step | Size / weight / tracking |
| --- | --- |
| Display | 56 px · 300 · -2 |
| Title | 40 px · 400 · -1.4 |
| Heading | 24 px · 500 · -0.5 |
| Body | 15 px · 400 · line-height 1.45 |
| Label | 11 px · Cascadia Mono |

Pick the closest step rather than inventing a size, and keep tracking tighter as type gets larger.

## Motion (fixed)

Motion only when something is working. One curve — a strong ease-out, cubic-bezier(0.23, 1, 0.32, 1) —
starts fast so a response is visible the moment it is asked for. UI stays well under 300 ms.

- 120 ms: press feedback
- 150 ms: state changes
- 160 ms: release, menus and popovers (scale 0.96 to 1 with a fade, growing from the corner
  nearest the trigger — never from nothing)
- 1400 ms: the working pulse, the only loop

With reduced motion on, movement becomes a short fade or an instant change. Nothing slides,
nothing loops.

## Interface (fixed)

Calm and text first: warm ink on charcoal, hairlines instead of boxes, and one soft sky-blue
accent for things you can press.

Not a chat-app clone. No bubbles — your own lines start with a blue ›. No filled selection pills,
no round send button, no big question on the empty screen. The empty screen shows the date and
the name.

Do: separate with hairlines (#302E2B) · start your own lines with a sky › · use mono for labels,
dates and key hints · keep one accent: sky blue · show the date and the name on an empty screen.
Don't: wrap messages in bubbles · use filled selection pills · add a round send button · ask a big
question on the empty screen · introduce a second accent colour.

When in doubt, remove something.

## Voice (fixed)

We write the way the app looks: quiet, plain and brief. Lowercase labels, no exclamation marks,
no performance. Tone flexes with the moment — gentler when something fails, sharper in code —
but it never shouts and never oversells.

- Quiet: "Reconnecting…" — never "Connection lost!!!"
- Plain: "Say something to Hermes" — never "How can I help you today?"
- Brief: "enter sends · shift+enter new line" — never "PRESS ENTER TO SEND"
- Honest: "Pre-release, tested on Windows and Android" — never "Rock-solid everywhere"
