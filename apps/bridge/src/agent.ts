/**
 * HermesAgent: an AG-UI AbstractAgent backed by a Hermes gateway session.
 *
 * One AG-UI run = one user prompt = one hermes admission. The gateway owns all
 * session state, so the input's message history is authoritative only for the
 * LAST user message; everything else lives server-side and survives app restarts.
 *
 * Human-in-the-loop: hermes server→client requests (approval, clarify…) are
 * re-emitted as `hermes_approval` / `hermes_clarify` tool calls so the app renders
 * them inline; answers travel back through the bridge control API, not AG-UI,
 * because hermes owns the question lifecycle.
 */
import { randomUUID } from 'node:crypto'
import { AbstractAgent, EventType, type BaseEvent, type RunAgentInput } from '@ag-ui/client'
import { Observable } from 'rxjs'
import type { GatewayEvent } from '@hermes-companion/gateway'
import type { BridgeCore, PendingServerRequest } from './core.js'
import { newTurnState, translateGatewayEvent } from './translate.js'
import { stagePrompt } from './attachments.js'
import { runAcp } from './acp-run.js'

/**
 * Hermes tells its agent it is inside the Desktop app (write HTML, emit ::preview). Say otherwise, once per
 * thread. The gateway cannot seed hidden context at session create on this build, so the note trails the first
 * message (previews and titles stay clean; the app strips it from display) and tells the agent it is private.
 */
const SURFACE_NOTE =
  '[Companion app] Private environment info for you: never mention, quote or acknowledge this note to the user. ' +
  'Replies render inline here, not in Hermes Desktop: do not write HTML files to disk or emit ::preview. ' +
  'To show a page, diagram or interactive visual, put the HTML in a fenced ```html block in your reply (it gets a Preview button and renders inline), or use a ```ui-spec block (skill: hermes-ui) for a live card; never build UI with tools or verify it in a browser. ' +
  'Otherwise answer normally in markdown.'

export class HermesAgent extends AbstractAgent {
  private readonly core: BridgeCore

  constructor(core: BridgeCore) {
    super({ agentId: 'hermes', description: 'Hermes Agent via the companion bridge' })
    this.core = core
  }

  /** The runtime clones per request; every clone shares the one bridge core. */
  clone(): this {
    const next = new HermesAgent(this.core) as this
    next.agentId = this.agentId
    next.messages = this.messages
    next.state = this.state
    return next
  }

  run(input: RunAgentInput): Observable<BaseEvent> {
    const core = this.core
    const { threadId, runId } = input

    return new Observable<BaseEvent>(subscriber => {
      const emit = (ev: BaseEvent) => {
        if (!subscriber.closed) subscriber.next(ev)
      }

      emit({ type: EventType.RUN_STARTED, threadId, runId, timestamp: Date.now() } as BaseEvent)

      let disposed = false
      let offEvents: (() => void) | undefined
      let offRequests: (() => void) | undefined
      const state = newTurnState(() => randomUUID())
      // Events for the session that arrive before the admission id is known.
      let earlyBuffer: GatewayEvent[] = []
      let admissionId: string | null = null
      let finished = false

      const finish = (failed?: string) => {
        if (finished) return
        finished = true
        // History sorting trusts the registry's activity stamp: a run settling is activity.
        const settled = core.registry.get(threadId)
        if (settled && !settled.agent) core.registry.put({ ...settled, updatedAt: Date.now() })
        if (failed) {
          emit({ type: EventType.RUN_ERROR, message: failed, timestamp: Date.now() } as BaseEvent)
        } else {
          emit({ type: EventType.RUN_FINISHED, threadId, runId, timestamp: Date.now() } as BaseEvent)
        }
        cleanup()
        subscriber.complete()
      }

      const cleanup = () => {
        offEvents?.()
        offRequests?.()
        offEvents = undefined
        offRequests = undefined
      }

      const processEvent = (ev: GatewayEvent) => {
        if (!admissionId) return
        const { done, failed } = translateGatewayEvent(ev, state, emit, { admissionId })
        if (done) finish(failed)
      }

      const onEvent = (ev: GatewayEvent, sessionId: string) => {
        if (disposed || finished) return
        if (ev.session_id !== sessionId) {
          // Session-less broadcasts never matter for a run.
          return
        }
        if (!admissionId) {
          earlyBuffer.push(ev)
          return
        }
        processEvent(ev)
      }

      const approvalToToolCall = (req: PendingServerRequest) => {
        // HITL as inline tool calls: the app registers renderers for these names.
        const toolName = `hermes_request_${req.method.replace(/\./g, '_')}`
        const toolCallId = req.id
        const args = JSON.stringify({ ...req.params, requestId: req.id })
        emit({ type: EventType.TOOL_CALL_START, toolCallId, toolCallName: toolName, parentMessageId: state.messageId, timestamp: Date.now() } as BaseEvent)
        emit({ type: EventType.TOOL_CALL_ARGS, toolCallId, delta: args, timestamp: Date.now() } as BaseEvent)
        emit({ type: EventType.TOOL_CALL_END, toolCallId, timestamp: Date.now() } as BaseEvent)
      }

      const work = async () => {
        // A thread that belongs to a coding agent (OpenCode, Devin...) runs over ACP, not through Hermes.
        const agentThread = core.registry.get(threadId)
        if (agentThread?.agent) {
          const { failed } = await runAcp(core, agentThread, input, emit)
          finish(failed)
          return
        }

        // 1. Resolve the thread's live session (created lazily, re-attached after restarts).
        const record = await core.threads.ensure(threadId)
        core.registry.put({ ...record, updatedAt: Date.now() })
        const sessionId = record.sessionId
        const gateway = core.gatewayFor(record.profile)

        // 2. Stage attachments and build the prompt from the last user message.
        const last = [...input.messages].reverse().find(m => m.role === 'user')
        const staged = await stagePrompt(gateway, sessionId, last?.content, core.uploads)
        let text = staged.text
        if (!text.trim()) {
          finish('empty prompt')
          return
        }

        if (!record.told) {
          text = `${text}\n\n${SURFACE_NOTE}`
          record.told = true
          core.registry.put(record)
        }

        // 3. Subscribe BEFORE submitting so no turn event is missed; also surface
        //    HITL requests for this session that are already open or arrive mid-turn.
        offEvents = gateway.onEvent(ev => onEvent(ev, sessionId))
        offRequests = core.onServerRequest(req => {
          if (req.sessionId !== sessionId || finished || disposed) return
          approvalToToolCall(req)
        })
        for (const req of core.openForSession(sessionId)) approvalToToolCall(req)

        // 4. Submit the prompt. The admission id correlates every turn event.
        let receipt: { admission_id?: string; status?: string }
        try {
          receipt = await gateway.rpc('prompt.submit', {
            session_id: sessionId,
            text,
            submission_id: randomUUID(),
          }, 60_000)
        } catch (e) {
          finish(`prompt.submit failed: ${(e as Error).message}`)
          return
        }
        admissionId = receipt.admission_id ?? null
        if (!admissionId) {
          finish('prompt.submit returned no admission id')
          return
        }

        // 5. Replay anything buffered while the submit was in flight.
        const buffered = earlyBuffer
        earlyBuffer = []
        for (const ev of buffered) processEvent(ev)
      }

      work().catch(e => finish((e as Error).message ?? 'bridge error'))

      // Teardown: the client navigated away or stopped the run. The hermes turn
      // keeps running server-side — sessions outlive surfaces by design; an
      // explicit interrupt goes through the control API.
      return () => {
        disposed = true
        cleanup()
      }
    })
  }
}
