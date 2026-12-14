export type Segment =
  | { id: string; kind: 'message'; role: 'user' | 'assistant' | 'reasoning'; text: string; streaming?: boolean }
  | { id: string; kind: 'tool'; name: string; result: string; status: 'running' | 'complete'; prompt?: boolean }

export interface ChatState {
  segments: Segment[]
  running: boolean
  startedAt: number | null
  error: string | null
}

export const initialChatState: ChatState = { segments: [], running: false, startedAt: null, error: null }

export type ChatAction =
  | { type: 'send'; text: string }
  | { type: 'stop' }
  | { type: 'append'; segment: Segment }
  | { type: 'delta'; id: string; text: string }
  | { type: 'tool'; id: string; name: string }
  | { type: 'toolResult'; id: string; result: string }
  | { type: 'error'; text: string }
  | { type: 'finish' }
  | { type: 'clear' }
  | { type: 'hydrate'; segments: Segment[]; running: boolean }

/** Pure, so the whole transcript's behaviour is testable without a runtime. */
export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'send':
      return action.text.trim()
        ? {
            ...state,
            error: null,
            segments: [...state.segments, { id: `u-${Date.now()}`, kind: 'message', role: 'user', text: action.text.trim() }],
            running: true,
            startedAt: state.startedAt ?? Date.now(),
          }
        : state
    case 'stop':
      return { ...state, running: false }
    case 'append':
      return { ...state, segments: [...state.segments, action.segment] }
    case 'delta':
      return {
        ...state,
        segments: state.segments.map((s) => (s.id === action.id && s.kind === 'message' ? { ...s, text: s.text + action.text } : s)),
      }
    case 'tool':
      return state.segments.some((s) => s.id === action.id)
        ? state
        : { ...state, segments: [...state.segments, { id: action.id, kind: 'tool', name: action.name, result: '', status: 'running' }] }
    case 'toolResult':
      return {
        ...state,
        segments: state.segments.map((s) => (s.id === action.id && s.kind === 'tool' ? { ...s, result: action.result, status: 'complete' } : s)),
      }
    case 'error':
      return { ...state, error: action.text, running: false }
    case 'finish':
      return { ...state, running: false, segments: state.segments.map((s) => (s.kind === 'message' ? { ...s, streaming: false } : s)) }
    case 'clear':
      return initialChatState
    case 'hydrate':
      return { ...state, segments: action.segments, running: action.running, error: null }
  }
}

/** One row of the `/api/threads/open` message projection. */
export interface ThreadHistoryMessage {
  id?: string
  role?: string
  content?: string
  toolCalls?: Array<{ id?: string; function?: { name?: string; arguments?: unknown } }>
  toolCallId?: string
  contentPending?: boolean
}

/**
 * Maps the gateway's stored message rows to transcript segments. Activity and system rows
 * are not conversation content; tool results join their call by toolCallId. The trailing
 * `[Companion app]` environment note the bridge appends to a thread's first prompt is
 * private to the agent and never shown.
 */
export function historyToSegments(messages: ThreadHistoryMessage[]): Segment[] {
  const toolResults = new Map<string, string>()
  for (const message of messages) {
    if (message.role === 'tool' && message.toolCallId) {
      toolResults.set(message.toolCallId, message.contentPending ? '' : (message.content ?? ''))
    }
  }
  const segments: Segment[] = []
  let n = 0
  for (const message of messages) {
    const id = message.id ?? `h-${n++}`
    switch (message.role) {
      case 'user': {
        const text = (message.content ?? '').split('\n\n[Companion app]')[0]!.trimEnd()
        if (text.trim()) segments.push({ id, kind: 'message', role: 'user', text })
        break
      }
      case 'reasoning':
        if (message.content) segments.push({ id, kind: 'message', role: 'reasoning', text: message.content })
        break
      case 'assistant': {
        if (message.content) segments.push({ id, kind: 'message', role: 'assistant', text: message.content })
        for (const call of message.toolCalls ?? []) {
          const callId = call.id ?? `${id}-tc-${n++}`
          segments.push({ id: callId, kind: 'tool', name: call.function?.name ?? 'tool', result: toolResults.get(callId) ?? '', status: 'complete' })
        }
        break
      }
      default:
        break
    }
  }
  return segments
}