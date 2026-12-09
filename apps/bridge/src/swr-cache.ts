/**
 * Tiny in-memory stale-while-revalidate cache with in-flight request deduplication.
 * Keeps sidebar list routes (/api/sessions, /api/bots, /api/rooms) sub-15ms after first load
 * while still refreshing in the background and clearing immediately on mutations.
 */
interface CacheEntry<T> {
  value: T
  at: number
}

export class SwrCache {
  private readonly entries = new Map<string, CacheEntry<unknown>>()
  private readonly inflight = new Map<string, Promise<unknown>>()

  async get<T>(key: string, freshMs: number, staleMs: number, load: () => Promise<T>): Promise<T> {
    const now = Date.now()
    const hit = this.entries.get(key) as CacheEntry<T> | undefined
    if (hit) {
      const age = now - hit.at
      if (age < freshMs) return hit.value
      if (age < staleMs) {
        this.refresh(key, load).catch(() => { /* keep stale value on transient failure */ })
        return hit.value
      }
    }
    return this.refresh(key, load)
  }

  private refresh<T>(key: string, load: () => Promise<T>): Promise<T> {
    const running = this.inflight.get(key) as Promise<T> | undefined
    if (running) return running
    const p = load()
      .then(value => {
        this.entries.set(key, { value, at: Date.now() })
        return value
      })
      .finally(() => {
        if (this.inflight.get(key) === p) this.inflight.delete(key)
      })
    this.inflight.set(key, p)
    return p
  }

  invalidate(prefix: string) {
    for (const key of this.entries.keys()) {
      if (key === prefix || key.startsWith(`${prefix}:`)) this.entries.delete(key)
    }
  }
}
