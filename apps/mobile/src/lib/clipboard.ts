import { Platform } from 'react-native'

/** Copy text everywhere: expo-clipboard natively, the async clipboard API (with a legacy fallback) on web. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (Platform.OS === 'web') {
      if (globalThis.navigator?.clipboard?.writeText) {
        await globalThis.navigator.clipboard.writeText(text)
        return true
      }
      const el = document.createElement('textarea')
      el.value = text
      el.style.position = 'fixed'
      el.style.opacity = '0'
      document.body.appendChild(el)
      el.select()
      const ok = document.execCommand('copy')
      el.remove()
      return ok
    }
    const Clipboard = await import('expo-clipboard')
    return await Clipboard.setStringAsync(text)
  } catch {
    return false
  }
}
