/**
 * Hermes gateway events → AG-UI events, per turn.
 *
 * Correlation: every event of a turn carries the admission_id prompt.submit returned;
 * the turn ends at `message.complete` for that admission. Text streams through the
 * ui-spec parser so generative-UI blocks leave the visible text and become
 * `open-generative-ui` activity snapshots instead.
 *
 * Machinery notices (the user-role rows the gateway injects itself when a background
 * process completes, a delegation finishes, or an internal wake fires) are mostly a
 * stored-transcript concern, classified in threads.ts `toAguiMessages`: an injected row
 * starts its OWN admission, whose events a run does not follow. The one adoption (the
 * delegation-completion follow in agent.ts) streams the notice turn's `message.start`
 * through here; its machinery card becomes a `hermes.system` custom event so the apps
 * paint the same dim system row live that history will show.
 */
import { EventType, type BaseEvent } from '@ag-ui/client'
import type { GatewayEvent } from '@hermes-companion/gateway'
import { UiSpecParser, type UiPiece } from './ui-spec.js'
import { extractWidgetId } from './widget-card.js'
import { buildBrowserCompleteActivity, buildBrowserStartActivity, isBrowserToolName } from './browser-live.js'
import { mediaEmitWindow, rewriteAgentMedia } from './media.js'
import { formatToolOutput } from './tool-output.js'

export interface TurnTranslateState {
  /** Turn-unique prefix; text and tool messages are numbered segments of it. */
  base: string
  /** Tool calls the apps show some other way (react_to_message becomes an emoji on the message). */
  quietTools: Set<string>
  /** Segment counter: text goes in `m<seg>`, the tool calls that follow in `t<seg>`. */
  seg: number
  toolsOpenInSeg: boolean
  /** AG-UI messageId of the in-progress assistant message. */
  messageId: string
  textOpen: boolean
  reasoningOpen: boolean
  uiParser: UiSpecParser
  /** tool_id → args already emitted (hermes sends full args on tool.start). */
  toolArgsSent: Set<string>
  /** Real gateway child identities already surfaced in this turn. */
  children: Set<string>
  /** Children that have actually started, rather than only being queued. */
  workingChildren: Set<string>
  /** The iteration step currently open (agent.step has no explicit end event). */
  openStep: string | null
  /** Stream text held back while a `MEDIA:` tag on the current line may still be growing. */
  mediaBuf: string
  /** ui-spec block index -> the activity messageId first used for it (building/ready share it). */
  uiIds: Map<number, string>
  /** tool_id -> tool name, and latest widget id returned by the `widget` tool in this turn. */
  toolNames: Map<string, string>
  lastWidgetId: string | null
  /** tool_id -> live browser card metadata for browser_exec/browser_* calls in this turn. */
  browserTools: Map<string, { activityId: string; label: string; url: string }>
  sessionId?: string
  usage?: unknown
}

export function newTurnState(rng: () => string): TurnTranslateState {
  const base = rng()
  const state: TurnTranslateState = {
    base,
    seg: 0,
    toolsOpenInSeg: false,
    messageId: `${base}-m0`,
    textOpen: false,
    reasoningOpen: false,
    uiParser: null as unknown as UiSpecParser,
    toolArgsSent: new Set(),
    quietTools: new Set(),
    children: new Set(),
    workingChildren: new Set(),
    openStep: null,
    mediaBuf: '',
    uiIds: new Map(),
    toolNames: new Map(),
    lastWidgetId: null,
    browserTools: new Map(),
  }
  state.uiParser = new UiSpecParser({ fallbackWidgetId: () => state.lastWidgetId })
  return state
}

export interface Emit {
  (ev: BaseEvent): void
}

const now = () => Date.now()

/** Text or reasoning starting after tool calls opens the next message segment. */
export function advanceSegment(state: TurnTranslateState) {
  if (!state.toolsOpenInSeg) return
  state.toolsOpenInSeg = false
  state.seg += 1
  state.messageId = `${state.base}-m${state.seg}`
}

/** Emit stream text, holding back a `MEDIA:` tag or markdown link on the current line
 * that may still be growing across deltas (never split one); complete ones are rewritten
 * to `frange-media:` links. Opens the text message when needed. */
export function emitStreamText(state: TurnTranslateState, emit: Emit, text: string, cwd?: string) {
  state.mediaBuf += text
  const [safe, hold] = mediaEmitWindow(state.mediaBuf)
  state.mediaBuf = hold
  const delta = rewriteAgentMedia(safe, cwd)
  if (!delta) return
  if (!state.textOpen) {
    state.textOpen = true
    emit({ type: EventType.TEXT_MESSAGE_START, messageId: state.messageId, role: 'assistant', timestamp: now() } as BaseEvent)
  }
  emit({ type: EventType.TEXT_MESSAGE_CONTENT, messageId: state.messageId, delta, timestamp: now() } as BaseEvent)
}

/** The text message is ending: emit any held tail (terminated or not) without
 * windowing — an incomplete tag or link simply stays literal text. */
export function flushMedia(state: TurnTranslateState, emit: Emit, cwd?: string) {
  if (!state.mediaBuf) return
  const rest = state.mediaBuf
  state.mediaBuf = ''
  const delta = rewriteAgentMedia(rest, cwd)
  if (!delta) return
  if (!state.textOpen) {
    state.textOpen = true
    emit({ type: EventType.TEXT_MESSAGE_START, messageId: state.messageId, role: 'assistant', timestamp: now() } as BaseEvent)
  }
  emit({ type: EventType.TEXT_MESSAGE_CONTENT, messageId: state.messageId, delta, timestamp: now() } as BaseEvent)
}

/**
 * The one consumer of parser output: text streams through the media window; an activity
 * piece closes any open reasoning/text message and starts the next segment, so text
 * written after a card lands BELOW it (a new messageId) rather than appending above.
 * Building and ready/error snapshots of one block share the activity messageId.
 */
export function emitUiPieces(state: TurnTranslateState, emit: Emit, pieces: UiPiece[], cwd?: string) {
  for (const piece of pieces) {
    if (piece.kind === 'text') {
      if (piece.text) emitStreamText(state, emit, piece.text, cwd)
      continue
    }
    let id = state.uiIds.get(piece.index)
    if (!id) {
      flushMedia(state, emit, cwd)
      if (state.reasoningOpen) {
        state.reasoningOpen = false
        emit({ type: EventType.REASONING_MESSAGE_END, messageId: `${state.messageId}-reasoning`, timestamp: now() } as BaseEvent)
      }
      if (state.textOpen) {
        state.textOpen = false
        emit({ type: EventType.TEXT_MESSAGE_END, messageId: state.messageId, timestamp: now() } as BaseEvent)
      }
      state.seg += 1
      state.messageId = `${state.base}-m${state.seg}`
      id = `${state.base}-ui-${piece.index}`
      state.uiIds.set(piece.index, id)
    }
    emit({
      type: EventType.ACTIVITY_SNAPSHOT,
      messageId: id,
      activityType: 'open-generative-ui',
      content: piece.content,
      timestamp: now(),
    } as BaseEvent)
  }
}

/** A tool call (or prompt) is starting: end any open text/reasoning so order is preserved. */
export function beginTools(state: TurnTranslateState, emit: Emit): string {
  emitUiPieces(state, emit, state.uiParser.flush())
  flushMedia(state, emit)
  if (state.reasoningOpen) {
    state.reasoningOpen = false
    emit({ type: EventType.REASONING_MESSAGE_END, messageId: `${state.messageId}-reasoning`, timestamp: now() } as BaseEvent)
  }
  if (state.textOpen) {
    state.textOpen = false
    emit({ type: EventType.TEXT_MESSAGE_END, messageId: state.messageId, timestamp: now() } as BaseEvent)
  }
  state.toolsOpenInSeg = true
  return `${state.base}-t${state.seg}`
}

/**
 * Translate one gateway event into zero or more AG-UI events for the turn.
 * `done` is set true when the turn's message.complete arrived.
 */
export function translateGatewayEvent(
  ev: GatewayEvent,
  state: TurnTranslateState,
  emit: Emit,
  ctx: { admissionId: string },
): { done: boolean; failed?: string } {
  const payload = (ev.payload ?? {}) as Record<string, any>
  // Canonical execution events (agent.step…) ride the wire outside the generated
  // legacy contract, so compare stringly rather than against the typed union.
  const type = ev.type as string

  // Only the turn's own admission. admission-less events (session.info) are skipped for the run.
  if (ctx.admissionId && ev.admission_id && ev.admission_id !== ctx.admissionId) return { done: false }

  switch (type) {
    case 'subagent.spawn_requested':
    case 'subagent.start': {
      // The gateway emits both queued and started for the same child. Use its
      // actual identity, never infer a child from the lead's tool arguments.
      const childId = typeof payload.subagent_id === 'string' ? payload.subagent_id : ''
      if (!childId) return { done: false }
      if (type === 'subagent.start' && !state.workingChildren.has(childId)) {
        state.workingChildren.add(childId)
        emit({ type: EventType.CUSTOM, name: 'hermes.subagent', value: { id: childId, phase: 'running' }, timestamp: now() } as BaseEvent)
      }
      if (state.children.has(childId)) return { done: false }
      state.children.add(childId)
      const toolId = `subagent-${childId}`
      const parent = beginTools(state, emit)
      emit({ type: EventType.TOOL_CALL_START, toolCallId: toolId, toolCallName: 'hermes_delegated_agent', parentMessageId: parent, timestamp: now() } as BaseEvent)
      const details = [
        typeof payload.goal === 'string' && payload.goal ? payload.goal : typeof payload.text === 'string' ? payload.text : '',
        typeof payload.model === 'string' && payload.model ? `Model: ${payload.model}` : '',
      ].filter(Boolean).join('\n')
      if (details) emit({ type: EventType.TOOL_CALL_ARGS, toolCallId: toolId, delta: details, timestamp: now() } as BaseEvent)
      emit({ type: EventType.TOOL_CALL_END, toolCallId: toolId, timestamp: now() } as BaseEvent)
      return { done: false }
    }

    case 'subagent.complete': {
      const childId = typeof payload.subagent_id === 'string' ? payload.subagent_id : ''
      if (!childId || !state.children.has(childId)) return { done: false }
      if (state.workingChildren.delete(childId)) {
        emit({ type: EventType.CUSTOM, name: 'hermes.subagent', value: { id: childId, phase: 'finished' }, timestamp: now() } as BaseEvent)
      }
      const content = [
        typeof payload.status === 'string' && payload.status ? `Status: ${payload.status}` : 'Finished',
        typeof payload.summary === 'string' ? payload.summary : '',
      ].filter(Boolean).join('\n')
      emit({ type: EventType.TOOL_CALL_RESULT, messageId: `subagent-result-${childId}`, toolCallId: `subagent-${childId}`, content: content.slice(0, 10_000), timestamp: now() } as BaseEvent)
      return { done: false }
    }

    case 'message.start': {
      // An automation turn (a machinery notice the gateway injected itself, now being answered)
      // announces its card here: display_kind/display_text plus the notice's full text. The turn
      // only streams through this run when it was adopted (the delegation-completion follow), but
      // whenever it does, the notice itself must paint as the same dim system row history shows —
      // never as something the user typed. Upstream stamps both keys or neither, so the compact
      // title is always here; the full text is the detail.
      const displayKind = typeof payload.display_kind === 'string' ? payload.display_kind : ''
      if (MACHINERY_DISPLAY_KINDS.has(displayKind)) {
        const summary = typeof payload.display_text === 'string' && payload.display_text.trim() ? payload.display_text.trim() : 'Background notice'
        const detail = typeof payload.text === 'string' ? payload.text : ''
        emit({
          type: EventType.CUSTOM,
          name: 'hermes.system',
          value: { tone: 'machinery', summary, detail },
          timestamp: now(),
        } as BaseEvent)
      }
      advanceSegment(state)
      if (!state.textOpen) {
        state.textOpen = true
        emit({ type: EventType.TEXT_MESSAGE_START, messageId: state.messageId, role: 'assistant', timestamp: now() } as BaseEvent)
      }
      return { done: false }
    }

    case 'message.delta': {
      const text = payload.text
      if (typeof text !== 'string' || text.length === 0) return { done: false }
      advanceSegment(state)
      // The ui-spec parser strips generative-UI blocks out of the visible text
      // and surfaces them as activity events; text opens lazily in emitStreamText.
      emitUiPieces(state, emit, state.uiParser.feed(text))
      return { done: false }
    }

    case 'reasoning.delta':
    case 'reasoning.available': {
      const text = payload.text
      if (typeof text !== 'string' || text.length === 0) return { done: false }
      advanceSegment(state)
      if (!state.reasoningOpen) {
        state.reasoningOpen = true
        emit({ type: EventType.REASONING_MESSAGE_START, messageId: `${state.messageId}-reasoning`, role: 'reasoning', timestamp: now() } as BaseEvent)
      }
      emit({ type: EventType.REASONING_MESSAGE_CONTENT, messageId: `${state.messageId}-reasoning`, delta: text, timestamp: now() } as BaseEvent)
      return { done: false }
    }

    case 'message.reaction': {
      emitReaction(emit, payload)
      return { done: false }
    }

    case 'tool.start': {
      const toolId = String(payload.tool_id ?? '')
      const name = String(payload.name ?? 'tool')
      if (!toolId) return { done: false }
      if (name === REACT_TOOL) {
        state.quietTools.add(toolId)
        return { done: false }
      }
      state.toolNames.set(toolId, name)
      const parent = beginTools(state, emit)
      emit({ type: EventType.TOOL_CALL_START, toolCallId: toolId, toolCallName: `hermes_${name}`, parentMessageId: parent, timestamp: now() } as BaseEvent)
      const args = payload.args ?? null
      const argsText = typeof payload.args_text === 'string' ? payload.args_text : args ? JSON.stringify(args) : ''
      if (argsText && !state.toolArgsSent.has(toolId)) {
        state.toolArgsSent.add(toolId)
        emit({ type: EventType.TOOL_CALL_ARGS, toolCallId: toolId, delta: argsText, timestamp: now() } as BaseEvent)
      }
      emit({ type: EventType.TOOL_CALL_END, toolCallId: toolId, timestamp: now() } as BaseEvent)
      if (isBrowserToolName(name)) {
        const sid = state.sessionId || (typeof ev.session_id === 'string' ? ev.session_id : '') || 'latest'
        const activityId = `${state.base}-browser-${toolId}`
        const content = buildBrowserStartActivity(sid, args ?? argsText)
        state.browserTools.set(toolId, { activityId, label: content.label, url: content.url })
        emit({
          type: EventType.ACTIVITY_SNAPSHOT,
          messageId: activityId,
          activityType: 'hermes-browser-live',
          content,
          timestamp: now(),
        } as BaseEvent)
      }
      return { done: false }
    }

    case 'tool.generating': {
      // The model is still emitting arguments — surface as args deltas when present.
      const toolId = String(payload.tool_id ?? '')
      const delta = typeof payload.args_text === 'string' ? payload.args_text : typeof payload.delta === 'string' ? payload.delta : ''
      if (toolId && delta && !state.toolArgsSent.has(toolId) && !state.quietTools.has(toolId)) {
        emit({ type: EventType.TOOL_CALL_ARGS, toolCallId: toolId, delta, timestamp: now() } as BaseEvent)
      }
      return { done: false }
    }

    case 'tool.complete': {
      const toolId = String(payload.tool_id ?? '')
      if (!toolId) return { done: false }
      const result = typeof payload.result_text === 'string' && payload.result_text
        ? payload.result_text
        : typeof payload.summary === 'string' && payload.summary
          ? payload.summary
          : payload.result != null
            ? payload.result
            : ''
      if (state.quietTools.has(toolId)) {
        // The tool's answer carries the message's reactions: paint them, show no tool call.
        try {
          const parsed = JSON.parse(String(result)) as Record<string, unknown>
          if (parsed.success) emitReaction(emit, { row_id: parsed.row_id, reactions: parsed.reactions, role: 'user' })
        } catch { /* a failed reaction shows nothing, like Hermes's own app */ }
        return { done: false }
      }
      const content = formatToolOutput(result)
      if (state.toolNames.get(toolId) === 'widget') {
        const wid = extractWidgetId(typeof result === 'string' ? result : content)
        if (wid) state.lastWidgetId = wid
      }
      const browserCard = state.browserTools.get(toolId)
      if (browserCard) {
        const sid = state.sessionId || (typeof ev.session_id === 'string' ? ev.session_id : '') || 'latest'
        const settled = buildBrowserCompleteActivity(sid, result, { label: browserCard.label, url: browserCard.url, ts: Date.now() })
        emit({
          type: EventType.ACTIVITY_SNAPSHOT,
          messageId: browserCard.activityId,
          activityType: 'hermes-browser-live',
          content: settled,
          timestamp: now(),
        } as BaseEvent)
      }
      emit({
        type: EventType.TOOL_CALL_RESULT,
        messageId: `res-${toolId}`,
        toolCallId: toolId,
        content,
        timestamp: now(),
      } as BaseEvent)
      // Rich structured data for native renderers rides as a custom event so the
      // app can render diffs/images without parsing result_text.
      if (payload.inline_diff || payload.image_path || payload.todos) {
        emit({
          type: EventType.CUSTOM,
          name: 'hermes.tool.extras',
          value: { toolId, inlineDiff: payload.inline_diff ?? null, imagePath: payload.image_path ?? null, todos: payload.todos ?? null },
          timestamp: now(),
        } as BaseEvent)
      }
      return { done: false }
    }

    case 'agent.step': {
      const iteration = payload.iteration
      if (typeof iteration === 'number') {
        if (state.openStep) {
          emit({ type: EventType.STEP_FINISHED, stepName: state.openStep, timestamp: now() } as BaseEvent)
        }
        state.openStep = `iteration-${iteration}`
        emit({ type: EventType.STEP_STARTED, stepName: state.openStep, timestamp: now() } as BaseEvent)
      }
      return { done: false }
    }

    case 'session.usage': {
      state.usage = payload.usage ?? state.usage
      return { done: false }
    }

    case 'status.update': {
      emit({
        type: EventType.CUSTOM,
        name: 'hermes.status',
        value: { text: payload.text ?? payload.status ?? '', kind: payload.kind ?? 'status' },
        timestamp: now(),
      } as BaseEvent)
      return { done: false }
    }

    case 'todo.updated': {
      emit({ type: EventType.CUSTOM, name: 'hermes.todos', value: { todos: payload.todos ?? payload }, timestamp: now() } as BaseEvent)
      return { done: false }
    }

    case 'message.complete': {
      // Flush anything the ui-spec parser still holds (a cut-off block ends as an error card).
      emitUiPieces(state, emit, state.uiParser.flush())
      flushMedia(state, emit)
      if (state.openStep) {
        emit({ type: EventType.STEP_FINISHED, stepName: state.openStep, timestamp: now() } as BaseEvent)
        state.openStep = null
      }
      if (state.reasoningOpen) {
        state.reasoningOpen = false
        emit({ type: EventType.REASONING_MESSAGE_END, messageId: `${state.messageId}-reasoning`, timestamp: now() } as BaseEvent)
      }
      if (state.textOpen) {
        state.textOpen = false
        emit({ type: EventType.TEXT_MESSAGE_END, messageId: state.messageId, timestamp: now() } as BaseEvent)
      }
      const failure = typeof payload.error === 'string' && payload.error ? payload.error : undefined
      return { done: true, failed: failure }
    }

    case 'approval.request':
    case 'clarify.request': {
      // Canonical HITL rides the event stream (never a server→client frame): surface
      // it as an inline tool call the app renders; the answer goes back over the
      // control API as approval.respond / clarify.respond with this prompt_id.
      const kind = type === 'approval.request' ? 'approval' : 'clarify'
      const promptId = String(payload.prompt_id ?? '')
      if (!promptId) return { done: false }
      const toolCallId = `canonical-${promptId}`
      const args = JSON.stringify({ ...payload, promptId, canonical: true })
      const parent = beginTools(state, emit)
      emit({ type: EventType.TOOL_CALL_START, toolCallId, toolCallName: `hermes_prompt_${kind}`, parentMessageId: parent, timestamp: now() } as BaseEvent)
      emit({ type: EventType.TOOL_CALL_ARGS, toolCallId, delta: args, timestamp: now() } as BaseEvent)
      emit({ type: EventType.TOOL_CALL_END, toolCallId, timestamp: now() } as BaseEvent)
      return { done: false }
    }

    case 'approval.settled':
    case 'clarify.settled': {
      // Another surface answered — the app dismisses any open card for this prompt.
      emit({
        type: EventType.CUSTOM,
        name: 'hermes.request.settled',
        value: { promptId: payload.prompt_id ?? null },
        timestamp: now(),
      } as BaseEvent)
      return { done: false }
    }

    case 'error': {
      const message = typeof payload.message === 'string' ? payload.message : typeof payload.error === 'string' ? payload.error : 'session error'
      return { done: true, failed: message }
    }

    default:
      return { done: false }
  }
}

/** Hermes's emoji reaction tool. Its call is not shown; the emoji appears on the message it reacts to. */
export const REACT_TOOL = 'react_to_message'

/**
 * The gateway's machinery display kinds (upstream `MACHINERY_DISPLAY_KINDS` in
 * gateway/response_filters.py, plus `plugin_card`): the row is a notice the gateway injected
 * itself — a background-process completion, an async-delegation result, an internal wake —
 * never something the user typed, so it must never render as a user (or assistant) bubble.
 * Shared by the live translation (here) and the history classification in threads.ts.
 */
export const MACHINERY_DISPLAY_KINDS = new Set(['process_complete', 'async_delegation_complete', 'internal_notification', 'plugin_card'])

/** A message's reactions as the apps take them: who reacted and with what, empty strings dropped. */
export function normalizeReactions(value: unknown): { emoji: string; author: string }[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(item => {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const emoji = typeof r.emoji === 'string' ? r.emoji.trim() : ''
    return emoji ? [{ emoji, author: typeof r.author === 'string' ? r.author : 'agent' }] : []
  })
}

/** hermes.reaction: the reactions of one message, by Hermes row id (live messages match the latest of that role). */
function emitReaction(emit: Emit, payload: Record<string, unknown>) {
  emit({
    type: EventType.CUSTOM,
    name: 'hermes.reaction',
    value: { rowId: typeof payload.row_id === 'number' ? payload.row_id : null, role: typeof payload.role === 'string' ? payload.role : 'user', reactions: normalizeReactions(payload.reactions) },
    timestamp: now(),
  } as BaseEvent)
}
