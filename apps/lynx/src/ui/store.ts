import type { PendingPrompt } from '../data/index.js'

export type Segment =
  | { id: string; kind: 'message'; role: 'user' | 'assistant' | 'reasoning' | 'notice' | 'card' | 'browser'; text: string; detail?: string; streaming?: boolean; media?: string; reactions?: string[]; rowId?: number; fusion?: boolean }
  | { id: string; kind: 'tool'; name: string; result: string; status: 'running' | 'complete' | 'interrupted'; prompt?: string; args?: string; pending?: boolean }

export interface ChatState {
  reasoning: boolean
  workLabel?: string
  outcome: 'complete' | 'stopped' | 'error' | null
  segments: Segment[]
  running: boolean
  startedAt: number | null
  error: string | null
}

export function transcriptRows(segments: Segment[]) {
  const rows: Array<Segment | { kind: 'work'; id: string; entries: Segment[] }> = []
  for (const item of segments) {
    // Never fold an actionable prompt or merge across an actual reply.
    if (item.kind === 'tool' ? !item.prompt : item.role === 'reasoning') {
      const last = rows[rows.length - 1]
      if (last?.kind === 'work') last.entries.push(item)
      else rows.push({ kind: 'work', id: `work-${item.id}`, entries: [item] })
    } else rows.push(item)
  }
  return rows
}

export const initialChatState: ChatState = { segments: [], running: false, reasoning: false, startedAt: null, error: null, outcome: null }

function canonicalSegment(prompt: PendingPrompt): Extract<Segment, { kind: 'tool' }> {
  return {
    id: `canonical-${prompt.prompt_id}`,
    kind: 'tool',
    name: `hermes_prompt_${prompt.kind}`,
    result: '',
    status: 'running',
    prompt: JSON.stringify({ ...prompt, promptId: prompt.prompt_id, canonical: true }),
  }
}

/**
 * Reconcile rendered prompt rows with the canonical snapshot. Undefined means the
 * gateway does not know the field and nothing changes. A streamed canonical tool has
 * a run prefix; poll snapshots do not. Stale pending rows drop on authoritative reads,
 * locally answered ones stay settled even while the snapshot lags behind the answer,
 * and unrelated tool rows are never removed. Returns the identical array when nothing
 * actually changed so memoized rows survive every poll.
 */
export function syncPrompts(segments: Segment[], prompts?: PendingPrompt[]): Segment[] {
  if (prompts === undefined) return segments
  const seen = new Set<string>()
  const wanted = new Map<string, PendingPrompt>()
  for (const prompt of prompts) {
    if (!prompt?.prompt_id || seen.has(prompt.prompt_id)) continue
    seen.add(prompt.prompt_id)
    wanted.set(`canonical-${prompt.prompt_id}`, prompt)
  }

  const present = new Set<string>()
  const out: Segment[] = []
  for (const s of segments) {
    const key = s.kind === 'tool' && s.name.startsWith('hermes_prompt_')
      ? /(?:^|-tool-)(canonical-.+)$/.exec(s.id)?.[1] : undefined
    if (key && s.kind === 'tool') {
      const snap = wanted.get(key)
      if (!snap) {
        if (s.status !== 'running') out.push(s)
        continue
      }
      if (present.has(key)) continue
      if (s.status === 'complete') {
        let generation: number | undefined
        try { generation = JSON.parse(s.prompt ?? '{}')?.execution_generation } catch { /* legacy tool */ }
        if (generation === undefined || snap.execution_generation === undefined || generation === snap.execution_generation) {
          // Locally answered while the snapshot lags: never resurrect that decision.
          out.push(s)
          present.add(key)
          continue
        }
      }
      present.add(key)
      const fresh = canonicalSegment(snap)
      out.push(s.status === 'running' && s.prompt === fresh.prompt ? s : { ...fresh, id: s.id })
      continue
    }
    out.push(s)
  }
  for (const [id, snap] of wanted) {
    if (!present.has(id)) out.push(canonicalSegment(snap))
  }
  return out.length === segments.length && out.every((s, i) => s === segments[i]) ? segments : out
}

export type ChatAction =
  | { type: 'send'; text: string; media?: string }
  | { type: 'card'; id: string; content: object; variant?: 'browser' | 'card' }
  | { type: 'reaction'; value: ReactionUpdate }
  | { type: 'stop' }
  | { type: 'interruptFailed'; text: string }
  | { type: 'append'; segment: Segment }
  | { type: 'delta'; id: string; text: string }
  | { type: 'textEnd' }
  | { type: 'reasoning'; active: boolean }
  | { type: 'reasoningDelta'; id: string; text: string }
  | { type: 'workLabel'; text: string }
  | { type: 'tool'; id: string; name: string }
  | { type: 'toolArgs'; id: string; delta: string }
  | { type: 'prompt'; id: string; args: string }
  | { type: 'toolResult'; id: string; result: string }
  | { type: 'removeSteer'; id: string }
  | { type: 'syncPrompts'; prompts?: PendingPrompt[] }
  | { type: 'error'; text: string }
  | { type: 'finish' }
  | { type: 'clear' }
  | { type: 'hydrate'; segments: Segment[]; running: boolean }

export function activityContent(text: string): Record<string, unknown> | null {
  try {
    const content = JSON.parse(text)
    return content && typeof content === 'object' ? content : null
  } catch { return null }
}

// Stop and disconnect can arrive before the last activity snapshot. Freeze
// those rows in place so a later turn cannot revive a previous browser.
export function settleActivity(row: Segment): Segment {
  if (row.kind !== 'message' || (row.role !== 'browser' && row.role !== 'card')) return row
  const content = activityContent(row.text)
  if (row.role === 'browser' && content?.active === true) {
    return { ...row, text: JSON.stringify({ ...content, active: false }) }
  }
  if (row.role === 'card' && content?.status === 'building') {
    return { id: row.id, kind: 'message', role: 'notice', text: 'This card was not completed.' }
  }
  return row
}

function settleRow(row: Segment): Segment {
  if (row.kind === 'message' && row.streaming) return { ...row, streaming: false }
  if (row.kind === 'tool' && row.status === 'running') return { ...row, status: 'interrupted' }
  return settleActivity(row)
}

/** Pure, so the whole transcript's behaviour is testable without a runtime. */
export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'send':
      return action.text.trim() || action.media
        ? {
            ...state,
            error: null,
            outcome: null,
            reasoning: false,
            workLabel: undefined,
            segments: [...state.segments, { id: `u-${Date.now()}`, kind: 'message', role: 'user', text: action.text.trim(), media: action.media }],
            running: true,
            startedAt: state.startedAt ?? Date.now(),
          }
        : state
    case 'card': {
      const role = action.variant === 'browser' ? 'browser' as const : 'card' as const
      const text = JSON.stringify(action.content)
      const index = state.segments.findIndex(s => s.kind === 'message' && s.role === role && s.id === action.id)
      // A settled browser snapshot re-polled with identical content changes nothing: returning
      // the same state keeps memoized rows, transcript keys and any in-progress typing intact.
      if (index >= 0 && !state.reasoning) {
        const existing = state.segments[index]
        if (existing.kind === 'message' && existing.text === text) return state
      }
      const card: Segment = { kind: 'message', role, id: action.id, text }
      const segments = state.segments.slice()
      if (index < 0) segments.push(card)
      else segments[index] = card
      return { ...state, reasoning: false, segments }
    }
    case 'reaction': {
      const { rowId, role = 'user', reactions } = action.value
      if (!Array.isArray(reactions) || (role !== 'user' && role !== 'assistant')) return state
      let target = -1
      let latest = -1
      let max = -1
      state.segments.forEach((s, i) => {
        if (s.kind !== 'message') return
        const id = s.rowId ?? Number(/^h-(\d+)/.exec(s.id)?.[1] ?? -1)
        max = Math.max(id, max)
        if (s.role !== role) return
        if (id === rowId) target = i
        if (id < 0) latest = i
      })
      if (target < 0 && (rowId == null || rowId > max)) target = latest
      if (target < 0) return state
      const segments = state.segments.slice()
      const item = segments[target]
      if (item.kind === 'message') segments[target] = { ...item, rowId: rowId ?? item.rowId, reactions: emojis(reactions) }
      return { ...state, segments }
    }
    case 'interruptFailed':
      return { ...state, error: action.text }
    case 'append':
      return { ...state, reasoning: false, segments: [...state.segments, action.segment] }
    case 'reasoning':
      return state.reasoning === action.active ? state : { ...state, reasoning: action.active }
    case 'workLabel':
      return { ...state, workLabel: action.text, reasoning: !!action.text }
    case 'reasoningDelta':
    case 'delta': {
      if (!state.running || !action.text) return state
      const reasoning = action.type === 'reasoningDelta'
      const segments = state.segments.slice()
      // A queued steer may be below the still-open reply.
      let index = segments.length - 1
      while (index >= 0 && segments[index].id !== action.id) index--
      const existing = segments[index]
      if (existing?.kind === 'message') {
        segments[index] = { ...existing, text: existing.text + action.text }
      } else if (reasoning) {
        segments.push({ kind: 'message', role: 'reasoning', id: action.id, text: action.text })
      } else {
        segments.push({ kind: 'message', role: 'assistant', id: action.id, text: action.text, streaming: true })
      }
      return { ...state, reasoning, workLabel: reasoning ? state.workLabel : undefined, segments }
    }
    case 'textEnd':
      return { ...state, segments: state.segments.map(s => s.kind === 'message' && s.streaming ? { ...s, streaming: false } : s) }
    case 'tool':
      return state.segments.some((s) => s.id === action.id)
        ? state
        : { ...state, reasoning: false, workLabel: undefined, segments: [...state.segments, { id: action.id, kind: 'tool', name: action.name, result: '', status: 'running' }] }
    case 'toolArgs':
      return { ...state, segments: state.segments.map(s => s.kind === 'tool' && s.id === action.id ? { ...s, args: (s.args ?? '') + action.delta } : s) }
    case 'toolResult':
      return {
        ...state,
        segments: state.segments.map((s) => (s.id === action.id && s.kind === 'tool' ? { ...s, result: action.result, status: 'complete' } : s)),
      }
    case 'prompt':
      return { ...state, segments: state.segments.map(s => s.kind === 'tool' && s.id === action.id ? { ...s, prompt: action.args } : s) }
    case 'syncPrompts': {
      const segments = syncPrompts(state.segments, action.prompts)
      return segments === state.segments ? state : { ...state, segments }
    }
    case 'removeSteer': {
      const index = state.segments.findIndex(s => s.id === action.id && s.kind === 'message' && s.role === 'user')
      if (index < 0) return state
      const segments = state.segments.slice()
      segments.splice(index, 1)
      return { ...state, segments }
    }
    case 'stop':
    case 'error':
    case 'finish': {
      if (action.type === 'finish' && !state.running) return state
      const outcome = action.type === 'stop' ? 'stopped' : action.type === 'error' ? 'error' : 'complete'
      return { ...state, outcome, error: action.type === 'error' ? action.text : null,
        running: false, reasoning: false, workLabel: undefined, startedAt: null, segments: state.segments.map(settleRow) }
    }
    case 'clear':
      return initialChatState
    case 'hydrate':
      return { ...initialChatState, segments: action.running ? action.segments : action.segments.map(settleRow), running: action.running }
  }
}

interface ReactionUpdate { rowId?: number | null; role?: string; reactions?: Array<{ emoji?: string }> }
function emojis(list: NonNullable<ReactionUpdate['reactions']>) {
  return list.flatMap(item => typeof item?.emoji === 'string' && item.emoji.trim() ? [item.emoji] : [])
}

export function splitUserMessage(content: string) {
  const lines: string[] = []
  const media = new Set<string>()
  const [body, context] = content.split('\n\n[Companion app]')[0].split(/---\s*Attached Context\s*---/)
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*!?\[[^\]]*\]\(frange-media:[^\s)]+\)\s*$/.test(line) || /^(?:@file:|\[User attached (?:image|file): )/.test(line)) media.add(line.trim())
    else lines.push(line)
  }
  if (context) for (const line of context.split(/\r?\n/)) if (line.startsWith('@file:')) media.add(line)
  return { text: lines.join('\n').trimEnd(), ...(media.size ? { media: [...media].join('\n') } : {}) }
}

/** One row of the `/api/threads/open` message projection. */
export interface ThreadHistoryMessage {
  reactions?: ReactionUpdate['reactions']
  activityType?: string
  activityContent?: object
  id?: string
  role?: string
  content?: string
  toolCalls?: Array<{ id?: string; function?: { name?: string; arguments?: unknown } }>
  toolCallId?: string
  contentPending?: boolean
  summary?: string
  detail?: string
}

/**
 * Only projected machinery notices are visible, never raw system content.
 * Tool results join their call by toolCallId. The trailing
 * `[Companion app]` environment note the bridge appends to a thread's first prompt is
 * private to the agent and never shown.
 */
export function historyToSegments(messages: ThreadHistoryMessage[], running = false): Segment[] {
  const toolResults = new Map<string, string>()
  const deferred = new Set<string>()
  for (const message of messages) {
    if (message.role === 'tool' && message.toolCallId) {
      toolResults.set(message.toolCallId, message.contentPending ? '' : (message.content ?? ''))
      if (message.contentPending) deferred.add(message.toolCallId)
    }
  }
  const segments: Segment[] = []
  let n = 0
  for (const message of messages) {
    const id = message.id ?? `h-${n++}`
    switch (message.role) {
      case 'activity':
        if (message.activityType === 'open-generative-ui' && message.activityContent)
          segments.push({ id, kind: 'message', role: 'card', text: JSON.stringify(message.activityContent) })
        if (message.activityType === 'hermes-browser-live' && message.activityContent)
          segments.push({ id, kind: 'message', role: 'browser', text: JSON.stringify(message.activityContent) })
        break
      case 'system':
        if (message.summary || message.detail) segments.push({ id, kind: 'message', role: 'notice',
          text: message.summary || 'Background notice', detail: message.detail })
        break
      case 'user': {
        const body = splitUserMessage(message.content ?? '')
        if (body.text.trim() || body.media) segments.push({ id, kind: 'message', role: 'user', ...body,
          ...(message.reactions ? { reactions: emojis(message.reactions) } : {}) })
        break
      }
      case 'reasoning':
        if (message.content) segments.push({ id, kind: 'message', role: 'reasoning', text: message.content })
        break
      case 'assistant': {
        if (message.content) segments.push({ id, kind: 'message', role: 'assistant', text: message.content })
        for (const call of message.toolCalls ?? []) {
          const callId = call.id ?? `${id}-tc-${n++}`
          const name = call.function?.name ?? 'tool'
          const args = call.function?.arguments
          const pending = running && name.startsWith('hermes_prompt_') && !toolResults.has(callId)
          const input = typeof args === 'string' ? args : JSON.stringify(args)
          segments.push({ id: callId, kind: 'tool', name, result: toolResults.get(callId) ?? '',
            ...(input && input !== '{}' && !name.startsWith('hermes_prompt_') ? { args: input } : {}),
            ...(deferred.has(callId) ? { pending: true } : {}),
            status: pending ? 'running' : 'complete',
            ...(pending ? { prompt: typeof args === 'string' ? args : JSON.stringify(args) } : {}) })
        }
        break
      }
      default:
        break
    }
  }
  return segments
}