/**
 * Hermes Companion design language: dark-first, the gold of the hermes skin
 * (#FFD700 lineage) as the single accent, warm neutrals, generous spacing.
 */
export const colors = {
  bg: '#0c0a09',
  bgRaised: '#171412',
  bgOverlay: '#211d1a',
  border: '#2e2922',
  borderStrong: '#3d362f',
  text: '#f5f0e8',
  textDim: '#a89f91',
  textFaint: '#6e665c',
  accent: '#ffbf00',
  accentDim: '#b8860b',
  accentSoft: 'rgba(255, 191, 0, 0.12)',
  ok: '#4caf50',
  error: '#ef5350',
  warn: '#ffa726',
  userBubble: '#2a2419',
  assistantBubble: 'transparent',
  toolBg: '#141210',
} as const

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const

export const typography = {
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 13, lineHeight: 18 },
  mono: { fontSize: 13, lineHeight: 18, fontFamily: 'monospace' as const },
  title: { fontSize: 20, lineHeight: 26, fontWeight: '600' as const },
  heading: { fontSize: 17, lineHeight: 22, fontWeight: '600' as const },
} as const

export const radii = {
  sm: 6,
  md: 10,
  lg: 16,
  xl: 22,
} as const
