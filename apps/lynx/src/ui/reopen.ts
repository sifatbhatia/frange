import { reconnectDelay, type OpenedThread } from '../data/index.js'

/** Auth and permanent client errors end the watch; everything transient retries. */
export function retriableOpen(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status
  if (status === undefined) return true
  return status === 408 || status === 429 || status >= 500
}

/**
 * Open a conversation and keep trying while the gateway restarts behind the edge.
 *
 * - The first load runs immediately; later attempts are one at a time, reconnectDelay apart.
 * - A cached fallback is handed to `cached` at most once per watch (and only with a real
 *   messages array); a missing threadId there is the shape of the cache, not a failure.
 * - A healthy read ends the watch through `ready`; a malformed non-fallback one or a
 *   permanent error ends it through `failed`. Auth and other 4xx never retry.
 * - The returned cleanup abandons any in-flight response and a pending retry timer.
 */
export function watchConversation(
  load: () => Promise<OpenedThread>,
  ready: (open: OpenedThread) => void,
  cached: (open: OpenedThread) => void,
  failed: (error: unknown) => void,
  retrying?: (error: unknown) => void,
): () => void {
  let live = true
  let settled = false
  let cacheShown = false
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const again = () => {
    timer = setTimeout(() => { void tryLoad() }, reconnectDelay(attempt++))
  }

  const tryLoad = async () => {
    if (!live || settled) return
    try {
      const open = await load()
      if (!live || settled) return
      if (open?.offlineFallback) {
        if (!cacheShown && Array.isArray(open.messages)) {
          cacheShown = true
          cached(open)
        }
        again()
        return
      }
      if (!open?.threadId || !Array.isArray(open.messages)) {
        settled = true
        failed(new Error('Could not open this conversation.'))
        return
      }
      settled = true
      ready(open)
    } catch (error) {
      if (!live || settled) return
      if (retriableOpen(error)) {
        retrying?.(error)
        again()
        return
      }
      settled = true
      failed(error)
    }
  }

  void tryLoad()
  return () => {
    live = false
    if (timer) clearTimeout(timer)
  }
}
