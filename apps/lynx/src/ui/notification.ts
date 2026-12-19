import type { Destination } from '../data/index.js'

// A notification open payload is JSON queued by the native shell:
// { nonce, threadId, selection, title }. The selection prefix decides which
// conversation surface owns the thread; anything unrecognized falls back to a
// plain thread opened by its id.
export function notificationDestination(raw: string): Destination | null {
  let payload: { threadId?: unknown; selection?: unknown; title?: unknown }
  try {
    payload = JSON.parse(raw)
  } catch {
    return null
  }
  if (!payload || typeof payload !== 'object') return null
  const threadId = typeof payload.threadId === 'string' ? payload.threadId : ''
  if (!threadId.trim()) return null
  const selection = typeof payload.selection === 'string' ? payload.selection : ''
  const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title : 'Interfrange'
  if (selection.startsWith('bot:')) {
    const profile = selection.slice('bot:'.length)
    if (profile) return { kind: 'bot', id: profile, title, recipient: profile }
  }
  if (selection.startsWith('agentThread:')) {
    const id = selection.slice('agentThread:'.length)
    if (id) return { kind: 'agent', id, title, recipient: 'Hermes' }
  }
  if (selection.startsWith('session:')) {
    const id = selection.slice('session:'.length)
    if (id) return { kind: 'thread', id, title, recipient: 'Hermes' }
  }
  return { kind: 'thread', id: threadId, title, recipient: 'Hermes' }
}

// The nonce dedupes repeat deliveries of one tap across init data and global props.
export function notificationNonce(raw: string): string {
  try {
    const payload = JSON.parse(raw) as { nonce?: unknown }
    return typeof payload?.nonce === 'string' ? payload.nonce : ''
  } catch {
    return ''
  }
}
