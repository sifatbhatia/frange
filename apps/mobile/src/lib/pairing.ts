/**
 * Pairing state: where the bridge lives and the bearer token, kept in
 * expo-secure-store (Keychain / EncryptedSharedPreferences) with an AsyncStorage-free
 * fallback for web (localStorage is the only web option).
 */
import { Platform } from 'react-native'

export interface Pairing {
  /** e.g. `http://192.168.1.20:8787` — no trailing slash. */
  baseUrl: string
  token: string
  pairedAt: number
}

const KEY = 'hermes-companion-pairing'

async function secureGet(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try { return globalThis.localStorage?.getItem(key) ?? null } catch { return null }
  }
  const SecureStore = await import('expo-secure-store')
  return SecureStore.getItemAsync(key)
}

async function secureSet(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    try { globalThis.localStorage?.setItem(key, value) } catch { /* private mode */ }
    return
  }
  const SecureStore = await import('expo-secure-store')
  await SecureStore.setItemAsync(key, value)
}

async function secureDelete(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    try { globalThis.localStorage?.removeItem(key) } catch { /* noop */ }
    return
  }
  const SecureStore = await import('expo-secure-store')
  await SecureStore.deleteItemAsync(key)
}

export async function loadPairing(): Promise<Pairing | null> {
  const raw = await secureGet(KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed.baseUrl === 'string' && typeof parsed.token === 'string') return parsed as Pairing
  } catch { /* corrupt */ }
  return null
}

export async function savePairing(pairing: Pairing): Promise<void> {
  await secureSet(KEY, JSON.stringify(pairing))
}

export async function clearPairing(): Promise<void> {
  await secureDelete(KEY)
}

/** Normalize user input into a baseUrl: accepts `host`, `host:port`, full URLs. */
export function normalizeBaseUrl(input: string): string | null {
  let s = input.trim()
  if (!s) return null
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`
  try {
    const url = new URL(s)
    if (!url.port) url.port = '8787'
    return url.origin
  } catch {
    return null
  }
}

/** Parse a pairing link: hermescompanion://pair?host=<host:port>&token=<token> (QR code). */
export function parsePairingPayload(text: string): { baseUrl: string; token: string } | null {
  const m = text.trim().match(/^(?:hermescompanion|hc):\/\/pair\?(.+)$/)
  if (!m) return null
  const params = new URLSearchParams(m[1])
  const host = params.get('host')
  const token = params.get('token')
  const baseUrl = host ? normalizeBaseUrl(host) : null
  return baseUrl && token ? { baseUrl, token } : null
}

/**
 * Web only: the bridge serves this app, so its origin is the bridge. A `#pair=<token>` fragment
 * (printed in the bridge banner) pairs without typing; `boot-pair` already lifted it out of the URL.
 */
export function webAutoPair(): Pairing | null {
  const boot = globalThis.__HERMES_BOOT_PAIR__
  if (Platform.OS !== 'web' || !boot) return null
  return { baseUrl: boot.origin, token: boot.token, pairedAt: Date.now() }
}

/** Web only: the origin this page was served from, to prefill the bridge address. */
export function webOrigin(): string {
  return Platform.OS === 'web' && typeof window !== 'undefined' && /^https?:/.test(window.location.origin) ? window.location.origin : ''
}
