import type { ChatState } from '../ui/store.js'

/**
 * The conversation loader must never flash on instant opens: it appears only once `active`
 * has stayed true for the delay, and disappears the moment active goes false (the caller
 * nulls activeSinceMs then, so this is false immediately).
 */
export function shouldShowConversationLoader(activeSinceMs: number | null, nowMs: number, delayMs = 250): boolean {
  return activeSinceMs !== null && nowMs - activeSinceMs >= delayMs
}

export type BridgePhase = 'connecting' | 'connected' | 'disconnected' | 'reconnecting'

export function statusSlots(bridge: BridgePhase, state: ChatState) {
  const phase = agentPhase(state)
  const inline = phase === 'tool' || (phase === 'working' && state.reasoning)
  return {
    header: bridge !== 'connected' || inline || !phase ? bridge : phase,
    transcript: bridge === 'connected' && inline ? phase : null,
  }
}

export function agentPhase(state: ChatState): ChatState['outcome'] | 'tool' | 'working' | 'streaming' | 'approval' | 'question' {
  if (!state.running) return state.outcome
  let tool = false
  let replying = false
  for (let i = state.segments.length - 1; i >= 0; i--) {
    const segment = state.segments[i]!
    if (segment.kind === 'message') {
      if (segment.role === 'user') break
      if (segment.role === 'assistant' && segment.streaming) replying = true
    } else if (segment.status === 'running') {
      if (segment.name === 'hermes_prompt_clarify') return 'question'
      if (segment.name.startsWith('hermes_prompt_') || segment.prompt) return 'approval'
      tool = true
    }
  }
  return tool ? 'tool' : replying ? 'streaming' : 'working'
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** "sunday, 14 december" — lowercase per brand voice, no Intl dependency assumptions. */
export function brandDateLabel(date: Date): string {
  return `${DAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}`
}
