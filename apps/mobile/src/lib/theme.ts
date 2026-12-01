/**
 * Design language: warm ink on soft charcoal, set like a page. Text first, hairlines instead
 * of boxes, one quiet accent — a soft sky blue — used only where something can be pressed.
 * Warm neutrals descend from Flexoki (kepano), lightened and softened.
 */
export const colors = {
  canvas: '#121110',     // behind everything
  bg: '#1A1918',         // main surface
  sidebar: '#161514',    // sidebar surface
  bgRaised: '#232220',   // code blocks, cards
  bgOverlay: '#2B2A27',  // selected row, hover, chips
  composer: '#232220',   // composer container
  border: '#302E2B',
  borderStrong: '#413F3A',
  text: '#D6D3C8',       // warm paper ink
  textBright: '#EFEBDF',
  textDim: '#9A978D',
  textFaint: '#6E6C65',
  action: '#8DB8E8',     // soft sky blue: buttons, send, active links
  actionDim: '#5F87B0',
  link: '#8DB8E8',
  highlight: '#D0A215',
  error: '#E07B6A',
  ok: '#9DB36B',
  warn: '#D99A55',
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
