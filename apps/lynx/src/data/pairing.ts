// Port of apps/android kit/Pairing.kt — keep the two in sync.

export interface PairingLink {
  baseURL: string
  token: string
}

interface UriParts {
  scheme: string
  userInfo: string | null
  host: string
  port: number
  rawQuery: string | null
  rawFragment: string | null
}

/** Minimal RFC 3986 split mirroring java.net.URI closely enough for pairing links. */
function splitUri(text: string): UriParts | null {
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(text)
  if (!schemeMatch) return null
  const scheme = schemeMatch[1].toLowerCase()
  let rest = text.slice(schemeMatch[0].length)
  let rawFragment: string | null = null
  const hashIdx = rest.indexOf('#')
  if (hashIdx >= 0) {
    rawFragment = rest.slice(hashIdx + 1)
    rest = rest.slice(0, hashIdx)
  }
  let rawQuery: string | null = null
  const qIdx = rest.indexOf('?')
  if (qIdx >= 0) {
    rawQuery = rest.slice(qIdx + 1)
    rest = rest.slice(0, qIdx)
  }
  if (!rest.startsWith('//')) return null
  let authority = rest.slice(2)
  const slashIdx = authority.search(/[/?]/)
  if (slashIdx >= 0) authority = authority.slice(0, slashIdx)
  let userInfo: string | null = null
  const atIdx = authority.lastIndexOf('@')
  if (atIdx >= 0) {
    userInfo = authority.slice(0, atIdx)
    authority = authority.slice(atIdx + 1)
  }
  let host = authority
  let port = -1
  const colonIdx = authority.lastIndexOf(':')
  if (colonIdx >= 0 && authority.indexOf(']') < colonIdx) {
    const portText = authority.slice(colonIdx + 1)
    if (portText !== '') {
      if (!/^\d+$/.test(portText)) return null
      port = parseInt(portText, 10)
    }
    host = authority.slice(0, colonIdx)
  }
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  return { scheme, userInfo, host, port, rawQuery, rawFragment }
}

/**
 * RFC 3986 percent-decoding; '+' stays a plus sign. `decodeURIComponent` does exactly that and,
 * unlike TextEncoder/TextDecoder, exists in the Lynx runtime (PrimJS has neither).
 */
function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    // A stray '%' makes the whole string throw: decode the well-formed runs and keep the rest.
    return value.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
      try {
        return decodeURIComponent(run)
      } catch {
        return run
      }
    })
  }
}

/** Native pairing defaults to the edge port. A hosted web client can opt into standard HTTPS. */
export function normalizeBaseURL(input: string, httpsPort = 8787): string | null {
  const trimmed = input.trim()
  if (trimmed.length === 0) return null
  const uri = splitUri(trimmed.includes('://') ? trimmed : `http://${trimmed}`)
  if (!uri) return null
  if (uri.scheme !== 'http' && uri.scheme !== 'https') return null
  if (!uri.host) return null
  if (uri.userInfo != null) return null
  if (uri.port !== -1 && (uri.port < 1 || uri.port > 65535)) return null
  const defaultPort = uri.scheme === 'https' ? httpsPort : 8787
  const port = uri.port === -1 ? defaultPort : uri.port
  return `${uri.scheme}://${uri.host}:${port}`
}

/**
 * Validate a manually typed address + token into a pairing candidate, or null when
 * anything is off. Stricter than the QR path on purpose: a typed address must be a
 * bare host/origin — no whitespace, query, fragment or userinfo — because those are
 * always typos here, never intent. HTTPS origins and explicit ports keep exactly the
 * normalizer's semantics.
 */
export function manualPairing(address: string, token: string, httpsPort = 8787): PairingLink | null {
  const trimmed = address.trim()
  if (!trimmed || /\s/.test(trimmed)) return null
  const uri = splitUri(trimmed.includes('://') ? trimmed : `http://${trimmed}`)
  if (!uri || uri.rawQuery != null || uri.rawFragment != null || uri.userInfo != null) return null
  const baseURL = normalizeBaseURL(trimmed, httpsPort)
  if (!baseURL) return null
  const clean = token.trim()
  if (!clean) return null
  return { baseURL, token: clean }
}

/** Parses `hermescompanion://pair?…`, `hc://pair?…` or `http(s)://…/#pair=…` links. */
export function parsePairingLink(text: string, httpsPort = 8787): PairingLink | null {
  const trimmed = text.trim()
  const uri = splitUri(trimmed)
  if (!uri) return null
  if (uri.scheme === 'hermescompanion' || uri.scheme === 'hc') {
    if (uri.host !== 'pair') return null
    if (uri.rawQuery == null) return null
    const params: Record<string, string> = {}
    for (const pair of uri.rawQuery.split('&')) {
      const idx = pair.indexOf('=')
      if (idx >= 0) params[pair.substring(0, idx)] = decode(pair.substring(idx + 1))
    }
    const hostParam = params.host
    if (!hostParam) return null
    const baseURL = normalizeBaseURL(hostParam, httpsPort)
    if (!baseURL) return null
    const token = params.token
    if (!token) return null
    return { baseURL, token }
  }
  if (uri.scheme !== 'http' && uri.scheme !== 'https') return null
  if (uri.rawFragment == null || !uri.rawFragment.startsWith('pair=')) return null
  const token = decode(uri.rawFragment.substring(5))
  if (token.length === 0) return null
  const baseURL = normalizeBaseURL(trimmed, httpsPort)
  if (!baseURL) return null
  return { baseURL, token }
}
