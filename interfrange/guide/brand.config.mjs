// Interfrange brand guidelines — content source. Edit this file, then rebuild:
// node ~/.agents/skills/brand-guidelines/template/build.mjs guide/brand.config.mjs
// The generated HTML in this folder is output, not source.

const INTER = "'Inter', ui-sans-serif, system-ui, sans-serif";
const CASCADIA = "'Cascadia Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

// The emblem: four arcs facing each other across a quiet centre. One path, never redrawn.
const ARCS = 'M180.7 617.7C188.6 616.1 195 612.1 203 604C243.4 563.3 279 478.1 291.2 393.3C291.9 387.9 292.2 385.7 293.8 371.5C298.6 329.1 298.4 279.5 293.3 233.2C284.5 153.9 258.6 78.9 223.6 31.3C207.4 9.4 195.9 2.4 179.4 4.7C158.8 7.5 146.7 28.8 154.3 48.6C155.7 52.2 157.8 55.3 162.4 60.7C190.8 94.2 212.3 141.8 223.5 195.8C226 208.2 226.6 211.3 227.6 217.8C236 270.5 236.7 322.2 230 373.7C219.9 450.3 191.9 518.7 152.7 562.8C148 568 146 570.8 144.6 573.7C133.2 597.8 154 623.1 180.7 617.7ZM477.8 617.4C498 612 507.4 589.8 497.3 571.7C496.2 569.7 493.3 566 488.5 560.5C429.7 492.6 400.1 372.8 411.7 249.5C419.1 170.9 443.8 104.3 482 59.8C490.6 49.8 493.5 39.5 490.7 28.5C485.7 8.5 463.4 -1.5 444.5 7.7C426 16.6 400.2 55.4 381.3 102.7C343.9 196.3 335.5 325.6 359.7 435C375 503.9 407.2 572 440 604.7C451.7 616.4 464.9 620.8 477.8 617.4ZM40.5 494.7C60.9 491.7 82.6 468.8 101.2 430.5C141.7 347.1 136.2 220.9 89.1 151.9C80.5 139.2 70.9 128.2 63.5 122.3C40.9 104.3 8 118.9 9.1 146.5C9.4 155.7 12.4 161.8 21 171.3C74.1 229.9 79 350.7 31.1 420.5C26.6 427 23.8 430.5 14.7 441.3C5.9 451.7 3 460.1 4.8 470.5C7.5 485.9 24 497 40.5 494.7ZM610.5 494.7C626.7 492.9 638.4 480.3 638.4 464.7C638.4 455.1 635.3 448.7 625 437C591.9 399.3 575.1 342.8 579.8 284.3C583.6 237 598.2 198.6 622.9 170.9C638.3 153.7 638.7 134.9 624 122C610.5 110 590.4 111.6 575.6 125.9C529 170.9 506.6 256.3 517.8 345.8C523.6 391.3 538.9 432.3 562.2 464.2C578.4 486.4 594.2 496.4 610.5 494.7Z';

export default {
  name: 'Interfrange',
  description: 'How Interfrange looks and sounds: emblem, color, type, motion, interface and voice.',
  updated: '2026-12-05',
  overview: 'Interfrange is one native app for Hermes Agent and your coding agents, on every screen you own. This guide covers the name, emblem, colour and type that make every platform feel like the same calm place.',
  defaultTheme: 'dark',
  base: '/guide/',
  publicDir: '..',
  chip: '/brand/app-icon.svg',
  heroLogo: '/brand/lockup-horizontal-bone.svg',
  favicon: '/brand/app-icon.svg',
  brandFile: '/brand/brand.md',
  preload: ['/fonts/inter-var.woff2', '/fonts/cascadia-400.woff2'],
  fonts: [
    { family: 'Inter', src: '/fonts/inter-var.woff2', weight: '100 900' },
    { family: 'Cascadia Mono', src: '/fonts/cascadia-400.woff2', weight: '400' },
  ],
  type: { display: INTER, text: INTER, mono: CASCADIA, displayWeight: 300, displayTracking: '-0.035em', labelWeight: 500, labelTracking: '-0.015em' },
  motion: { ease: 'cubic-bezier(0.23, 1, 0.32, 1)', fast: 120, base: 160, slow: 300, hero: 300 },
  radius: 8,

  colors: {
    Charcoal: '#1A1918', 'Text bright': '#EFEBDF', Sky: '#8DB8E8',
    Canvas: '#121110', Sidebar: '#161514', Raised: '#232220',
    Border: '#302E2B', 'Border strong': '#413F3A',
    Text: '#D6D3C8', 'Text dim': '#9A978D', 'Text faint': '#6E6C65',
    'Sky hover': '#A5C8EE', 'Sky mid': '#76A0CC', 'Sky deep': '#5F87B0', 'Sky pressed': '#6F9BC9',
    Error: '#E07B6A', 'Code string': '#B5C99A', 'Code number': '#D9A86C', 'Code type': '#C3A6D8',
  },

  theme: {
    // Paper: the print side of the brand. Ink on bone, sky only ever inside charcoal tiles.
    light: {
      canvas: 'Text bright', rail: '#E9E4D5', surface: '#F4F0E5', tile: '#EAE5D6', tile2: '#E0DACA',
      fill: 'color-mix(in srgb, #1A1918 5%, transparent)', fill2: 'color-mix(in srgb, #1A1918 9%, transparent)',
      ink: 'Charcoal', ink2: 'color-mix(in srgb, #1A1918 76%, transparent)', ink3: 'color-mix(in srgb, #1A1918 65%, transparent)', ink4: 'color-mix(in srgb, #1A1918 38%, transparent)',
      line: 'color-mix(in srgb, #1A1918 14%, transparent)', line2: 'color-mix(in srgb, #1A1918 24%, transparent)',
      focus: 'Sky deep', accentFill: 'Charcoal', accentInk: 'Text bright',
      band: '#EAE5D6', band2: '#E2DCCB', bandHover: '#DAD3C0',
      heroBg: 'Charcoal', heroInk: 'Text bright',
      okBg: 'color-mix(in srgb, #8DB8E8 34%, transparent)', okInk: 'Charcoal',
      badBg: 'color-mix(in srgb, #E07B6A 26%, transparent)', badInk: 'Charcoal',
      swLine: 'color-mix(in srgb, #1A1918 12%, transparent)',
      shadowPop: '0 0 0 1px rgba(26,25,24,.07), 0 2px 6px rgba(26,25,24,.05), 0 10px 24px -12px rgba(26,25,24,.22)',
    },
    // Charcoal: the app itself. Canvas behind, raised surfaces, hairlines at their real values.
    dark: {
      canvas: 'Canvas', rail: 'Sidebar', surface: 'Raised', tile: 'Raised', tile2: '#2A2826',
      fill: 'color-mix(in srgb, #EFEBDF 6%, transparent)', fill2: 'color-mix(in srgb, #EFEBDF 10%, transparent)',
      ink: 'Text bright', ink2: 'Text', ink3: 'Text dim', ink4: 'Text faint',
      line: 'Border', line2: 'Border strong',
      focus: 'Sky', accentFill: 'Sky', accentInk: 'Charcoal',
      band: '#1C1B19', band2: '#22211E', bandHover: '#292724',
      heroBg: 'Charcoal', heroInk: 'Text bright',
      okBg: 'color-mix(in srgb, #8DB8E8 22%, transparent)', okInk: 'Text bright',
      badBg: 'color-mix(in srgb, #E07B6A 20%, transparent)', badInk: '#F0B9AE',
      swLine: 'color-mix(in srgb, #EFEBDF 10%, transparent)',
      shadowPop: '0 0 0 1px rgba(239,235,223,.07), 0 2px 6px rgba(0,0,0,.3), 0 10px 24px -12px rgba(0,0,0,.6)',
    },
  },

  hero: {
    // Interference fringes: fine vertical lines, dense at the centre of each tile,
    // widening toward the edges — the way bright fringes space out. Quiet, never a wallpaper of logos.
    pattern: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320"><g fill="#EFEBDF" fill-opacity="0.035">${[0, 34, 74, 106, 126, 160, 194, 214, 246, 286].map(x => `<rect x="${x}" y="0" width="1" height="320"/>`).join('')}</g></svg>`,
    patternSize: '320px',
    art: { type: 'pattern', motif: 'waves', alpha: 0.14, size: 1.1, beat: 2.4 },  },

  pages: [
    {
      file: 'index.html', nav: 'Introduction', title: 'Brand\nguidelines', cover: true,
      sections: [
        { id: 'overview', eyebrow: 'Overview', },
        { id: 'the-name', label: 'The name', body: 'Interfrange is one native app for Hermes Agent and coding agents — OpenCode, Devin, Cursor, Claude Code, Codex and more — talking to a private bridge that runs on your own PC.<br><br><em>inter</em> — prefix: between, among, together. <em>frange</em> — noun, French: fringe. In optics, the interfrange is the distance between two bright fringes in an interference pattern: the space where two waves meet. That is what the app is — the place where you and your agents meet.' },
        { id: 'aim-and-vision', label: 'Aim and vision', body: ['Our aim is to give every agent a calm place to work with you: one chat, one column, on every surface.', 'Our vision is software that stays out of the way — text first, private by default, and owned by the person using it.'] },
        {
          id: 'values', label: 'Brand values', body: 'Four values shape what we build and how we describe it, from a settings screen to a line of copy. If a change works against one of them, we keep working on it.',
          inbody: { type: 'numbered', items: [
            { t: 'Calm', d: 'Hairlines instead of boxes, one soft accent, and motion only when something is working.' },
            { t: 'Text first', d: 'One chat column. The words lead and the interface steps back.' },
            { t: 'Private', d: 'Sessions, files and tokens stay on your own PC, behind a bridge you run.' },
            { t: 'Honest', d: 'We say what is tested and what is not. Status is never hidden.' },
          ] },
        },
        { id: 'about', label: 'About this guide', body: 'This guide is for anyone who makes something with Interfrange’s name on it: a screen, a page, a store listing, a post. Use the emblem, colours, typefaces and voice as they are set out here, so everything feels like it came from the same calm place.' },
        { id: 'for-ai', label: 'For AI', body: 'Designing with AI? Give it the brand file: <a href="/brand/brand.md">/brand/brand.md</a>. It holds every rule and links to every file.' },
      ],
    },
    {
      file: 'strategy.html', nav: 'Strategy', title: 'Strategy',
      sections: [
        { id: 'overview', label: 'Overview', body: 'Interfrange is one idea: the place where you and your agents meet. One app on every screen you own, a private bridge on your own PC, and nothing in between you and the work. The identity is built the same way — warm ink on charcoal, hairlines instead of boxes, one soft accent.' },
        { id: 'aim', label: 'Aim', body: 'One calm place for every agent. Not a dashboard, not a feed, not a chat-app clone: one column of text, on every surface, that stays out of the way.' },
        { id: 'vision', label: 'Vision', body: 'Software that stays out of the way — text first, private by default, and owned by the person using it. We would rather be the app someone forgets they are using than the one they admire once and close.' },
        {
          id: 'positioning', label: 'Positioning', body: 'Where Interfrange sits, in four lines.',
          inbody: { type: 'kv', items: [
            ['For', 'People who run coding agents and want them on every screen they own'],
            ['It is', 'One native app for Hermes Agent and your agents, talking to a private bridge on your PC'],
            ['Unlike', 'Browser tabs, chat-app clones and cloud dashboards'],
            ['Because', 'Sessions, files and tokens stay on your own PC, behind a bridge you run'],
          ] },
        },
        {
          id: 'values', label: 'Values in practice', body: 'The four values, as decisions you can see.',
          show: { type: 'dodont', rows: [
            { topic: 'Calm', do: 'Hairlines instead of boxes; motion only when something is working.', dont: 'Add a badge, a banner or a bounce to liven things up.' },
            { topic: 'Text first', do: 'Let the words lead; the interface steps back.', dont: 'Lead with the chrome: big buttons, big icons, big questions.' },
            { topic: 'Private', do: 'Say exactly what stays on the device.', dont: 'Say “we take your privacy seriously”.' },
            { topic: 'Honest', do: '“Pre-release, tested on Windows and Android.”', dont: '“Rock-solid everywhere.”' },
          ] },
        },
      ],
    },
    {
      file: 'logo.html', nav: 'Logo', title: 'Logo',
      sections: [
        {
          id: 'emblem', label: 'Emblem', body: 'The emblem is four arcs facing each other across a quiet centre — two waves meeting, like the fringes of an interference pattern. It is the part of the logo that still works at very small sizes. In colour it is sky blue on charcoal; where colour is not available, use the single-colour version in bone or ink. The arcs are never separated, reordered or redrawn.',
          show: [
            { type: 'logo', label: 'Colour · on charcoal', small: true, w: '44%', variants: { Dark: { src: '/brand/emblem.svg', bg: 'Charcoal', dark: true } } },
            { type: 'group', blocks: [
              { type: 'logo', label: 'Single colour · on paper', small: true, w: '44%', variants: { Light: { src: '/brand/emblem-ink.svg', bg: 'Text bright' } } },
              { type: 'logo', label: 'Single colour · bone on charcoal', small: true, w: '44%', variants: { Dark: { src: '/brand/emblem-bone.svg', bg: 'Charcoal', dark: true } } },
            ] },
          ],
        },
        {
          id: 'wordmark', label: 'Wordmark', body: 'The wordmark spells Interfrange in a light, evenly spaced grotesque: a capital I, then lowercase. It is drawn artwork, not live type. Always use the supplied vector — never retype the name in a font, or change its weight, spacing or case.',
          show: { type: 'logo', label: 'Wordmark', small: true, w: '72%', variants: { Light: { src: '/brand/wordmark.svg', bg: 'Text bright' }, Dark: { src: '/brand/wordmark-bone.svg', bg: 'Charcoal', dark: true } } },
        },
        {
          id: 'lockup', label: 'Lockup', body: 'The lockup sets the emblem to the left of the wordmark. The emblem is slightly taller than the capital I and centred on it, with a gap of about half its width before the wordmark. Use the horizontal lockup by default; the stacked version only where width is limited, such as a square avatar or a poster.',
          show: [
            { type: 'logo', label: 'Horizontal · primary', variants: { Light: { src: '/brand/lockup-horizontal-ink.svg', bg: 'Text bright' }, Dark: { src: '/brand/lockup-horizontal.svg', bg: 'Charcoal', dark: true } } },
            { type: 'logo', label: 'Stacked · secondary · light grounds only', small: true, w: '40%', variants: { Light: { src: '/brand/lockup-stacked-ink.svg', bg: 'Text bright' } } },
          ],
        },
        {
          id: 'clear-space', label: 'Clear space', body: 'Keep a clear area around the lockup equal to x, the height of the capital I. Nothing — text, images or edges — enters this area. More space is always fine. When the lockup sits near the edge of a screen or a page, keep at least x between it and the edge.',
          show: { type: 'clearspace', src: '/brand/lockup-horizontal-ink.svg', srcDark: '/brand/lockup-horizontal.svg', unit: 'calc(min(46cqw, 440px) * 0.116)', mark: 'Sky', label: 'x = the height of the capital I' },
        },
        {
          id: 'minimum-sizes', label: 'Minimum sizes', body: 'Below these sizes the arcs run together and the letters lose their light strokes. Never reproduce the logo smaller than the limits shown. Below the lockup’s limit, drop the wordmark and use the emblem.',
          inbody: { type: 'table', head: ['Version', 'Smallest', 'Where'], rows: [['Lockup', '96 px wide on screen · 24 mm in print', 'Headers, pages, store listings'], ['Emblem', '16 px on screen · 5 mm in print', 'Window title bar, favicon, lock screen']] },
        },
        {
          id: 'app-icon', label: 'App icon', body: 'The app icon is the emblem in sky blue on a charcoal rounded square — corner radius 22 percent. The arcs keep their proportions and sit at the centre of the square. Every platform icon is generated from a single source file, brand/app-icon.svg. Do not redraw it per platform.',
          show: { type: 'html', html: `<div class="g-group">
            <div class="g-tile" style="background:var(--tile);gap:30px;align-items:flex-end;min-height:260px"><img src="/brand/app-icon.svg" alt="" style="width:120px"><img src="/brand/app-icon.svg" alt="" style="width:60px"><img src="/brand/app-icon.svg" alt="" style="width:32px"><span class="g-tile-tag">1024, 60 and 32 px — one source file</span></div>
            <div class="g-tile" style="background:#121110;gap:30px;align-items:flex-end;min-height:260px"><img src="/brand/app-icon.svg" alt="" style="width:120px"><img src="/brand/app-icon.svg" alt="" style="width:60px"><img src="/brand/app-icon.svg" alt="" style="width:32px"><span class="g-tile-tag on-dark">On canvas, its home ground</span></div>
          </div>` },
        },
        {
          id: 'logo-colors', label: 'Grounds', body: 'Interfrange sits on charcoal, canvas black, paper or sky. The sky-blue emblem is for dark backgrounds only; on light ones use the single-colour version. Always check contrast — text and logo against their background should be easy to read at a glance, in any light.',
          show: { type: 'logoColors', items: [
            { bg: 'Charcoal', src: '/brand/lockup-horizontal.svg', label: 'Charcoal · colour' },
            { bg: 'Canvas', src: '/brand/lockup-horizontal.svg', label: 'Canvas · colour' },
            { bg: 'Text bright', src: '/brand/lockup-horizontal-ink.svg', label: 'Paper · single colour' },
            { bg: 'Sky', src: '/brand/lockup-horizontal-ink.svg', label: 'Sky · single colour' },
          ] },
        },
        {
          id: 'misuse', label: 'Misuse', body: 'The logo is only ever used as supplied. If a layout seems to need a change to the artwork, change the layout.',
          show: { type: 'dodont', rows: [
            { topic: 'Shape', do: 'Scale the file evenly, above the minimum size.', dont: 'Stretch, rotate, outline or add effects — no shadows, no glows.' },
            { topic: 'Colour', do: 'Sky on charcoal or canvas; single colour on paper and sky.', dont: 'Recolour the arcs, or use the sky emblem on a light ground.' },
            { topic: 'Type', do: 'Use the drawn wordmark from the files.', dont: 'Retype Interfrange in a font, even Inter.' },
            { topic: 'Contrast', do: 'Check the ground keeps the logo easy to read at a glance.', dont: 'Set the logo on busy art or a ground too close to it.' },
          ] },
        },
      ],
    },
    {
      file: 'color.html', nav: 'Color', title: 'Color',
      sections: [
        {
          id: 'palette', label: 'Palette', body: 'Warm ink on charcoal, with one soft sky-blue accent for things you can press. Colour is used quietly: most of any screen is charcoal and text. Neutrals carry the interface, sky marks what is interactive, and the red is for errors only. Never add a second accent. Click a tile to copy its value.',
          show: { type: 'palette',
            items: [
              { c: 'Charcoal', role: 'The main surface', size: 'big' },
              { c: 'Text bright', role: 'Brightest text · the paper of print' },
              { c: 'Sky', role: 'The one accent: pressable things', size: 'tall' },
              { c: 'Canvas', role: 'Behind everything' },
              { c: 'Sidebar', role: 'The sidebar surface' },
              { c: 'Raised', role: 'Raised surfaces' },
              { c: 'Text', role: 'Reading text on dark', size: 'wide' },
            ],
            quiet: [
              { c: 'Border', role: 'Hairlines' }, { c: 'Border strong', role: 'Stronger hairlines' },
              { c: 'Text dim', role: 'Secondary text' }, { c: 'Text faint', role: 'Hints, large only' },
              { c: 'Sky hover', role: 'Hover' }, { c: 'Sky mid', role: 'Mid state' },
              { c: 'Sky deep', role: 'Deepest sky' }, { c: 'Sky pressed', role: 'Pressed' },
              { c: 'Error', role: 'Errors only' }, { c: 'Code string', role: 'Strings' },
              { c: 'Code number', role: 'Numbers' }, { c: 'Code type', role: 'Types' },
            ] },
        },
        {
          id: 'proportion', label: 'Proportion', body: 'A typical screen, measured. Neutrals carry almost everything — canvas, charcoal and quiet text. Sky is a fingertip, not a coat of paint: it marks what you can press and nothing more.',
          show: { type: 'proportion', items: [['Canvas', 42], ['Charcoal', 26], ['Raised', 15], ['Text', 12], ['Sky', 5]] },
        },
        {
          id: 'combinations', label: 'Combinations', body: 'Always check contrast. Text and logo against their background should be easy to read at a glance, in any light. Each tile shows its measured ratio; small text needs 4.5:1.',
          show: { type: 'combos', pairs: [
            ['Charcoal', 'Text bright'], ['Charcoal', 'Text'], ['Charcoal', 'Sky'], ['Canvas', 'Text'],
            ['Canvas', 'Sky'], ['Raised', 'Text'], ['Charcoal', 'Text dim'], ['Charcoal', 'Error'],
            ['Charcoal', 'Sky deep'], ['Text bright', 'Charcoal'], ['Sky', 'Charcoal'], ['Charcoal', 'Code string'],
          ] },
        },
        {
          id: 'misuse', label: 'Misuse', body: 'Pairs that fail text contrast or spend the accent. Sky is invisible on paper — on light grounds the ink does the work.',
          show: { type: 'misuse', pairs: [
            ['Text bright', 'Sky', 'never'],
            ['Text bright', 'Sky mid', 'never'],
            ['Text bright', 'Sky deep', 'large only'],
            ['Charcoal', 'Text faint', 'hints only'],
            ['Text bright', 'Error', 'never'],
          ] },
        },
        {
          id: 'light-and-dark', label: 'Paper and charcoal', body: 'The brand lives in two lights. The app is charcoal: canvas behind, raised surfaces, warm ink on top. Print and pages are paper: bone grounds with charcoal ink. Sky and the emblem’s blue only ever appear on dark grounds — on paper, ink is the accent. Switch this guide’s theme from the rail to see both.',
          inbody: { type: 'table', head: ['Role', 'Paper', 'Charcoal'], rows: [
            ['Ground', 'Text bright #EFEBDF', 'Canvas #121110'],
            ['Raised', 'Bone, one step deeper', 'Raised #232220'],
            ['Text', 'Charcoal #1A1918', 'Text #D6D3C8, bright #EFEBDF'],
            ['Hairlines', 'Ink, low', 'Border #302E2B'],
            ['Interactive', 'Charcoal ink', 'Sky #8DB8E8'],
          ] },
        },
      ],
    },
    {
      file: 'typography.html', nav: 'Typography', title: 'Typography',
      sections: [
        {
          id: 'typefaces', label: 'Typefaces', body: 'Interfrange speaks in two voices: a clean grotesque for reading, and a monospace for labels, dates, key hints and the prompt marker. Brand material uses Inter, the closest open typeface to the wordmark. Product screens use each platform’s system sans, with Cascadia Mono for labels and code.',
          show: [
            { type: 'specimen', family: INTER, name: 'Inter', role: 'Brand sans · headings and text', meta: [['Classification', 'Grotesque'], ['Licence', 'OFL, open'], ['Used for', 'Headings, text, brand material']], weights: [['Light', 300], ['Regular', 400], ['Medium', 500], ['Semibold', 600]] },
            { type: 'specimen', family: CASCADIA, name: 'Cascadia Mono', role: 'Labels, dates, key hints, code', meta: [['Classification', 'Monospace'], ['Licence', 'OFL, open'], ['Used for', 'Labels, key hints, the prompt marker']], weights: [['Regular', 400]] },
          ],
        },
        {
          id: 'weights', label: 'Weights', body: 'The wordmark is light. Interface text is regular, with medium for emphasis and titles, and semibold used sparingly. Avoid bold and heavier weights. Hierarchy comes from size, space and colour before it comes from weight.',
          show: { type: 'hierarchy', items: [
            { role: 'Light', face: 'Inter', family: INTER, weight: 300, weightName: '300', size: 40, lh: 1.2, track: '-0.02em', sample: 'Calm, text first.' },
            { role: 'Regular', face: 'Inter', family: INTER, weight: 400, weightName: '400', size: 40, lh: 1.2, track: '-0.02em', sample: 'Calm, text first.' },
            { role: 'Medium', face: 'Inter', family: INTER, weight: 500, weightName: '500', size: 40, lh: 1.2, track: '-0.02em', sample: 'Calm, text first.' },
            { role: 'Semibold', face: 'Inter', family: INTER, weight: 600, weightName: '600', size: 40, lh: 1.2, track: '-0.02em', sample: 'Calm, text first.' },
          ] },
        },
        {
          id: 'type-scale', label: 'Type scale', body: 'A short scale keeps pages calm. Pick the closest step rather than inventing a size, and keep tracking tighter as type gets larger. Sizes are for brand material; in the apps the same steps map to the platform text styles.',
          show: { type: 'hierarchy', items: [
            { role: 'Display', face: 'Inter · 56 / 300 / -2', family: INTER, weight: 300, weightName: 'Light', size: 56, lh: 1.1, track: '-0.036em', sample: 'Interfrange' },
            { role: 'Title', face: 'Inter · 40 / 400 / -1.4', family: INTER, weight: 400, weightName: 'Regular', size: 40, lh: 1.15, track: '-0.035em', sample: 'One calm place for every agent' },
            { role: 'Heading', face: 'Inter · 24 / 500 / -0.5', family: INTER, weight: 500, weightName: 'Medium', size: 24, lh: 1.3, track: '-0.02em', sample: 'Say something to Hermes' },
            { role: 'Body', face: 'Inter · 15 / 400 / 1.45', family: INTER, weight: 400, weightName: 'Regular', size: 15, lh: 1.45, track: '0', sample: 'Sessions, files and tokens stay on your own PC, behind a bridge you run.' },
            { role: 'Label', face: 'Cascadia Mono · 11', family: CASCADIA, weight: 400, weightName: 'Regular', size: 12, lh: 1.5, track: '0', sample: 'enter sends · shift+enter new line' },
          ] },
        },
        {
          id: 'try-it', label: 'Try it', body: 'Type a line in Inter, then a label in Cascadia Mono. Click the line to edit it.',
          show: { type: 'tester', text: 'Software that stays out of the way.', size: 84, fonts: [
            { label: 'Inter', family: INTER, weight: 300, min: 100, max: 900 },
            { label: 'Cascadia Mono', family: CASCADIA, weight: 400, min: 400, max: 400 },
          ] },
        },
      ],
    },
    {
      file: 'motion.html', nav: 'Motion', title: 'Motion',
      sections: [
        { id: 'overview', label: 'Overview', body: 'Motion only when something is working. Nothing drifts, nothing loops for decoration, and nobody waits for an animation before they can type. The one loop in the product — a slow pulse — exists to say work is happening, and it stops when the work does.' },
        {
          id: 'curve', label: 'Curve', body: 'One curve, a strong ease-out: it starts fast, so a response is visible the moment it is asked for, and settles softly. Use it in place of a platform default when you can.',
          show: { type: 'curve', bezier: [0.23, 1, 0.32, 1], note: 'Every page of this guide moves on it.' },
        },
        {
          id: 'timings', label: 'Timings', body: 'Press is snappy in, a touch slower out; interface stays well under 300 ms. Click a lane to play it again.',
          show: { type: 'lanes', items: [
            { ms: 120, use: 'Press feedback — the dip on a control' },
            { ms: 150, use: 'State changes — hover to pressed, on to off' },
            { ms: 160, use: 'Release, menus and popovers' },
            { ms: 1400, use: 'The working pulse — the only loop' },
          ] },
        },
        {
          id: 'popovers', label: 'Popovers', body: 'A menu grows from the corner nearest its trigger: scale 0.96 to 1 with a fade, never from nothing. It should feel like it was already there, unfolding — not arriving.',
        },
        { id: 'reduced-motion', label: 'Reduced motion', body: 'With reduced motion on, movement becomes a short fade or an instant change. Nothing slides and nothing loops. The working pulse stops.' },
        {
          id: 'do-and-dont', label: 'Do and don’t', body: 'A few calls that come up on every screen.',
          show: { type: 'dodont', rows: [
            { topic: 'Purpose', do: 'Move a thing to show where it came from — a menu from its trigger.', dont: 'Animate to decorate. If it does not explain something, cut it.' },
            { topic: 'Timing', do: 'Keep interface moves well under 300 ms.', dont: 'Make anyone wait for an animation before they can type.' },
            { topic: 'Comfort', do: 'Fade instead of move when reduced motion is on.', dont: 'Loop anything but the working pulse.' },
          ] },
        },
      ],
    },
    {
      file: 'interface.html', nav: 'Interface', title: 'Interface',
      sections: [
        {
          id: 'principles', label: 'Principles', body: 'Calm and text first: warm ink on charcoal, hairlines instead of boxes, and one soft sky-blue accent for things you can press. Not a chat-app clone. No bubbles — your own lines start with a blue ›. No filled selection pills, no round send button, no big question on the empty screen. The empty screen shows the date and the name.',
          inbody: { type: 'numbered', items: [
            { t: 'Hairlines, not boxes', d: 'Sections are separated with #302E2B hairlines. Cards and fills are rare, and always quiet.' },
            { t: 'One accent', d: 'Sky marks what you can press — Send, links, the prompt marker. Everything else is ink.' },
            { t: 'The prompt marker', d: 'Your own lines start with a sky ›. It is the only ornament in the chat column.' },
            { t: 'Mono for meta', d: 'Labels, dates and key hints are set in Cascadia Mono at 11 px. The words themselves are not.' },
          ] },
        },
        {
          id: 'the-empty-screen', label: 'The empty screen', body: 'The first thing anyone sees. No big question, no artwork, no tour: the date, the name, and a place to type. This is the whole brand in one screen.',
          show: { type: 'html', html: `<div class="g-tile" style="background:#1A1918;min-height:480px;padding:0;align-items:stretch"><div style="flex:1;display:flex;flex-direction:column;font-family:${INTER};border-radius:8px;overflow:hidden">
            <div style="display:flex;justify-content:flex-end;gap:28px;padding:14px 22px;color:#D6D3C8;font-size:13px;border-bottom:1px solid #302E2B"><span>New</span><span>Settings</span></div>
            <div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;padding:40px"><div style="color:#9A978D;font-size:21px;letter-spacing:-0.01em">Tuesday 1 December</div><div style="color:#9A978D;font-size:12px;font-family:${CASCADIA}">Interfrange</div></div>
            <div style="padding:0 22px"><div style="display:flex;align-items:center;gap:10px;border-top:1px solid #302E2B;padding:15px 0"><span style="color:#8DB8E8;font-size:15px">›</span><span style="color:#9A978D;font-size:14.5px">Say something to Hermes</span><span style="margin-left:auto;color:#8DB8E8;font-size:13.5px">Send</span></div></div>
            <div style="display:flex;justify-content:space-between;padding:4px 22px 16px;font-family:${CASCADIA};font-size:10.5px;color:#9A978D"><span>+ attach</span><span>enter sends · shift+enter new line</span></div>
          </div></div>` },
        },
        {
          id: 'do-and-dont', label: 'Do and don’t', body: 'Most of the brand is restraint. These are the choices that keep every screen feeling like Interfrange. When in doubt, remove something.',
          show: { type: 'dodont', rows: [
            { topic: 'Separation', do: 'Separate with hairlines, #302E2B.', dont: 'Wrap messages in bubbles.' },
            { topic: 'Your lines', do: 'Start your own lines with a sky ›.', dont: 'Use filled selection pills.' },
            { topic: 'Labels', do: 'Use mono for labels, dates and key hints.', dont: 'Add a round send button.' },
            { topic: 'Empty screens', do: 'Show the date and the name on an empty screen.', dont: 'Ask a big question on the empty screen.' },
            { topic: 'Accent', do: 'Keep one accent: sky blue.', dont: 'Introduce a second accent colour.' },
          ] },
        },
      ],
    },
    {
      file: 'language.html', nav: 'Language', title: 'Language',
      sections: [
        { id: 'overview', label: 'Overview', body: 'We write the way the app looks: quiet, plain and brief. Lowercase labels, no exclamation marks, no performance. Tone flexes with the moment — gentler when something fails, sharper in code — but it never shouts and never oversells.' },
        {
          id: 'voice', label: 'Voice', body: 'Four traits, each with the line that carries it and the line that never ships.',
          show: { type: 'quotes', items: [
            { q: 'Reconnecting…', rule: 'Quiet', note: 'State the fact and keep working. Never “Connection lost!!!”' },
            { q: 'Say something to Hermes', rule: 'Plain', note: 'An instruction a person would give. Never “How can I help you today?”' },
            { q: 'enter sends · shift+enter new line', rule: 'Brief', note: 'Lowercase, no padding words. Never “PRESS ENTER TO SEND”.' },
            { q: 'Pre-release, tested on Windows and Android', rule: 'Honest', note: 'Say what is tested and what is not. Never “Rock-solid everywhere”.' },
          ] },
        },
        {
          id: 'do-and-dont', label: 'Do and don’t', body: 'The same rules, side by side, where our words show up most.',
          show: { type: 'dodont', rows: [
            { topic: 'Status', do: 'Reconnecting… · Paired with this PC · Nothing running', dont: 'Connection lost!!! · Oops, something went wrong' },
            { topic: 'Labels', do: 'enter sends · shift+enter new line', dont: 'PRESS ENTER TO SEND' },
            { topic: 'Claims', do: 'Pre-release, tested on Windows and Android', dont: 'Rock-solid everywhere' },
            { topic: 'Prompts', do: 'Say something to Hermes', dont: 'How can I help you today?' },
          ] },
        },
        {
          id: 'writing-tips', label: 'Writing tips', body: 'A few habits keep the voice steady, whoever is writing.',
          inbody: { type: 'numbered', items: [
            { t: 'Lowercase labels', d: 'Labels, hints and key chords are lowercase. Names keep their capitals: Hermes, Interfrange, Windows.' },
            { t: 'No exclamation marks', d: 'Not even for good news. The work is the exciting part.' },
            { t: 'Say what happened, then what to do', d: 'Errors state the fact and the next step. No codes, no blame, no drama.' },
          ] },
        },
      ],
    },
    {
      file: 'resources.html', nav: 'Resources', title: 'Resources',
      sections: [
        {
          id: 'downloads', label: 'Downloads', body: 'Everything you need to make something for Interfrange, always the current version. The brand files — emblem, wordmark, lockups and app icon — live in the brand folder of the repository. If something is missing, ask before you improvise.',
          inbody: { type: 'downloads', items: [
            { name: 'Emblem', desc: 'SVG, sky, ink, bone and mono versions', href: '/brand/emblem.svg' },
            { name: 'Wordmark', desc: 'SVG, ink and bone versions', href: '/brand/wordmark.svg' },
            { name: 'Lockup horizontal', desc: 'SVG, colour, ink and bone versions', href: '/brand/lockup-horizontal.svg' },
            { name: 'Lockup stacked', desc: 'SVG, ink, light grounds only', href: '/brand/lockup-stacked-ink.svg' },
            { name: 'App icon', desc: 'SVG, the single source for every platform icon', href: '/brand/app-icon.svg' },
            { name: 'Palette', desc: 'palette.css custom properties', href: '/brand/palette.css' },
            { name: 'Palette data', desc: 'palette.json with approved pairs', href: '/brand/palette.json' },
            { name: 'Inter', desc: 'Variable WOFF2, OFL licence', href: '/fonts/inter-var.woff2' },
            { name: 'Cascadia Mono', desc: 'WOFF2 regular, OFL licence', href: '/fonts/cascadia-400.woff2' },
            { name: 'Brand file for AI', desc: 'brand.md, every rule in one file', href: '/brand/brand.md' },
            { name: 'Print guidelines', desc: 'The original PDF, version 1.0', href: '/Interfrange-Brand-Guidelines.pdf' },
          ] },
        },
        { id: 'note', label: 'A note on names', body: 'The app was renamed from Frange. Some identifiers keep the old name on purpose — bundle IDs, project files and data paths — because changing them would break installs, signing and saved data. What a person sees always says Interfrange; what a machine reads sometimes still says frange. That is fine.' },
      ],
    },
  ],
};
