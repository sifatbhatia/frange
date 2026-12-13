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
  }
}