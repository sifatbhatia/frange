/**
 * Drafts and notes live in sessionStorage, scoped by bridge origin and destination, and
 * degrade to memory when storage is unavailable (private modes, disabled storage).
 * They contain user text only — never the token, never a URL with credentials.
 */

const memory = new Map<string, string>()

function store(): Storage | null {
  try {
    const probe = '__if_probe__'
    sessionStorage.setItem(probe, '1')
    sessionStorage.removeItem(probe)
    return sessionStorage
  } catch {
    return null
  }
}

export function scopedKey(baseUrl: string, kind: 'draft' | 'notes', destination: string): string {
  let origin = baseUrl
  try { origin = new URL(baseUrl).origin } catch { /* keep raw */ }
  return `interfrange:${kind}:${origin}:${destination}`
}

export function readScoped(key: string): string {
  try {
    return store()?.getItem(key) ?? memory.get(key) ?? ''
  } catch {
    return memory.get(key) ?? ''
  }
}

export function writeScoped(key: string, value: string): void {
  try {
    const target = store()
    if (target) {
      if (value) target.setItem(key, value)
      else target.removeItem(key)
      return
    }
  } catch { /* fall through to memory */ }
  if (value) memory.set(key, value)
  else memory.delete(key)
}
