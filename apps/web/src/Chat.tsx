import { prepareBrowserAttachment } from "./api.js"
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import {
  historyToSegments, watchConversation, queueSteer, interruptAndWait, newId as uuid,
} from './api.js'
import type { BridgeClient, Catalog, Session, OpenedThread, UploadRef, FusionConfirmation } from './api.js'
import { uploadFile, readFusionRoute, readFusionConfirmation, fusionCaption, fusionDetail } from './api.js'
import { activityContent, syncPrompts } from '../../lynx/src/ui/store.js'
import { agentPhase } from '../../lynx/src/brand/motion-state.js'
import { companionLines } from '../../lynx/src/brand/companion.js'
import { chatReducer, initialChatState, type ChatState } from './chat-state.js'
import { readScoped, scopedKey, writeScoped } from './storage.js'
import { Transcript } from './Transcript.js'
import { ModelMenu, modelName } from './ModelMenu.js'
import { ActivityRail } from './ActivityRail.js'
import { Icon, SidebarButton } from './Controls.js'
import { turnStream } from '../../lynx/src/ui/turn-stream.js'
import { watchTurn } from '../../lynx/src/ui/recovery.js'
import { applyCompletion, localSlash, slashCommand } from '../../lynx/src/ui/slash.js'
import { useTranscriptScroll } from './useTranscriptScroll.js'

function Elapsed() {
  const [start] = useState(() => Date.now())
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [start])
  return <time>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</time>
}

function Presence({ state }: { state: ChatState }) {
  const phase = agentPhase(state)
  const lines = companionLines(phase, state)
  const [frame, setFrame] = useState(() => Math.floor(Math.random() * 1000))
  const rotate = state.running && lines.length > 1
  useEffect(() => {
    if (!rotate) return
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    let timer: number | undefined
    const update = () => {
      clearInterval(timer)
      if (!motion.matches) timer = window.setInterval(() => setFrame(n => n + 1), 4000)
    }
    update()
    motion.addEventListener('change', update)
    return () => { clearInterval(timer); motion.removeEventListener('change', update) }
  }, [rotate])
  const last = state.segments.at(-1)
  const building = phase === 'working' && last?.kind === 'message' && last.role === 'card' &&
    activityContent(last.text)?.status === 'building'
  if (!lines.length) return null
  const text = lines[frame % lines.length]
  const waiting = phase === 'approval' || phase === 'question'
  return <div className="presence" data-phase={phase} title={text}>
    {!waiting && !building && state.running && <i aria-hidden="true" className="blocks" />}
    {state.running ? <Elapsed /> : <Icon name="check" size={14} />}
    <span className="full-status">{text}</span>
    {phase === 'streaming' && <span className="compact-status">Writing…</span>}
  </div>
}

export interface Destination {
  id: string
  title: string
}

interface PickedFile {
  key: string
  name: string
  mime: string
  size: number
  file?: File
  uploaded?: UploadRef
  sendOriginal?: boolean
}

interface Replacement {
  text: string
  steerId?: string
}

const MAX_FILES = 10
const MAX_FILE_BYTES = 25 * 1024 * 1024
const Terminal = lazy(() => import('./Terminal.js'))

/**
 * One conversation. Mounted per navigation (keyed by the parent), so every async response
 * is fenced on the generation counter — invalidated wholesale on unmount — and nothing
 * leaks across chats. A new conversation never uses the literal 'new': it generates its own
 * client id up front and every mutation, follow-up and recovery poll targets that same id.
 */
export function Chat({ client, session, destination, onMenu, onRunFinished, onNew, tools, onActive }: {
  client: BridgeClient
  session: Session
  destination: Destination | null
  onMenu: () => void
  tools: React.ReactNode
  onActive: (id: string, running: boolean) => void
  onRunFinished?: () => void
  onNew: () => void
}) {
  const [state, dispatch] = useReducer(chatReducer, initialChatState)
  const [draft, setDraft] = useState('')
  const [model, setModel] = useState('')
  const [fusionActive, setFusionActive] = useState(false)
  const [opening, setOpening] = useState(!!destination)
  const [retrying, setRetrying] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [agent, setAgent] = useState('')
  const [terminal, setTerminal] = useState(false)
  const [freebuff, setFreebuff] = useState(false)
  const [historyId, setHistoryId] = useState('')
  const [title, setTitle] = useState(destination?.title ?? '')
  const [completions, setCompletions] = useState<Awaited<ReturnType<BridgeClient['completeSlash']>>>({ items: [] })
  const [openFailed, setOpenFailed] = useState(false)
  const [cachedView, setCachedView] = useState(false)
  const [recovering, setRecovering] = useState(false)
  const [controlError, setControlError] = useState('')
  const [controlBusy, setControlBusy] = useState(false)
  const [steered, setSteered] = useState<Replacement | null>(null)
  const [bound, setBound] = useState(false)
  const [modelMenu, setModelMenu] = useState(false)
  const lastCatalog = useRef<Catalog>(undefined)
  const [activity, setActivity] = useState(false)
  const [files, setFiles] = useState<PickedFile[]>([])
  const [uploading, setUploading] = useState(false)
  const [fileError, setFileError] = useState('')
  const [fusionConfirm, setFusionConfirm] = useState<{ offer: FusionConfirmation; error: string; busy: boolean } | null>(null)
  const fusionLock = useRef(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const uploadAbort = useRef<AbortController | null>(null)

  const generation = useRef(0)
  const mounted = useRef(true)
  const ownsStream = useRef(false)
  const admission = useRef<string | undefined>(undefined)
  const streamFence = useRef(0)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const scroll = useTranscriptScroll(state.segments, cachedView)
  const stream = useRef<ReturnType<typeof turnStream> | null>(null)
  const connection = useRef<AbortController | null>(null)

  const isNew = !destination
  const alias = destination?.id ?? 'new'
  const isBot = alias.startsWith('bot:')
  const [newId] = useState(() => 'c-' + uuid())
  const threadRef = useRef('')
  const [liveThread, setLiveThread] = useState('')
  // The id every mutation targets: never the literal 'new', never a bare bot alias.
  const mutationTarget = isNew ? newId : (threadRef.current || (isBot ? '' : alias))
  const draftKeyBase = scopedKey(session.baseUrl, 'draft', alias)
  const draftKeyBound = scopedKey(session.baseUrl, 'draft', isNew ? newId : alias)
  const draftKey = useRef(draftKeyBase)

  useEffect(() => {
    if (!opening && !cachedView && !openFailed) onActive(destination?.id ?? (bound ? newId : ''), state.running)
  }, [opening, cachedView, openFailed, destination, bound, newId, state.running, onActive])

  useEffect(() => {
    if (!activity) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setActivity(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [activity])

  // Everything dies with the component: invalidate every in-flight closure.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      generation.current++
      streamFence.current++
      stream.current?.cancel()
      connection.current?.abort()
      uploadAbort.current?.abort()
      uploadAbort.current = null
    }
  }, [])

  const applySnapshot = useCallback((snapshot: OpenedThread) => {
    const history = historyToSegments(snapshot.messages ?? [], snapshot.running === true)
    const segments = syncPrompts(history, snapshot.prompts)
    dispatch({ type: 'load', segments, running: snapshot.running === true })
    setModel(snapshot.info?.model ?? '')
    setFusionActive(!!snapshot.info?.fusion_routing)
    setAgent(snapshot.agent?.name ?? '')
    setTerminal(snapshot.agent?.transport === 'terminal')
    setFreebuff((snapshot.agent?.id ?? snapshot.agent?.name)?.toLowerCase() === 'freebuff')
    setHistoryId(snapshot.sessionId || snapshot.threadId)
    if (!isBot && snapshot.info?.title) setTitle(snapshot.info.title)
    threadRef.current = snapshot.threadId || threadRef.current
    setLiveThread(threadRef.current)
    setOpening(false)
    setOpenFailed(false)
  }, [isBot])

  // Opening: full open via the current alias. A cached fallback renders read-only and is
  // never treated as live; the watch keeps retrying until a healthy read arrives.
  useEffect(() => {
    const fence = generation.current
    setOpening(true)
    setRetrying(false)
    setCachedView(false)
    setRecovering(false)
    setControlError('')
    // A retry on a new chat can only follow an accepted, disconnected run.
    // Reopen that exact client ID instead of resetting to a blank composer.
    setBound(isNew && attempt > 0)
    setOpenFailed(false)
    dispatch({ type: 'reset' })
    setModel('')
    threadRef.current = ''
    if (isNew && attempt === 0) {
      threadRef.current = newId
      setLiveThread(newId)
      setOpening(false)
      return
    }
    const preview = !isBot && !isNew ? client.previewThread?.(alias) : undefined
    if (preview) {
      dispatch({ type: 'load', segments: historyToSegments(preview), running: false })
      setCachedView(true)
      setOpening(false)
    }
    const cancel = watchConversation(
      () => isBot ? client.openBot(alias.slice(4), { lazyTools: true }) : client.openThread(isNew ? newId : alias, { lazyTools: true }),
      snapshot => {
        if (!mounted.current || generation.current !== fence) return
        applySnapshot(snapshot)
        setCachedView(false)
      },
      cached => {
        if (!mounted.current || generation.current !== fence) return
        dispatch({ type: 'load', segments: historyToSegments(cached.messages ?? []), running: false })
        setCachedView(true)
        setOpening(false)
      },
      error => {
        if (!mounted.current || generation.current !== fence) return
        dispatch({ type: 'error', text: error instanceof Error ? error.message : 'Could not open this conversation.' })
        setOpening(false)
        setOpenFailed(true)
      },
      () => { if (mounted.current && generation.current === fence) setRetrying(true) },
    )
    return cancel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, alias, attempt])

  // The single status loop: while the turn runs without an owned stream (remote run or
  // dropped recovery), poll live status. Terminal status with a cached full read keeps
  // polling; transient failures retry. Cached reads never count as evidence.
  const remoteWatch = !terminal && !controlBusy && ((state.running && !ownsStream.current) || recovering)
  useEffect(() => {
    if (!remoteWatch || (isNew && !bound) || cachedView) return
    const fence = generation.current
    const run = streamFence.current
    return watchTurn(client, {
      admissionId: admission.current,
      threadId: threadRef.current, profile: isBot ? alias.slice(4) : undefined, recovering,
      current: () => mounted.current && generation.current === fence && streamFence.current === run,
      prompts: prompts => dispatch({ type: 'syncPrompts', prompts }),
      ready: full => {
        applySnapshot(full)
        setRecovering(false)
        onRunFinished?.()
      },
      failed: () => {
        setRecovering(false)
        setOpenFailed(true)
        dispatch({ type: 'error', text: 'Could not reconnect. Reload this conversation to check the reply.' })
      },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteWatch, alias, client, cachedView, recovering, isNew, isBot, bound, newId])

  // Draft restore for this destination only.
  useEffect(() => {
    setDraft(readScoped(draftKey.current))
  }, [])

  const editDraft = useCallback((value: string) => {
    setDraft(value)
    writeScoped(draftKey.current, value)
  }, [])

  useEffect(() => {
    if (!state.running) setSteered(null)
    if (!steered) return
    const timer = setTimeout(() => setSteered(null), 4000)
    return () => clearTimeout(timer)
  }, [steered, state.running])

  useLayoutEffect(() => {
    const input = composerRef.current
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${input.scrollHeight + 2}px`
  }, [draft])

  useEffect(() => {
    setCompletions({ items: [] })
    if (!draft.startsWith('/') || agent || opening || cachedView || openFailed || state.running || files.length) return
    let live = true
    const timer = setTimeout(() => {
      void client.completeSlash(draft, isNew && !bound ? undefined : mutationTarget).then(result => {
        if (live && Array.isArray(result?.items)) setCompletions(result)
      }).catch(() => {})
    }, 160)
    return () => { live = false; clearTimeout(timer) }
  }, [draft, client, mutationTarget, state.running, agent, opening, openFailed, cachedView, files.length, isNew, bound])

  const complete = (text: string) => {
    editDraft(applyCompletion(draft, text, completions.replace_from))
    composerRef.current?.focus()
  }

  const send = useCallback(async (replacement?: Replacement) => {
    const text = replacement?.text ?? draft.trim()
    const staged = [...files]
    if ((!text && !staged.length) || (state.running && !replacement) || opening || cachedView || openFailed || recovering || ownsStream.current || controlBusy || uploading || fusionConfirm || fusionLock.current) return
    const target = mutationTarget
    if (!target) return
    const fence = generation.current
    const local = !agent && !replacement && !staged.length && localSlash(text)
    if (local) {
      editDraft('')
      if (local === 'model') setModelMenu(true)
      else onNew()
      return
    }
    const command = !replacement && !agent && !staged.length && slashCommand(text)
    if (command) {
      setControlBusy(true)
      setControlError('')
      try {
        const result = await client.execSlash(command, target)
        if (!mounted.current || generation.current !== fence) return
        if (readScoped(draftKey.current) === draft) editDraft('')
        dispatch({ type: 'append', segment: { kind: 'message', role: 'notice', id: uuid(),
          text: result.output || result.message || result.notice || result.display || result.warning || 'Command completed.' } })
      } catch (error) {
        if (mounted.current && generation.current === fence) setControlError(error instanceof Error ? error.message : 'Command failed.')
      } finally { if (mounted.current) setControlBusy(false) }
      return
    }
    const run = ++streamFence.current
    // Double-send guard: the draft is consumed synchronously, before any await.
    ownsStream.current = true

    // Attachments upload only on an explicit submit, one at a time. Any failure means
    // nothing was sent: the draft and every file stay exactly where the user left them.
    const refsByKey = new Map<string, UploadRef>()
    if (staged.length) {
      setUploading(true)
      setFileError('')
      const abort = new AbortController()
      uploadAbort.current?.abort()
      uploadAbort.current = abort
      try {
        for (const entry of staged) {
          // A superseded or stale upload never proceeds to the next file.
          if (!mounted.current || generation.current !== fence || streamFence.current !== run || abort.signal.aborted) {
            throw new Error('The upload was interrupted. Nothing was sent.')
          }
          if (!entry.uploaded && !entry.file) throw new Error('A file needs to be attached again.')
          const ref = entry.uploaded ?? await uploadFile(session,
            await prepareBrowserAttachment(entry.file as File, entry.sendOriginal === true, abort.signal), abort.signal)
          refsByKey.set(entry.key, ref)
        }
      } catch (failure) {
        ownsStream.current = false
        if (mounted.current && generation.current === fence && streamFence.current === run) {
          setUploading(false)
          setFileError(failure instanceof Error ? failure.message : 'The upload failed. Nothing was sent.')
        }
        return
      }
      // A navigation or newer send while uploading makes these results stale: never send them.
      if (!mounted.current || generation.current !== fence || streamFence.current !== run) {
        ownsStream.current = false
        return
      }
      uploadAbort.current = null
      setUploading(false)
    }
    const refs = staged.map(entry => refsByKey.get(entry.key)).filter((ref): ref is UploadRef => !!ref)
    editDraft('')
    setControlError('')
    dispatch({ type: 'clearErrors' })
    setFiles([])
    const attachmentNote = staged.length ? `${staged.length === 1 ? staged[0].name : `${staged.length} attachments`}` : ''
    scroll.follow()
    dispatch({ type: 'append', segment: { id: `u-${Date.now()}`, kind: 'message', role: 'user', text: text || attachmentNote,
      media: text ? staged.map(entry => entry.name).join('\n') : undefined } })
    dispatch({ type: 'running', value: true })

    const runId = uuid()
    admission.current = undefined
    const writer = turnStream(runId, dispatch)
    stream.current = writer
    const transport = new AbortController()
    connection.current = transport
    let accepted = false
    let finished = false
    let fusionPick: { model: string; provider?: string } | null = null
    const promptArgs = new Map<string, string>()

    const failUnaccepted = (reason?: string) => {
      // Unknown whether the gateway saw it — never claim nothing was sent, and never
      // overwrite whatever the user typed in the meantime.
      if (!readScoped(draftKey.current)) editDraft(text)
      setFiles(prev => [
        ...staged.map(entry => ({ ...entry, file: undefined, uploaded: refsByKey.get(entry.key) ?? entry.uploaded })),
        ...prev.filter(entry => !staged.some(oldFile => oldFile.key === entry.key)),
      ])
      dispatch({ type: 'error', text: reason || 'The message may not have been sent — check the conversation before sending it again.' })
    }

    try {
      await client.run(target, text, runId, {
        signal: transport.signal,
        onEvent: rawEvent => {
          if (finished || !mounted.current || generation.current !== fence || streamFence.current !== run) return
          const data = (rawEvent.data ?? {}) as Record<string, unknown>
          // The gateway emits data-only SSE: the type lives inside the JSON payload.
          const type = typeof data.type === 'string' ? data.type : rawEvent.type
          switch (type) {
            case 'RUN_STARTED':
              admission.current = typeof data.admissionId === 'string' ? data.admissionId : undefined
              accepted = true
              if (isNew && !bound) {
                // First acceptance binds the client id: migrate the draft scope so a
                // following new chat starts clean, and unlock model/Activity.
                const carried = readScoped(draftKey.current)
                if (carried) {
                  writeScoped(draftKeyBound, carried)
                  writeScoped(draftKey.current, '')
                }
                draftKey.current = draftKeyBound
                setBound(true)
                setTitle(text.slice(0, 64) || attachmentNote)
              }
              break
            case 'TEXT_MESSAGE_CONTENT':
              writer.write('delta', data)
              break
            case 'TEXT_MESSAGE_START':
            case 'TEXT_MESSAGE_END':
              writer.end()
              break
            case 'THINKING_TEXT_MESSAGE_START':
            case 'REASONING_MESSAGE_START':
              writer.end()
              dispatch({ type: 'reasoning', active: true })
              break
            case 'THINKING_TEXT_MESSAGE_CONTENT':
            case 'REASONING_MESSAGE_CONTENT':
              writer.write('reasoningDelta', data)
              break
            case 'THINKING_TEXT_MESSAGE_END':
            case 'REASONING_MESSAGE_END':
              writer.end()
              dispatch({ type: 'reasoning', active: false })
              break
            case 'ACTIVITY_SNAPSHOT':
              if (typeof data.messageId === 'string' && data.content && typeof data.content === 'object'
                && (data.activityType === 'open-generative-ui' || data.activityType === 'hermes-browser-live')) {
                writer.end()
                dispatch({ type: 'activity', id: `${runId}-card-${data.messageId}`,
                  role: data.activityType === 'hermes-browser-live' ? 'browser' : 'card', text: JSON.stringify(data.content) })
              }
              break
            case 'TOOL_CALL_START':
              writer.end()
              if (String(data.toolCallName ?? '').startsWith('hermes_prompt_')) {
                promptArgs.set(String(data.toolCallId), '')
              }
              dispatch({ type: 'tool', id: `${runId}-tool-${data.toolCallId}`, name: String(data.toolCallName ?? 'tool') })
              break
            case 'TOOL_CALL_ARGS': {
              const id = String(data.toolCallId)
              const delta = String(data.delta ?? '')
              if (promptArgs.has(id)) promptArgs.set(id, (promptArgs.get(id) ?? '') + delta)
              else dispatch({ type: 'toolArgs', id: `${runId}-tool-${id}`, delta })
              break
            }
            case 'TOOL_CALL_END': {
              const id = String(data.toolCallId)
              const args = promptArgs.get(id)
              if (args) dispatch({ type: 'prompt', id: `${runId}-tool-${id}`, args })
              promptArgs.delete(id)
              break
            }
            case 'TOOL_CALL_RESULT':
              dispatch({ type: 'toolResult', id: `${runId}-tool-${data.toolCallId}`, result: String(data.content ?? 'done') })
              break
            case 'CUSTOM': {
              const value = data.value as Record<string, unknown> | undefined
              if (data.name === 'hermes.thinking' && typeof value?.text === 'string') {
                dispatch({ type: 'workLabel', text: value.text })
              }
              if (data.name === 'hermes.reaction' && value) {
                writer.flush()
                dispatch({ type: 'reaction', value })
              }
              if (data.name === 'hermes.system' && typeof value?.summary === 'string') {
                writer.end()
                dispatch({ type: 'append', segment: { id: uuid(), kind: 'message', role: 'notice',
                  text: value.summary, detail: typeof value.detail === 'string' ? value.detail : undefined } })
              }
              if (data.name === 'hermes.turn.metrics' && value) {
                const numeric = (key: string) => typeof value[key] === 'number' ? value[key] as number : undefined
                dispatch({
                  type: 'metrics',
                  value: {
                    inputTokens: numeric('inputTokens') ?? numeric('input_tokens'),
                    outputTokens: numeric('outputTokens') ?? numeric('output_tokens'),
                    cacheReadTokens: numeric('cacheReadTokens') ?? numeric('cache_read_tokens'),
                    cacheHitPct: numeric('cacheHitPct') ?? numeric('cache_hit_pct'),
                    durationMs: numeric('durationMs') ?? numeric('duration_ms'),
                  },
                })
              }
              if (data.name === 'hermes.fusion.route') {
                const turn = readFusionRoute(value)
                if (turn) {
                  fusionPick = { model: turn.model, provider: turn.provider }
                  dispatch({ type: 'append', segment: { id: `fusion-${runId}`, kind: 'message', role: 'notice', text: fusionCaption(turn), detail: fusionDetail(turn), fusion: true } })
                }
              }
              if (data.name === 'hermes.turn.metrics' && value && fusionPick) {
                const reportedModel = typeof value.model === 'string' ? value.model : ''
                const reportedProvider = typeof value.provider === 'string' ? value.provider : ''
                if (reportedModel) {
                  const matches = reportedModel === fusionPick.model && (!fusionPick.provider || reportedProvider === fusionPick.provider)
                  const detail = [reportedProvider ? `Provider · ${reportedProvider}` : '',
                    matches ? 'Matches the pick.' : `The pick was ${fusionPick.model} — the report is what the provider recorded, not proof of the route.`]
                    .filter(Boolean).join('\n')
                  dispatch({ type: 'append', segment: { id: `fusion-reported-${runId}`, kind: 'message', role: 'notice', text: `Reported · ${reportedModel}`, detail, fusion: true } })
                }
              }
              if (data.name === 'hermes.request.settled' && typeof value?.promptId === 'string') {
                dispatch({ type: 'promptSettled', id: `${runId}-tool-canonical-${value.promptId}` })
              }
              break
            }
            case 'RUN_ERROR': {
              writer.end()
              finished = true
              ownsStream.current = false
              if (data.code === 'FUSION_NOT_APPLIED') {
                // Nothing was sent: hand the text and the files back unless the user has
                // typed or picked something newer, and never resend automatically.
                if (!readScoped(draftKey.current)) editDraft(text)
                setFiles(prev => [
                  ...staged.map(entry => ({ ...entry, file: undefined, uploaded: refsByKey.get(entry.key) ?? entry.uploaded })),
                  ...prev.filter(entry => !staged.some(old => old.key === entry.key)),
                ])
                const offer = readFusionConfirmation(data.fusionConfirmation)
                if (offer) setFusionConfirm({ offer, error: '', busy: false })
              } else if (!accepted) {
                failUnaccepted(typeof data.message === 'string' ? data.message : undefined)
                break
              }
              dispatch({ type: 'error', text: String(data.message ?? 'The run failed.') })
              break
            }
            case 'RUN_FINISHED':
              writer.end()
              finished = true
              ownsStream.current = false
              dispatch({ type: 'finish' })
              break
            default:
              break
          }
          if (finished) {
            transport.abort()
            onRunFinished?.()
          }
        },
      }, refs)
    } catch { /* A transport failure and premature EOF share the same recovery path. */ }

    if (!mounted.current || generation.current !== fence || streamFence.current !== run) return
    writer.end()
    ownsStream.current = false
    if (finished) return
    if (accepted) {
      // Stream ended without a terminal event: the turn may still be running remotely.
      dispatch({ type: 'detached' })
      setRecovering(true)
      return
    }
    failUnaccepted()
  }, [client, mutationTarget, draft, files, uploading, state.running, opening, cachedView, openFailed, recovering, controlBusy, editDraft, isNew, bound, draftKeyBound, session, onRunFinished, fusionConfirm, onNew, agent, scroll.follow])

  const confirmFusion = async () => {
    const current = fusionConfirm
    const target = mutationTarget
    if (!current || !target || fusionLock.current) return
    fusionLock.current = true
    const fence = generation.current
    const stream = streamFence.current
    setFusionConfirm(prev => prev ? { ...prev, busy: true, error: '' } : prev)
    try {
      await client.confirmFusionRoute(target, {
        route: current.offer.route, model: current.offer.model, provider: current.offer.provider, confirm: current.offer.confirm,
      })
      if (!mounted.current || generation.current !== fence || streamFence.current !== stream) return
      // Verified: the warning clears and the restored message stays unsent for an explicit send.
      setFusionConfirm(null)
    } catch (failure) {
      if (!mounted.current || generation.current !== fence) return
      setFusionConfirm(prev => prev ? { ...prev, busy: false, error: failure instanceof Error ? failure.message : 'The confirmation failed.' } : prev)
    } finally {
      fusionLock.current = false
    }
  }

  const cancelFusion = () => {
    setFusionConfirm(null)
    setControlError('Switch cancelled. Message not sent.')
  }

  const pickFiles = (list: FileList | null) => {
    if (!list?.length) return
    if (agent) {
      setFileError('Attachments are not available in direct agent conversations.')
      return
    }
    const incoming = Array.from(list)
    setFileError('')
    if (files.length + incoming.length > MAX_FILES) {
      setFileError(`At most ${MAX_FILES} files per message.`)
      return
    }
    const tooBig = incoming.find(file => file.size > MAX_FILE_BYTES)
    if (tooBig) {
      setFileError(`${tooBig.name} is over 25 MiB.`)
      return
    }
    const entries = incoming.map(file => ({
      key: `${file.name}:${file.size}:${file.lastModified}`,
      name: file.name, mime: file.type || 'application/octet-stream', size: file.size, file,
    }))
    setFiles(prev => {
      const fresh = entries.filter(entry => !prev.some(existing => existing.key === entry.key))
      return [...prev, ...fresh].slice(0, MAX_FILES)
    })
  }

  const stop = async (replacement?: Replacement) => {
    const target = mutationTarget
    if (!target || controlBusy || !state.running || (replacement && recovering)) return
    const fence = generation.current
    const run = streamFence.current
    setControlBusy(true)
    setControlError('')
    try {
      const confirmed = await interruptAndWait(client, target, () => mounted.current && generation.current === fence && streamFence.current === run)
      if (!confirmed || !mounted.current || generation.current !== fence) return
      // Confirmed stopped: anything the old stream still delivers is stale.
      if (streamFence.current === run) streamFence.current++
      stream.current?.end()
      connection.current?.abort()
      ownsStream.current = false
      dispatch({ type: 'stop' })
      setSteered(null)
      setRecovering(false)
      if (replacement && readScoped(draftKey.current) === draft) {
        if (replacement.steerId) dispatch({ type: 'removeSteer', id: replacement.steerId })
        void send(replacement)
      } else onRunFinished?.()
    } catch (failure) {
      if (mounted.current && generation.current === fence) {
        // A failed stop is a control error only — the turn is still running.
        setControlError(failure instanceof Error ? failure.message : String(failure))
      }
    } finally {
      if (mounted.current) setControlBusy(false)
    }
  }

  const steer = useCallback(async () => {
    const text = draft.trim()
    const target = mutationTarget
    if (!text || !target || controlBusy) return
    const fence = generation.current
    setControlBusy(true)
    setControlError('')
    editDraft('')
    try {
      await queueSteer(client, target, text)
      if (!mounted.current || generation.current !== fence) return
      const id = `u-steer-${Date.now()}`
      dispatch({ type: 'append', segment: { id, kind: 'message', role: 'user', text } })
      setSteered({ text, steerId: id })
    } catch (failure) {
      if (!mounted.current || generation.current !== fence) return
      // The steer never left: hand the text back unless the user typed something newer —
      // and the turn keeps running either way.
      if (!readScoped(draftKey.current)) editDraft(text)
      setControlError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (mounted.current) setControlBusy(false)
    }
  }, [client, mutationTarget, draft, controlBusy, editDraft])

  const submitRunning = () => {
    if (recovering || controlBusy) return
    if (agent && draft.trim()) void stop({ text: draft.trim() })
    else if (steered && !draft) void stop(steered)
    else void steer()
  }

  const onComposerKey = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape' && completions.items.length) setCompletions({ items: [] })
    if (event.key === 'Tab' && !event.shiftKey && completions.items.length) {
      event.preventDefault()
      complete(completions.items[0].text)
      return
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (event.repeat) return
      if (state.running) submitRunning()
      else void send()
    }
  }

  const mutationsLive = !cachedView && !openFailed
  const canType = !opening && !cachedView && !openFailed && !recovering
  const canSend = canType && !controlBusy && !state.running && !!mutationTarget && !fusionConfirm
  const promptThread = liveThread || mutationTarget
  const speaker = agent || (isBot ? title : 'Hermes')

  if (terminal && mutationsLive && promptThread) return <div className="chat">
    <header className="chat-header">
      <SidebarButton open={onMenu} />
      <h1>{title || agent} · Terminal</h1>
      {tools}
    </header>
    <Suspense fallback={<div className="work-status">Opening terminal…</div>}>
      <Terminal session={session} threadId={promptThread} freebuff={freebuff} />
    </Suspense>
  </div>

  return (
    <div className="chat">
      <header className="chat-header">
        <SidebarButton open={onMenu} />
        <div className="chat-title">
          <h1 title={title}>{opening ? title || speaker : speaker}</h1>
          {mutationsLive && !recovering && !opening && <Presence state={state} />}
        </div>
        {!agent && <button className="header-btn" title="Activity" aria-label="Activity" aria-pressed={activity}
          disabled={opening || !mutationsLive} onClick={() => setActivity(!activity)}>
          <Icon name="activity" /><span>Activity</span>
        </button>}
        {tools}
      </header>
      {state.error ? <div className="error-banner" role="alert">{state.error}
        {openFailed && <button onClick={() => setAttempt(n => n + 1)}>Try again</button>}</div> : null}
      {controlError ? <div className="error-banner" role="alert">{controlError}</div> : null}
      {recovering ? <div className="error-banner recovering" role="status">Connection dropped — watching the turn continue…</div> : null}
      {cachedView ? <div className="error-banner" role="status">The gateway is unreachable — showing the last copy, read-only.</div> : null}
      <div className="chat-body">
        <div className="reading-pane">
          <div className="transcript-wrap" ref={scroll.scroller} onScroll={scroll.onScroll}>
            {opening ? <div className="opening" role="status"><i className="blocks" />{retrying ? 'Reconnecting…' : 'Opening conversation…'}</div> :
              <Transcript key={cachedView ? 'offline' : 'live'} segments={state.segments} client={client} threadId={promptThread} session={session}
                sessionId={historyId} speaker={speaker} running={state.running}
                live={mutationsLive} onPromptAnswered={id => dispatch({ type: 'promptSettled', id })}
                onSuggest={text => { editDraft(draft ? `${draft}\n${text}` : text); composerRef.current?.focus() }} />}
          </div>
          {scroll.away && <button className="jump" onClick={scroll.follow}>Latest &darr;</button>}
        </div>
        {activity && !agent && promptThread ? (
          <ActivityRail client={client} threadId={isNew && !bound ? '' : promptThread} baseUrl={session.baseUrl}
            destination={isNew ? newId : alias} metrics={state.metrics} onClose={() => setActivity(false)} />
        ) : null}
      </div>
      <div className="composer" onDragOver={event => event.preventDefault()}
        onDrop={event => {
          if (!event.dataTransfer.files.length) return
          event.preventDefault()
          if (canSend && !uploading) pickFiles(event.dataTransfer.files)
        }}>
        {steered && state.running && !draft && <div className="steer-hint" role="status">Steered. Press Enter again to stop and send as a new turn.</div>}
        {completions.items.length > 0 && <div className="completions">
          {completions.items.slice(0, 6).map(item => <button key={item.text} onClick={() => complete(item.text)}>
            {item.display || item.text}<small>{item.meta}</small>
          </button>)}
        </div>}
        {fusionConfirm ? (
          <div className="fusion-confirm" role="alertdialog" aria-label="Confirm the Fusion switch">
            <div className="fusion-warning">{fusionConfirm.offer.warning}</div>
            <p className="fusion-line">{fusionConfirm.offer.route} · {fusionConfirm.offer.model} · {fusionConfirm.offer.provider}</p>
            {fusionConfirm.error ? <p className="error-text" role="alert">{fusionConfirm.error}</p> : null}
            <div className="confirm-actions">
              <button onClick={cancelFusion} disabled={fusionConfirm.busy}>Cancel</button>
              <button className="primary" disabled={fusionConfirm.busy} onClick={() => void confirmFusion()}>
                {fusionConfirm.busy ? 'Confirming…' : 'Confirm switch'}
              </button>
            </div>
          </div>
        ) : null}
        {files.length ? (
          <ul className="file-chips" aria-label="Attachments">
            {files.map(entry => (
              <li key={entry.key} className="file-chip">
                <span className="file-chip-name">{entry.name}</span>
                {entry.file && !entry.uploaded && <button type="button" aria-pressed={entry.sendOriginal === true}
                  disabled={uploading} aria-label={'Send original: ' + entry.name}
                  onClick={() => setFiles(prev => prev.map(item => item.key === entry.key
                    ? { ...item, sendOriginal: !item.sendOriginal } : item))}>
                  {entry.sendOriginal ? 'Original' : 'Auto'}
                </button>}
                <button type="button" aria-label={`Remove ${entry.name}`} disabled={uploading}
                  onClick={() => setFiles(prev => prev.filter(item => item.key !== entry.key))}>×</button>
              </li>
            ))}
          </ul>
        ) : null}
        {uploading ? <p className="notice" role="status">Uploading…</p> : null}
        {fileError ? <p className="error-text" role="alert">{fileError}</p> : null}
        <div className="composer-inner">
          <input ref={fileInputRef} type="file" multiple hidden aria-hidden="true" tabIndex={-1}
            onChange={event => { pickFiles(event.target.files); event.target.value = '' }} />
          <textarea
            ref={composerRef}
            value={draft}
            rows={1}
            placeholder={`Message ${speaker}`}
            aria-label="Message"
            disabled={!canType || uploading}
            onPaste={event => {
              if (canSend && event.clipboardData.files.length) {
                event.preventDefault()
                pickFiles(event.clipboardData.files)
              }
            }}
            onChange={event => editDraft(event.target.value)}
            onKeyDown={onComposerKey}
          />
          {state.running ?
            <button className="send-btn stop" title="Stop" aria-label="Stop" disabled={controlBusy || !mutationsLive} onClick={() => void stop()}><Icon name="stop" size={18} /></button> :
            <button className="send-btn" title="Send" aria-label="Send" disabled={!canSend || uploading || (!draft.trim() && !files.length)} onClick={() => void send()}><Icon name="send" size={19} /></button>}
          <div className="composer-tools">
            {!agent && <button type="button" className="icon-btn attach-btn" title="Attach files" aria-label="Attach files"
                disabled={!canType || state.running || uploading || files.length >= MAX_FILES}
                onClick={() => fileInputRef.current?.click()}><Icon name="clip" size={16} /></button>}
            <button className="model-btn" title={model || 'Choose a model'} aria-label={`Choose a model${model ? `: ${model}` : ''}`}
              onClick={() => setModelMenu(true)} disabled={opening || !mutationsLive || !!fusionConfirm || fusionLock.current || state.running || uploading}>
              <span>{agent ? model && model !== agent ? model : 'Agent model' : modelName(model) || 'Choose model'}</span><Icon name="down" size={12} />
            </button>
            {state.running && (draft.trim() || steered) ?
              <button className="steer-btn" disabled={controlBusy || !canType} onClick={submitRunning}>
                {agent ? 'Stop & send' : steered && !draft ? 'Redirect' : 'Steer'}
              </button> :
              <span className="key-hint">{state.running ? agent ? 'enter stops and sends' : 'enter steers · enter twice redirects' : 'enter sends · shift+enter new line'}</span>}
          </div>
        </div>
      </div>
      {modelMenu && promptThread ? (
        <ModelMenu key={promptThread} client={client} agent={agent} threadId={promptThread} fusionActive={fusionActive} cache={lastCatalog}
          onChanged={(next, fusion) => { setModel(next); setFusionActive(fusion) }} onClose={() => setModelMenu(false)} />
      ) : null}
    </div>
  )
}
