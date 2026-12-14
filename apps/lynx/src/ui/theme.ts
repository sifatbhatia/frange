import { createContext, useContext } from '@lynx-js/react'

export const dark = {
  bg: '#121110', raised: '#232220', border: '#302E2B', edge: '#413F3A',
  text: '#D6D3C8', bright: '#EFEBDF', dim: '#9A978D', faint: '#8A8780',
  blue: '#8DB8E8', error: '#E07B6A', ok: '#84C48B',
}
export const light: typeof dark = {
  bg: '#FAF8F2', raised: '#FFFFFF', border: '#E4E0D6', edge: '#C9C5BA',
  text: '#35332F', bright: '#191815', dim: '#615F57', faint: '#6C685F',
  blue: '#205C98', error: '#A13728', ok: '#25683D',
}
export const ThemeContext = createContext({ colors: dark, toggle: () => {} })
export const useTheme = () => useContext(ThemeContext)
export const ink = (svg: string, colors: typeof dark) => colors === light
  ? svg.replace(/#efebdf/gi, colors.bright).replace(/#d6d3c8/gi, colors.text).replace(/#121110/gi, colors.bg)
  : svg
