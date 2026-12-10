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
import { HERMES_SURFACE_NOTE, HERMES_SURFACE_NOTE_VERSION } from './ui-brief.js'
import { decideFusionRoute, resolveFusionKey } from './fusion-router.js'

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
      let sessionId = ''
      const emit = (ev: BaseEvent) => {
        if (ev.type === EventType.TOOL_CALL_RESULT && sessionId) {
          const result = ev as BaseEvent & { toolCallId?: unknown; content?: unknown }
          if (typeof result.toolCallId === 'string' && typeof result.content === 'string') core.toolResults.put(sessionId, result.toolCallId, result.content)
        }
        if (!subscriber.closed) subscriber.next(ev)
      }

      emit({ type: EventType.RUN_STARTED, threadId, runId, timestamp: Date.now() } as BaseEvent)

      let disposed = false
      const runStartedAt = Date.now()
      let turnModel: string | undefined
      let turnProvider: string | undefined
      let turnUsage: Record<string, unknown> | undefined
      let offEvents: (() => void) | undefined
      let offRequests: (() => void) | undefined
      let state = newTurnState(() => randomUUID())
      // Events for the session that arrive before the admission id is known.
      let earlyBuffer: GatewayEvent[] = []
      let admissionId: string | null = null
      let finished = false
      let followingDelegation = false
      let sawChild = false
      const activeChildren = new Set<string>()
      let completionTimer: ReturnType<typeof setTimeout> | undefined
      let rosterTimer: ReturnType<typeof setInterval> | undefined
      let gateway: ReturnType<BridgeCore['gatewayFor']> | undefined
      let eventQueue = Promise.resolve()
      const candidates = new Map<string, GatewayEvent[]>()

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
        if (completionTimer) clearTimeout(completionTimer)
        if (rosterTimer) clearInterval(rosterTimer)
        rosterTimer = undefined
        offEvents?.()
        offRequests?.()
        offEvents = undefined
        offRequests = undefined
      }

      const awaitCompletion = (timeoutMs = 90_000) => {
        if (completionTimer) clearTimeout(completionTimer)
        // The result is durable even if Hermes cannot start its follow-up. Do
        // not leave an open chat spinning forever in that case.
        completionTimer = setTimeout(() => finish('Hermes did not deliver the delegated follow-up. Reopen the conversation to check its status.'), timeoutMs)
      }

      const processEvent = async (ev: GatewayEvent) => {
        if (disposed || finished) return
        if (!admissionId) return
        const type = String(ev.type)
        const payload = (ev.payload ?? {}) as Record<string, unknown>
        const child = typeof payload.subagent_id === 'string' ? payload.subagent_id : ''

        // A background completion starts a fresh admission. Accept it only
        // when the gateway's durable transcript identifies its input as a
        // delegation result, never just because it is the next turn.
        if (followingDelegation && ev.admission_id && ev.admission_id !== admissionId) {
          if (!gateway || !sessionId) return
          const candidate = candidates.get(ev.admission_id) ?? []
          candidate.push(ev)
          candidates.set(ev.admission_id, candidate)
          if (type === 'message.start' && candidate.length === 1) awaitCompletion(600_000)
          // Transcript rows may only be committed after this turn ends. Buffer
          // the turn until it can be attributed, including its first delta.
          if (type !== 'message.complete') return
          const streamed = candidate.filter(event => event.type === 'message.delta')
            .map(event => typeof (event.payload as Record<string, unknown> | undefined)?.text === 'string'
              ? (event.payload as Record<string, string>).text : '').join('').trim()
          const callIds = new Set(candidate.filter(event => event.type === 'tool.start')
            .map(event => (event.payload as Record<string, unknown> | undefined)?.tool_id)
            .filter((id): id is string => typeof id === 'string' && !!id))
          let isCompletion = false
          for (let attempt = 0; attempt < 20 && !isCompletion; attempt++) {
            const history = await gateway.rpc<{ rows?: { role?: string; text?: string; tool_call_id?: string; display_kind?: string }[] }>(
              'session.transcript', { session_id: sessionId, order: 'latest', limit: 20 }, 30_000,
            )
            const rows = history.rows ?? []
            // Match the actual emitted answer to its persisted row first. A
            // different client may have submitted another turn while we were
            // waiting, so the newest user row alone is not a safe correlation.
            const reverseIndex = [...rows].reverse().findIndex(row =>
              (row.role === 'assistant' && !!row.text?.trim() && !!streamed && streamed.endsWith(row.text.trim())) ||
              (row.role === 'tool' && !!row.tool_call_id && callIds.has(row.tool_call_id)))
            const answer = reverseIndex < 0 ? -1 : rows.length - reverseIndex - 1
            const input = answer < 0 ? undefined : rows.slice(0, answer).reverse().find(row => row.role === 'user')
            isCompletion = input?.display_kind === 'async_delegation_complete'
            if (!isCompletion) await new Promise(resolve => setTimeout(resolve, 150))
          }
          candidates.delete(ev.admission_id)
          if (!isCompletion || disposed || finished) return
          admissionId = ev.admission_id
          followingDelegation = false
          sawChild = false
          if (completionTimer) clearTimeout(completionTimer)
          const previous = state
          state = newTurnState(() => randomUUID())
          // Other children may still be running when the lead follows up on
          // one result. Their identities outlive the individual admission.
          state.children = previous.children
          state.workingChildren = previous.workingChildren
          for (const event of candidate) await processEvent(event)
          return
        }

        if (ev.admission_id && ev.admission_id !== admissionId) return
        if (typeof payload.model === 'string' && payload.model) turnModel = payload.model
        if (typeof payload.provider === 'string' && payload.provider) turnProvider = payload.provider
        if (payload.usage && typeof payload.usage === 'object') turnUsage = payload.usage as Record<string, unknown>
        if ((type === 'subagent.start' || type === 'subagent.spawn_requested') && child) {
          sawChild = true
          activeChildren.add(child)
        }
        const { done, failed } = translateGatewayEvent(ev, state, emit, { admissionId })
        if (type === 'subagent.complete' && child) {
          activeChildren.delete(child)
          if (followingDelegation && activeChildren.size === 0) awaitCompletion()
        }
        if (done) {
          if (failed) { finish(failed); return }
          // Clients only read 'active' (the bridge's own registry). The plugin-workflow flag
          // needed session.info, ~0.4-0.8 s on the gateway at the end of every turn; reopening
          // a thread still reports it (threads.open).
          emit({ type: EventType.CUSTOM, name: 'hermes.fusion', value: { active: !!core.registry.get(threadId)?.fusion }, timestamp: Date.now() } as BaseEvent)
          const u = (turnUsage ?? (state.usage && typeof state.usage === 'object' ? state.usage as Record<string, unknown> : undefined))
          const inputTokens = typeof u?.input_tokens === 'number' ? u.input_tokens : (typeof u?.prompt_tokens === 'number' ? u.prompt_tokens : undefined)
          const outputTokens = typeof u?.output_tokens === 'number' ? u.output_tokens : (typeof u?.completion_tokens === 'number' ? u.completion_tokens : undefined)
          const cacheReadTokens = typeof u?.cache_read_tokens === 'number'
            ? u.cache_read_tokens
            : (typeof u?.cached_tokens === 'number' ? u.cached_tokens : (typeof u?.cache_read_input_tokens === 'number' ? u.cache_read_input_tokens : undefined))
          const cacheHitPct = (inputTokens && inputTokens > 0 && cacheReadTokens !== undefined)
            ? Math.min(100, Math.round((cacheReadTokens / inputTokens) * 100))
            : undefined
          emit({
            type: EventType.CUSTOM,
            name: 'hermes.turn.metrics',
            value: {
              durationMs: Math.max(0, Date.now() - runStartedAt),
              ...(turnModel ? { model: turnModel } : {}),
              ...(turnProvider ? { provider: turnProvider } : {}),
              ...(inputTokens !== undefined ? { inputTokens } : {}),
              ...(outputTokens !== undefined ? { outputTokens } : {}),
              ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
              ...(cacheHitPct !== undefined ? { cacheHitPct } : {}),
            },
            timestamp: Date.now(),
          } as BaseEvent)
          if (sawChild || activeChildren.size) {
            followingDelegation = true
            if (activeChildren.size === 0) awaitCompletion()
            else watchRoster()
          } else finish()
        }
      }

      // A missed subagent.complete must not hold the run open for ever (the next message
      // would be refused as "Thread already running"): the gateway's roster is the truth.
      const watchRoster = () => {
        if (rosterTimer || !gateway || !sessionId) return
        const g = gateway, sid = sessionId
        rosterTimer = setInterval(() => {
          g.rpc<{ subagents?: { status?: string }[] }>('subagent.list', { session_id: sid }, 5_000).then(roster => {
            if (disposed || finished || !followingDelegation) return
            if ((roster.subagents ?? []).some(c => c.status === 'queued' || c.status === 'running')) return
            activeChildren.clear()
            if (rosterTimer) clearInterval(rosterTimer)
            rosterTimer = undefined
            awaitCompletion()
          }).catch(() => { /* Try again on the next tick; awaitCompletion still bounds the wait. */ })
        }, 5_000)
      }

      const enqueue = (ev: GatewayEvent) => {
        eventQueue = eventQueue.then(() => processEvent(ev)).catch(e => finish((e as Error).message ?? 'event stream failed'))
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
        enqueue(ev)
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
        sessionId = record.sessionId
        state.sessionId = sessionId
        gateway = core.gatewayFor(record.profile)

        // 2. Stage attachments and build the prompt from the last user message.
        const last = [...input.messages].reverse().find(m => m.role === 'user')
        if (record.fusion) {
          let context: { role: string; text: string }[] | null = null
          try {
            const transcript = await gateway.rpc<{ rows?: { role?: string; text?: string }[] }>('session.transcript', { session_id: sessionId, order: 'latest', limit: 8 }, 5_000)
            if (Array.isArray(transcript.rows)) {
              const recent = transcript.rows.filter(row => (row.role === 'user' || row.role === 'assistant') && typeof row.text === 'string' && row.text.trim())
                .slice(-2).map(row => ({ role: row.role!, text: row.text!.split('\n\n[Companion app]')[0]! }))
              if (recent.every(row => row.text.length <= 800)) context = recent
            }
          } catch { /* Without reliable context, stay on the lead. */ }
          const fusionKey = (await resolveFusionKey(gateway)) ?? (gateway === core.gateway ? undefined : await resolveFusionKey(core.gateway))
          const decision = await decideFusionRoute(last?.content, context, fusionKey)
          if (disposed || finished) return
          const selected = record.fusion[decision.route]
          // A failed model switch must fail the turn, not silently answer on
          // whichever model was used for the previous turn.
          await core.threads.mutate(threadId, 'model', selected)
          if (disposed || finished) return
          emit({ type: EventType.CUSTOM, name: 'hermes.fusion.route', value: { ...decision, ...selected }, timestamp: Date.now() } as BaseEvent)
        }
        const staged = await stagePrompt(gateway, sessionId, last?.content, core.uploads)
        let text = staged.text
        if (!text.trim()) {
          finish('empty prompt')
          return
        }

        const surfaceNoteStale = !record.told ||
          (record.toldVersion ?? 1) < HERMES_SURFACE_NOTE_VERSION ||
          (record.toldAt != null && Date.now() - record.toldAt > 12 * 60 * 60 * 1000)
        if (surfaceNoteStale) {
          text = `${text}\n\n${HERMES_SURFACE_NOTE}`
          record.told = true
          record.toldVersion = HERMES_SURFACE_NOTE_VERSION
          record.toldAt = Date.now()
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
        //    If a previous turn was interrupted by a gateway restart (`unknown_execution`),
        //    acknowledge it via `prompt.resolve_unknown` and retry once transparently.
        let receipt: { admission_id?: string; status?: string }
        const submitOnce = () => gateway!.rpc<{ admission_id?: string; status?: string }>('prompt.submit', {
          session_id: sessionId,
          text,
          submission_id: randomUUID(),
        }, 60_000)
        try {
          receipt = await submitOnce()
        } catch (e) {
          if (/unknown_execution/i.test(String((e as Error)?.message ?? '')) && await core.threads.resolveUnknown(sessionId)) {
            try {
              receipt = await submitOnce()
            } catch (retryErr) {
              finish(`prompt.submit failed: ${(retryErr as Error).message}`)
              return
            }
          } else {
            finish(`prompt.submit failed: ${(e as Error).message}`)
            return
          }
        }
        admissionId = receipt.admission_id ?? null
        if (!admissionId) {
          finish('prompt.submit returned no admission id')
          return
        }

        // 5. Replay anything buffered while the submit was in flight.
        const buffered = earlyBuffer
        earlyBuffer = []
        for (const ev of buffered) enqueue(ev)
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
