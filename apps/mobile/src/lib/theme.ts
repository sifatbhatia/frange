/**
 * Design language: a neutral dark chat surface. Soft rounded shapes, one quiet gray ramp, white
 * as the only emphasis (the send button, the open conversation). No accent colour.
 */
export const colors = {
  canvas: '#0d0d0d',     // outside the app frame
  bg: '#171717',         // main surface
  sidebar: '#141414',    // sidebar surface
  bgRaised: '#1f1f1f',   // code blocks, cards
  bgOverlay: '#262626',  // user bubble, selected row, hover
  composer: '#212121',   // composer pill
  border: '#2a2a2a',
  borderStrong: '#383838',
  text: '#d9d9d9',
  textBright: '#f3f3f3',
  textDim: '#9b9b9b',
  textFaint: '#6c6c6c',
  action: '#ececec',     // text buttons and links: light, underlined where needed
  actionDim: '#8a8a8a',
  link: '#9ec5ff',
  highlight: '#d0a215',
  error: '#ef7b6c',
  ok: '#8fb86a',
  warn: '#e09a52',
} as const

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const

export const typography = {
  body: { fontSize: 17, lineHeight: 26 },
  small: { fontSize: 14, lineHeight: 21 },
  mono: { fontSize: 13, lineHeight: 20, fontFamily: 'monospace' as const },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '500' as const },
  heading: { fontSize: 17, lineHeight: 24, fontWeight: '500' as const },
} as const

export const radii = { sm: 6, md: 10, lg: 16, xl: 22, pill: 999 } as const

/** The reading column. */
export const measure = 720
