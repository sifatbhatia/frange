import type { Segment } from '../../lynx/src/ui/store.js'
import { chatReducer as sharedReducer, initialChatState as sharedState, settleActivity, syncPrompts, type ChatAction as SharedAction } from '../../lynx/src/ui/store.js'
import type { PendingPrompt } from '../../lynx/src/data/index.js'

export interface ChatState {
  segments: Segment[]
  running: boolean
  outcome?: 'complete' | 'stopped'
  reasoning: boolean
  workLabel?: string
  error: string | null
  metrics: TurnMetrics | null
}

export interface TurnMetrics {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheHitPct?: number
  durationMs?: number
}

export type ChatAction =
  | { type: 'reset' }
  | { type: 'load'; segments: Segment[]; running: boolean }
  | { type: 'append'; segment: Segment }
  | { type: 'removeSteer'; id: string }
  | { type: 'activity'; id: string; role: 'card' | 'browser'; text: string }
  | { type: 'delta'; id: string; text: string }
  | { type: 'textEnd' }
  | { type: 'reasoningDelta'; id: string; text: string }
  | { type: 'reasoning'; active: boolean }
  | Extract<SharedAction, { type: 'reaction' | 'workLabel' }>
  | { type: 'tool'; id: string; name: string }
  | { type: 'toolArgs'; id: string; delta: string }
  | { type: 'toolResult'; id: string; result: string }
  | { type: 'prompt'; id: string; args: string }
  | { type: 'promptSettled'; id: string }
  | { type: 'metrics'; value: TurnMetrics }
  | { type: 'running'; value: boolean }
  | { type: 'syncPrompts'; prompts: PendingPrompt[] }
  | { type: 'clearErrors' }
  | { type: 'detached' }
  | { type: 'finish' }
  | { type: 'stop' }
  | { type: 'error'; text: string }

export const initialChatState: ChatState = { segments: [], running: false, reasoning: false, error: null, metrics: null }

function mapSegment(segments: Segment[], id: string, update: (segment: Segment) => Segment): Segment[] {
  const index = segments.findLastIndex(segment => segment.id === id)
  if (index < 0) return segments
  const next = segments.slice()
  next[index] = update(next[index])
  return next
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'reset':
      return { ...initialChatState }
    case 'load':
      return { ...initialChatState, segments: action.running ? action.segments : action.segments.map(settleActivity),
        running: action.running, metrics: state.metrics }
    case 'append':
      return { ...state, segments: [...state.segments, action.segment] }
    case 'removeSteer':
      return { ...state, segments: state.segments.filter(row => row.id !== action.id) }
    case 'reaction': {
      const { segments } = sharedReducer({ ...sharedState, segments: state.segments }, action)
      return segments === state.segments ? state : { ...state, segments }
    }
    case 'workLabel':
      return { ...state, workLabel: action.text }
    case 'activity': {
      const existing = state.segments.find(item => item.id === action.id)
      if (existing?.kind === 'message' && existing.text === action.text) return state
      const card: Segment = { kind: 'message', id: action.id, role: action.role, text: action.text }
      return { ...state, reasoning: false, workLabel: undefined, segments: existing
        ? mapSegment(state.segments, action.id, () => card) : [...state.segments, card] }
    }
    case 'delta':
    case 'reasoningDelta': {
      const { segments, reasoning, workLabel } = sharedReducer({ ...sharedState, ...state }, action)
      return { ...state, segments, reasoning, workLabel }
    }
    case 'textEnd':
      return { ...state, segments: state.segments.map(segment => segment.kind === 'message' && segment.streaming ? { ...segment, streaming: false } : segment) }
    case 'reasoning':
      return { ...state, reasoning: action.active }
    case 'tool':
      if (state.segments.some(segment => segment.id === action.id)) return state
      return { ...state, workLabel: undefined, segments: [...state.segments, { id: action.id, kind: 'tool', name: action.name, result: '', status: 'running' }] }
    case 'toolArgs':
      return {
        ...state,
        segments: mapSegment(state.segments, action.id, segment =>
          segment.kind === 'tool' ? { ...segment, args: (segment.args ?? '') + action.delta } : segment),
      }
    case 'toolResult':
      return {
        ...state,
        segments: mapSegment(state.segments, action.id, segment =>
          segment.kind === 'tool' ? { ...segment, result: action.result, status: 'complete', pending: false } : segment),
      }
    case 'prompt':
      return {
        ...state,
        segments: mapSegment(state.segments, action.id, segment =>
          segment.kind === 'tool' ? { ...segment, prompt: action.args, pending: true } : segment),
      }
    case 'promptSettled':
      return {
        ...state,
        segments: mapSegment(state.segments, action.id, segment =>
          segment.kind === 'tool' ? { ...segment, pending: false, status: 'complete' } : segment),
      }
    case 'syncPrompts':
      return { ...state, segments: syncPrompts(state.segments, action.prompts) }
    case 'clearErrors':
      return { ...state, error: null, metrics: null }
    case 'metrics':
      return { ...state, metrics: action.value }
    case 'running':
      return { ...state, running: action.value, outcome: undefined }
    case 'detached':
      // A dropped stream is not completion. Keep outstanding decisions for the live status poll.
      return { ...state, reasoning: false, workLabel: undefined, segments: state.segments.map(settleActivity) }
    case 'error':
    case 'stop':
    case 'finish':
      return {
        ...state, running: false, reasoning: false, workLabel: undefined,
        outcome: action.type === 'stop' ? 'stopped' : action.type === 'finish' && state.running ? 'complete' : undefined,
        error: action.type === 'error' ? action.text : state.error,
        segments: state.segments.map(segment => {
          if (segment.kind === 'message' && segment.streaming) return { ...segment, streaming: false }
          if (segment.kind === 'tool' && segment.status === 'running') return { ...segment, status: 'complete', pending: false }
          return settleActivity(segment)
        }),
      }
    default:
      return state
  }
}
