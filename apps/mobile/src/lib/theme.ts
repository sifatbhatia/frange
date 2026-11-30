/**
 * Design language after stephango.com (kepano): Flexoki palette, system fonts,
 * text-first, almost no chrome. One action color (cyan), hairlines instead of
 * boxes, generous whitespace, calm.
 */
export const colors = {
  // Flexoki dark
  bg: '#100F0F',        // flexoki black
  bgRaised: '#1C1B1A',  // 950 — secondary surfaces, sparingly
  bgOverlay: '#282726', // 900 — hover/active only
  border: '#282726',    // ui-normal hairline
  borderStrong: '#403E3C', // 800
  text: '#CECDC3',      // 200 — normal ink
  textBright: '#E6E4D9',// 100 — user messages
  textDim: '#878580',   // 500 — muted
  textFaint: '#575653', // 700 — faint
  action: '#3AA99F',    // cyan-400 — THE action color: send, links, active
  actionDim: '#24837B', // cyan-600
  highlight: '#D0A215', // yellow-400 — rare emphasis only
  error: '#E8705F',     // red-400
  ok: '#879A39',        // green-400
  warn: '#DA702C',      // orange-400
} as const

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const

export const typography = {
  body: { fontSize: 17, lineHeight: 26 },
  small: { fontSize: 14, lineHeight: 21 },
  mono: { fontSize: 13, lineHeight: 20, fontFamily: 'monospace' as const },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '500' as const },
  heading: { fontSize: 17, lineHeight: 24, fontWeight: '500' as const },
} as const

export const radii = { sm: 3, md: 4, lg: 6, xl: 8 } as const

/** The reading measure — narrow, centered, book-like. */
export const measure = 640
