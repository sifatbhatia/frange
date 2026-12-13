export type Segment =
  | { id: string; kind: 'message'; role: 'user' | 'assistant' | 'reasoning'; text: string; streaming?: boolean }
  | { id: string; kind: 'tool'; name: string; result: string; status: 'running' | 'complete'; prompt?: boolean }

export interface ChatState {
  segments: Segment[]
  running: boolean
  startedAt: number | null
}

export const initialChatState: ChatState = { segments: [], running: false, startedAt: null }

export type ChatAction =
  | { type: 'send'; text: string }
  | { type: 'stop' }
  | { type: 'append'; segment: Segment }
  | { type: 'delta'; id: string; text: string }
  | { type: 'finish' }
  | { type: 'clear' }

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'send':
      return action.text.trim()
        ? { ...state, segments: [...state.segments, { id: `u-${Date.now()}`, kind: 'message', role: 'user', text: action.text.trim() }], running: true, startedAt: Date.now() }
        : state
    case 'stop': return { ...state, running: false }
    case 'append': return { ...state, segments: [...state.segments, action.segment] }
    case 'delta': return { ...state, segments: state.segments.map((s) => s.id === action.id && s.kind === 'message' ? { ...s, text: s.text + action.text } : s) }
    case 'finish': return { ...state, running: false, segments: state.segments.map((s) => s.kind === 'message' ? { ...s, streaming: false } : s) }
    case 'clear': return initialChatState
  }
}
