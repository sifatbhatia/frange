/**
 * One prompt to a coding agent, as an AG-UI run: the agent's streamed ACP updates (thoughts, text, tool calls,
 * plans, permission questions) become the same events a Hermes turn produces, so every app renders them unchanged.
 */
import { randomUUID } from 'node:crypto'
import { EventType, type BaseEvent, type RunAgentInput } from '@ag-ui/client'
import type { Json } from './acp.js'
import type { RunSink } from './agents.js'
import type { BridgeCore } from './core.js'
import { rewriteAgentMedia, saveMediaBlob } from './media.js'
import type { ThreadRecord } from './sessions.js'
import { advanceSegment, beginTools, emitStreamText, emitUiPieces, flushMedia, newTurnState, type Emit, type TurnTranslateState } from './translate.js'
import { AGENT_SURFACE_NOTE } from './ui-brief.js'

const now = () => Date.now()

/** Turns still running, by thread: a turn is stored when it ends, so an open in the meantime reads it from here. */
const inflight = new Map<string, () => Json[]>()

/** The running turn's rows so far (the question, and the reply and tool calls up to now); empty when idle. */
export const inflightRows = (threadId: string): Json[] => inflight.get(threadId)?.() ?? []
const asRecord = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const firstString = (...values: unknown[]) => values.find((v): v is string => typeof v === 'string' && v.length > 0)

/** The text of the last user message (AG-UI content is a string or a list of parts). */
function promptText(input: RunAgentInput): { text: string; skippedFiles: boolean } {
  const last = [...input.messages].reverse().find(m => m.role === 'user')
  const content = (last as { content?: unknown } | undefined)?.content
  if (typeof content === 'string') return { text: content, skippedFiles: false }
  if (!Array.isArray(content)) return { text: '', skippedFiles: false }
  const parts = content as Json[]
  return {
    text: parts.filter(p => p.type === 'text').map(p => String(p.text ?? '')).join('\n'),
    skippedFiles: parts.some(p => p.type !== 'text'),
  }
}

const chunkText = (content: unknown): string => {
  const c = asRecord(content)
  return c.type === 'text' && typeof c.text === 'string' ? c.text : ''
}

/**
 * A non-text content block (image/audio/embedded resource/resource link) becomes the
 * markdown that drops it into the chat: blobs are cached by the bridge as servable
 * media, links to local files are upgraded later by the media rewrite. Text-only
 * embedded resources are the agent quoting context, not deliverables — skipped.
 */
function mediaBlockMarkdown(content: unknown): string | null {
  const c = asRecord(content)
  const blobName = (uri: unknown, fallback: string) => {
    const u = firstString(uri)
    const base = u ? decodeURIComponent(u.split('/').pop() ?? '').replace(/[\\?#].*$/, '') : ''
    return base || fallback
  }
  if (c.type === 'image' || c.type === 'audio') {
    const data = firstString(c.data)
    if (!data || data.length > 140_000_000) return null
    const mime = firstString(c.mimeType) ?? (c.type === 'image' ? 'image/png' : 'audio/mpeg')
    const saved = saveMediaBlob(Buffer.from(data, 'base64'), blobName(c.uri, c.type), mime)
    return saved?.md ?? null
  }
  if (c.type === 'resource') {
    const res = asRecord(c.resource)
    const blob = firstString(res.blob)
    if (!blob || blob.length > 140_000_000) return null
    const mime = firstString(res.mimeType) ?? 'application/octet-stream'
    const saved = saveMediaBlob(Buffer.from(blob, 'base64'), blobName(res.uri, 'file'), mime)
    return saved?.md ?? null
  }
  if (c.type === 'resource_link') {
    const uri = firstString(c.uri)
    if (!uri) return null
    const name = firstString(c.name) ?? blobName(uri, uri)
    return `[${name.replace(/[[\]]/g, '')}](${uri.includes(' ') ? `<${uri}>` : uri})`
  }
  return null
}

/** A short label for a tool call: the agent's own title when it is brief, otherwise its kind. */
function toolName(update: Json): string {
  const title = typeof update.title === 'string' ? update.title.replace(/\s+/g, ' ').trim() : ''
  const name = title && title.length <= 48 ? title : String(update.kind ?? 'tool')
  return `hermes_${name}`
}

/** What a finished tool call produced, as plain text (diffs shortened to a few lines). */
function resultText(update: Json): string {
  const lines: string[] = []
  for (const item of (Array.isArray(update.content) ? update.content : []) as Json[]) {
    if (item.type === 'content') lines.push(chunkText(item.content))
    else if (item.type === 'diff') {
      const oldLines = typeof item.oldText === 'string' && item.oldText ? String(item.oldText).split('\n').slice(0, 20).map(l => `- ${l}`) : []
      const newLines = String(item.newText ?? '').split('\n').slice(0, 20).map(l => `+ ${l}`)
      lines.push([`${String(item.path ?? 'file')}`, ...oldLines, ...newLines].join('\n'))
    } else if (item.type === 'terminal') lines.push(`terminal ${String(item.terminalId ?? '')}`)
  }
  const text = lines.filter(Boolean).join('\n')
  if (text) return text.slice(0, 100_000)
  const raw = update.rawOutput
  if (typeof raw === 'string' && raw) return raw.slice(0, 100_000)
  if (raw != null) return JSON.stringify(raw).slice(0, 100_000)
  return update.status === 'failed' ? 'failed' : ''
}

interface ToolCall {
  update: Json
  shown: boolean
}

interface Turn {
  state: TurnTranslateState
  emit: Emit
  tools: Map<string, ToolCall>
  onTitle: (title: string) => void
  /** The turn as stored rows, written to the thread's transcript when it ends. */
  rows: Json[]
  current: { kind: 'assistant' | 'reasoning'; row: Json } | null
  /** The agent's working directory — relative markdown link targets resolve against it. */
  cwd?: string
  /** Count of media segments emitted after tool results, for unique message ids. */
  mediaSeg: number
}

/** Grow the current stored text row, or start one when the kind of text changes. */
function addText(turn: Turn, kind: 'assistant' | 'reasoning', text: string) {
  if (turn.current?.kind !== kind) {
    const row: Json = { role: kind, id: randomUUID(), content: '', ts: now() / 1000 }
    turn.rows.push(row)
    turn.current = { kind, row }
  }
  turn.current.row.content = String(turn.current.row.content) + text
}

const hasInput = (update: Json) => {
  const raw = update.rawInput
  return raw != null && (typeof raw !== 'object' || Object.keys(raw as object).length > 0)
}

/** Show the tool card once there is something to show: agents often announce a call before they know its arguments. */
function showTool(turn: Turn, id: string) {
  const call = turn.tools.get(id)
  if (!call || call.shown) return
  call.shown = true
  const { state, emit } = turn
  const update = call.update
  const parent = beginTools(state, emit)
  emit({ type: EventType.TOOL_CALL_START, toolCallId: id, toolCallName: toolName(update), parentMessageId: parent, timestamp: now() } as BaseEvent)
  const args = hasInput(update) ? update.rawInput : Array.isArray(update.locations) && update.locations.length ? { locations: update.locations } : null
  const argText = args ? (typeof args === 'string' ? args : JSON.stringify(args)) : ''
  if (argText) emit({ type: EventType.TOOL_CALL_ARGS, toolCallId: id, delta: argText, timestamp: now() } as BaseEvent)
  emit({ type: EventType.TOOL_CALL_END, toolCallId: id, timestamp: now() } as BaseEvent)
  turn.current = null
  turn.rows.push({ role: 'assistant', id: randomUUID(), content: '', ts: now() / 1000, toolCalls: [{ id, type: 'function', function: { name: toolName(update), arguments: argText } }] })
}

function closeText(turn: Turn) {
  const { state, emit } = turn
  emitUiPieces(state, emit, state.uiParser.flush(), turn.cwd)
  flushMedia(state, emit, turn.cwd)
  if (state.reasoningOpen) {
    state.reasoningOpen = false
    emit({ type: EventType.REASONING_MESSAGE_END, messageId: `${state.messageId}-reasoning`, timestamp: now() } as BaseEvent)
  }
  if (state.textOpen) {
    state.textOpen = false
    emit({ type: EventType.TEXT_MESSAGE_END, messageId: state.messageId, timestamp: now() } as BaseEvent)
  }
}

/** Media blocks a tool result carries (screenshots, generated files). */
function resultMediaMarkdown(update: Json): string[] {
  const out: string[] = []
  for (const item of (Array.isArray(update.content) ? update.content : []) as Json[]) {
    const block = item.type === 'content' ? item.content : item
    const md = mediaBlockMarkdown(block)
    if (md) out.push(md)
  }
  return out
}

function emitResult(turn: Turn, id: string, update: Json) {
  const content = resultText(update)
  turn.emit({ type: EventType.TOOL_CALL_RESULT, messageId: `res-${id}`, toolCallId: id, content, timestamp: now() } as BaseEvent)
  turn.rows.push({ role: 'tool', id: `res-${id}`, toolCallId: id, content, ts: now() / 1000 })
  const media = resultMediaMarkdown(update)
  if (!media.length) return
  // A self-contained message right after the tool card, so the file renders inline in
  // the chat rather than as text inside the result. One-off id: the segment machinery
  // is untouched and the agent's next text still advances out of the tool segment.
  const messageId = `${turn.state.base}-media-${turn.mediaSeg++}`
  const text = media.map(md => `\n\n${md}\n\n`).join('')
  turn.emit({ type: EventType.TEXT_MESSAGE_START, messageId, role: 'assistant', timestamp: now() } as BaseEvent)
  turn.emit({ type: EventType.TEXT_MESSAGE_CONTENT, messageId, delta: text, timestamp: now() } as BaseEvent)
  turn.emit({ type: EventType.TEXT_MESSAGE_END, messageId, timestamp: now() } as BaseEvent)
  addText(turn, 'assistant', text)
}

function translate(update: Json, turn: Turn) {
  const { state, emit } = turn
  switch (update.sessionUpdate) {
    case 'agent_message_chunk': {
      let text = chunkText(update.content)
      if (!text) {
        // Images, audio and files the agent sends arrive as content blocks of their own.
        const md = mediaBlockMarkdown(update.content)
        if (!md) return
        text = `\n\n${md}\n\n`
      }
      advanceSegment(state)
      if (state.reasoningOpen) {
        state.reasoningOpen = false
        emit({ type: EventType.REASONING_MESSAGE_END, messageId: `${state.messageId}-reasoning`, timestamp: now() } as BaseEvent)
      }
      // ui-spec blocks leave the visible stream and become activity cards; the raw
      // text is still what the transcript stores.
      emitUiPieces(state, emit, state.uiParser.feed(text), turn.cwd)
      addText(turn, 'assistant', text)
      return
    }
    case 'agent_thought_chunk': {
      const text = chunkText(update.content)
      if (!text) return
      advanceSegment(state)
      if (!state.reasoningOpen) {
        state.reasoningOpen = true
        emit({ type: EventType.REASONING_MESSAGE_START, messageId: `${state.messageId}-reasoning`, role: 'reasoning', timestamp: now() } as BaseEvent)
      }
      emit({ type: EventType.REASONING_MESSAGE_CONTENT, messageId: `${state.messageId}-reasoning`, delta: text, timestamp: now() } as BaseEvent)
      addText(turn, 'reasoning', text)
      return
    }
    case 'tool_call': {
      const id = String(update.toolCallId ?? '')
      if (!id || turn.tools.has(id)) return
      turn.tools.set(id, { update: { ...update }, shown: false })
      if (hasInput(update) || update.status !== 'pending') showTool(turn, id)
      if (update.status === 'completed' || update.status === 'failed') emitResult(turn, id, update)
      return
    }
    case 'tool_call_update': {
      const id = String(update.toolCallId ?? '')
      const call = turn.tools.get(id)
      if (!call) return
      // Later updates carry the real title, arguments and locations.
      for (const key of ['title', 'kind', 'status', 'rawInput', 'locations']) if (update[key] != null) call.update[key] = update[key]
      if (hasInput(update) || update.status === 'in_progress' || update.status === 'completed' || update.status === 'failed') showTool(turn, id)
      if (update.status === 'completed' || update.status === 'failed') emitResult(turn, id, update)
      return
    }
    case 'plan': {
      const entries = (Array.isArray(update.entries) ? update.entries : []) as Json[]
      emit({ type: EventType.CUSTOM, name: 'hermes.todos', value: { todos: entries.map(e => ({ content: String(e.content ?? ''), status: String(e.status ?? 'pending') })) }, timestamp: now() } as BaseEvent)
      return
    }
    case 'session_info_update':
      if (typeof update.title === 'string' && update.title) turn.onTitle(update.title)
      return
    default:
      // usage, available commands, mode and config changes are not part of the conversation.
  }
}

/**
 * The agent session behind a thread: resumed when possible, persisted on the record, and — when a
 * fresh session had to be created — the thread's stored model choice is re-applied right away.
 */
export async function openAgentSession(core: BridgeCore, record: ThreadRecord): Promise<{ sessionId: string; fresh: boolean }> {
  const session = await core.acp.openSession(record.agent!, record.cwd ?? core.agents.resolveCwd(), record.acpSessionId)
  const current = core.registry.get(record.threadId) ?? record
  core.registry.put({ ...current, acpSessionId: session.sessionId, updatedAt: Date.now() })
  if (session.fresh && current.model) {
    await core.acp.setModel(record.agent!, session.sessionId, current.model).catch(() => {})
  }
  return session
}

/** Run one prompt on the thread's agent. Resolves when the turn is over; `failed` carries a message for the app. */
export async function runAcp(core: BridgeCore, record: ThreadRecord, input: RunAgentInput, emit: Emit): Promise<{ failed?: string }> {
  const agentId = record.agent!
  const { text: prompt, skippedFiles } = promptText(input)
  if (!prompt.trim()) return { failed: 'empty prompt' }
  const text = skippedFiles ? `${prompt}\n\n(Files attached in the app are not sent to coding agents yet.)` : prompt

  let session: { sessionId: string; fresh: boolean }
  try {
    session = await openAgentSession(core, record)
  } catch (e) {
    return { failed: (e as Error).message }
  }
  const touch = (changes: Partial<ThreadRecord>) => {
    const current = core.registry.get(record.threadId) ?? record
    core.registry.put({ ...current, ...changes, updatedAt: now() })
  }
  touch({ title: record.title ?? prompt.replace(/\s+/g, ' ').trim().slice(0, 60) })

  const cwd = record.cwd ?? core.agents.resolveCwd()
  const turn: Turn = {
    state: newTurnState(() => randomUUID()),
    emit,
    tools: new Map(),
    onTitle: title => { if (!core.registry.get(record.threadId)?.title) touch({ title: title.slice(0, 80) }) },
    rows: [],
    current: null,
    cwd,
    mediaSeg: 0,
  }
  const userRow: Json = { role: 'user', id: randomUUID(), content: prompt, ts: now() / 1000 }
  // Rows accumulate raw stream text; markdown links and MEDIA: tags become frange-media
  // links here, catching any that were split across stream chunks. Idempotent over what
  // the live stream already rewrote.
  const rowsSoFar = (): Json[] => [userRow, ...turn.rows.map(r => (r.role === 'assistant' && typeof r.content === 'string' && r.content
    ? { ...r, content: rewriteAgentMedia(String(r.content), cwd) }
    : r))]
  const store = () => core.transcripts.append(record.threadId, rowsSoFar())
  inflight.set(record.threadId, rowsSoFar)
  let stopped: string | undefined

  const sink: RunSink = {
    update: u => translate(u, turn),
    exit: message => { stopped = message },
    permission: request => {
      const call = asRecord(request.toolCall)
      const options = (Array.isArray(request.options) ? request.options : []) as Json[]
      const raw = asRecord(call.rawInput)
      const where = (Array.isArray(call.locations) ? call.locations : []) as Json[]
      const has = (kind: string) => options.some(o => o.kind === kind)
      const choices = [has('allow_once') && 'once', has('allow_always') && 'always', (has('reject_once') || has('reject_always')) && 'deny'].filter(Boolean)
      const promptId = randomUUID()
      const callId = `canonical-${promptId}`
      const parent = beginTools(turn.state, emit)
      emit({ type: EventType.TOOL_CALL_START, toolCallId: callId, toolCallName: 'hermes_prompt_approval', parentMessageId: parent, timestamp: now() } as BaseEvent)
      emit({
        type: EventType.TOOL_CALL_ARGS,
        toolCallId: callId,
        delta: JSON.stringify({
          promptId,
          canonical: true,
          description: firstString(call.title) ?? 'The agent wants to use a tool',
          command: firstString(raw.command, raw.cmd, raw.filePath, raw.file_path, raw.path, raw.url, asRecord(where[0]).path) ?? '',
          choices: choices.length ? choices : ['once', 'deny'],
        }),
        timestamp: now(),
      } as BaseEvent)
      emit({ type: EventType.TOOL_CALL_END, toolCallId: callId, timestamp: now() } as BaseEvent)
      return core.acp.askPermission(agentId, session.sessionId, promptId, options)
    },
  }

  // A fresh agent session has never seen the app: the first (and only the first)
  // prompt carries the private surface note. The stored user row stays the plain prompt.
  const wireText = session.fresh ? `${text}\n\n${AGENT_SURFACE_NOTE}` : text
  try {
    const stopReason = await core.acp.prompt(agentId, session.sessionId, wireText, sink)
    closeText(turn)
    store()
    if (stopReason === 'refusal') return { failed: 'The agent declined this request.' }
    return {}
  } catch (e) {
    closeText(turn)
    store()
    return { failed: stopped ?? (e as Error).message }
  } finally {
    inflight.delete(record.threadId)
  }
}
