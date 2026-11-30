/**
 * Must be the first import of the entry file. On web, move a `#pair=<token>` fragment out of the
 * URL before expo-router captures the location, so the token never lingers in the address bar.
 */
declare global {
  var __HERMES_BOOT_PAIR__: { origin: string; token: string } | undefined
}

if (typeof window !== 'undefined' && typeof window.location !== 'undefined' && /^https?:/.test(window.location.protocol)) {
  const match = window.location.hash.match(/pair=([^&]+)/)
  if (match) {
    globalThis.__HERMES_BOOT_PAIR__ = { origin: window.location.origin, token: decodeURIComponent(match[1]) }
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
  }
}

export {}
