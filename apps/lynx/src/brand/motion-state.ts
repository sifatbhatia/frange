import type { ChatState } from '../ui/store.js'

/**
 * The conversation loader must never flash on instant opens: it appears only once `active`
 * has stayed true for the delay, and disappears the moment active goes false (the caller
 * nulls activeSinceMs then, so this is false immediately).
 */
export function shouldShowConversationLoader(activeSinceMs: number | null, nowMs: number, delayMs = 250): boolean {
  return activeSinceMs !== null && nowMs - activeSinceMs >= delayMs
}

/**
 * The phase loop is the "working" pulse. It hands off when streaming text or a pending
 * approval takes over the bottom of the transcript, and never shows outside a run.
 */
export function showPhaseLoop(state: ChatState): boolean {
  if (!state.running) return false
  if (state.segments.some((s) => s.kind === 'tool' && s.prompt && s.status === 'running')) return false
  const latest = state.segments[state.segments.length - 1]
  if (latest && latest.kind === 'message' && (latest.role === 'assistant' || latest.role === 'reasoning') && latest.streaming) return false
  return true
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** "sunday, 14 december" — lowercase per brand voice, no Intl dependency assumptions. */
export function brandDateLabel(date: Date): string {
  return `${DAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}`
}
