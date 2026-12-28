import { FilePreviewPane } from './ui/FilePreviewPane.js'
import type { FilePosition } from './data/index.js'
import { useEffect, useGlobalProps, useInitData, useMemo, useReducer, useRef, useState } from '@lynx-js/react'
import { Input } from '@lynx-js/lynx-ui'
import type { InputRef } from '@lynx-js/lynx-ui'
import { configStore, createBridgeClient, openWorkspace, scanPairingCodeNative, threadStore, verifyPairing, type BridgeConfig, type Destination } from './data/index.js'
import { Workspace, type Section } from './ui/Workspace.js'
import { AgentPrompt } from './ui/AgentPrompt.js'
import { FormattedText, Notice, PathText, ToolRow } from './ui/Transcript.js'
import { RichContent } from './ui/RichContent.js'
import { dark, light, ink, ThemeContext, useTheme } from './ui/theme.js'
import { appearance, modelPickerVisible, pickAttachment, type ModelInfo, type SessionRow, type UploadRef } from './data/index.js'
import { ChatHeader, ChatDetails, Sidebar, type ChatMenu } from './ui/ChatNavigation.js'
import { useDrawer } from './ui/drawer.js'
import { useReduceMotion } from './brand/reduce-motion.js'
import './ui/controls.css'
import { ModelPicker, useModelCatalog } from './ui/ModelPicker.js'
import { AttachmentMenu } from './ui/AttachmentMenu.js'
import { manualPairing, parsePairingLink } from './data/pairing.js'
import { joinRemote, leaveRemote, remoteDevice, remoteInvitation, type Invitation } from './data/remote.js'
import { Diagnostics } from './ui/Diagnostics.js'
import { monitorBridge, type Connection } from './ui/connection.js'
import { chatReducer, historyToSegments, initialChatState, transcriptRows, type Segment } from './ui/store.js'
import { LaunchLockup } from './brand/LaunchLockup.js'
import { ConversationLoading } from './brand/ConversationLoading.js'
import { Wave } from './brand/WorkLabel.js'
import { companionLines } from './brand/companion.js'
import { headerPhase, brandDateLabel, type BridgePhase } from './brand/motion-state.js'
import { notificationDestination, notificationNonce } from './ui/notification.js'
import { applyCompletion, localSlash, slashCommand, slashKey } from './ui/slash.js'
import { quoteText } from './ui/quote.js'
import { SlashMenu, type SlashItem } from './ui/SlashMenu.js'
import { canCopyText, copyText } from './data/index.js'
import { runStreamOutcome, watchTurn } from './ui/recovery.js'
import { turnStream } from './ui/turn-stream.js'
import { fusionCaption, fusionDetail, readFusionConfirmation, readFusionRoute, type FusionTurn } from './model/fusion-route.js'
import { watchConversation } from './ui/reopen.js'
import { interruptAndWait, queueSteer } from './ui/steer.js'

export function App() {
  const route = (useInitData() as { route?: string }).route ?? 'chats'
  const [day, setDay] = useState(() => appearance.load())
  if (route === 'activity') return <Placeholder title="Activity" copy="Automations and running work arrive in a later milestone." />
  const toggle = () => {
    appearance.save(!day)
    setDay(!day)
  }
  return <ThemeContext.Provider value={{ colors: day ? light : dark, toggle }}>
    <Chat initialSection={route === 'bots' ? 'Bots' : null} />
  </ThemeContext.Provider>
}

function Placeholder({ title, copy }: { title: string; copy: string }) {
  const styles = useStyles()
  return (
    <view style={styles.placeholder}>
      <text style={styles.overline}>INTERFRANGE</text>
      <text style={styles.title}>{title}</text>
      <text style={styles.emptyCopy}>{copy}</text>
    </view>
  )
}

function Chat({ initialSection }: { initialSection: Section | null }) {
  const styles = useStyles()
  const { colors } = useTheme()
  const session = useRef('')
  const [config, setConfig] = useState<BridgeConfig | null>(() => configStore.load())
  const [replacing, setReplacing] = useState(false)
  const [invitation, setInvitation] = useState<(Invitation & { id: number })>()
  const [pairNotice, setPairNotice] = useState('')
  const [linkedBridge, setLinkedBridge] = useState<{ config: BridgeConfig; id: number }>()
  const pairingGeneration = useRef(0)
  const monitor = useRef<ReturnType<typeof monitorBridge> | null>(null)
  const cancelPairing = () => {
    pairingGeneration.current++
    setInvitation(undefined)
    setLinkedBridge(undefined)
    setPairNotice('')
    setReplacing(false)
  }
  const [tab, setTab] = useState<'chat' | 'diagnostics'>('chat')
  const [state, dispatch] = useReducer(chatReducer, initialChatState)
  const draftRef = useRef('')
  const composerInputRef = useRef<InputRef>(null)
  const [hasDraft, setHasDraft] = useState(false)
  const [bridge, setBridge] = useState<BridgePhase>('connecting')
  const online = bridge === 'connected'
  const activeRun = useRef<string | null>(null)
  const admission = useRef<string | undefined>(undefined)
  const stream = useRef<{ writer: ReturnType<typeof turnStream>; transport?: AbortController } | null>(null)
  const detach = (keepPartial = false) => {
    activeRun.current = null
    const previous = stream.current
    stream.current = null
    if (keepPartial) previous?.writer.end()
    else previous?.writer.cancel()
    previous?.transport?.abort()
  }
  const runningRef = useRef(false)
  runningRef.current = state.running
  const [recovering, setRecovering] = useState(false)
  const phase = headerPhase(recovering && online ? 'reconnecting' : bridge, state)
  const [reload, setReload] = useState(0)
  const [slashDraft, setSlashDraft] = useState('')
  const [slashRemote, setSlashRemote] = useState<{ items: SlashItem[]; replace_from?: number | null } | null>(null)
  const [slashBlur, setSlashBlur] = useState(false)
  const steerToken = useRef(0)
  const steerFlight = useRef(false)
  const [steerBusy, setSteerBusy] = useState(false)
  const [steerNote, setSteerNote] = useState<{ id: string; text: string } | null>(null)
  const steerTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const commandPending = useRef(false)
  const commandToken = useRef(0)
  const slashHide = useRef<ReturnType<typeof setTimeout> | null>(null)
  const filledSlash = useRef<string | null>(null)
  const cancelSlashHide = () => {
    if (slashHide.current) {
      clearTimeout(slashHide.current)
      slashHide.current = null
    }
  }
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [connectionError, setConnectionError] = useState<string | null>(null)
  const [section, setSection] = useState<Section | null>(initialSection)
  const [menu, setMenu] = useState<ChatMenu>(null)
  const [destination, setDestination] = useState(() => threadStore.load())
  const [recent, setRecent] = useState<SessionRow[]>([])
  const [deleted, setDeleted] = useState<string[]>([])
  const deleting = useRef(new Set<string>())
  const [sessionTitle, setSessionTitle] = useState('')
  const currentDestination = useRef(destination)
  currentDestination.current = destination
  const titleVersion = useRef(0)
  const [model, setModel] = useState<ModelInfo>({})
  // Receipt of the route Fusion picked for the current turn — display only, never
  // written back into model state, and no guarantee of what actually executed.
  const [fusionTurn, setFusionTurn] = useState<FusionTurn | null>(null)
  // A run-time Fusion challenge awaiting the user's explicit answer. The token lives
  // only in this state — never rendered, never logged — and the message stays unsent
  // in the composer until the user sends it again themselves.
  const [fusionChallenge, setFusionChallenge] = useState<{
    route: 'lead' | 'sidekick'; model: string; provider: string; confirm: string
    warning: string; threadId: string; error?: string
  } | null>(null)
  const [fusionConfirmBusy, setFusionConfirmBusy] = useState(false)
  const fusionConfirmLock = useRef(false)
  const [showModels, setShowModels] = useState(false)
  const [picker, setPicker] = useState(false)
  const [activePreview, setActivePreview] = useState<{
    client: ReturnType<typeof createBridgeClient>
    destination: Destination
    thread: string
    file: FilePosition
  } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploads, setUploads] = useState<Record<string, UploadRef[]>>({})
  const uploadKey = `${destination.kind}:${destination.id}`
  const files = uploads[uploadKey] ?? []
  const ready = hasDraft || files.length > 0
  const pick = async (source: string) => {
    if (uploading || commandPending.current) return
    setPicker(false)
    setUploading(true)
    // Pairing and destination are captured now: a re-pair discards the result entirely (the
    // upload ids belong to the old bridge), and files only ever land in the conversation they
    // were picked for — never wherever the user happens to be when the picker returns.
    const pairing = client
    const key = uploadKey
    try {
      const result = await pickAttachment(source, 10 - files.length)
      if (pairing !== currentClient.current) return
      if (result.files?.length) setUploads(prev => ({ ...prev, [key]: [...(prev[key] ?? []), ...result.files!] }))
      // Files belong to the conversation they were picked for even after navigation, but an
      // error is only ever shown where it happened — never splashed onto another chat.
      const liveKey = `${currentDestination.current.kind}:${currentDestination.current.id}`
      if (result.error && liveKey === key) dispatch({ type: 'interruptFailed', text: result.error })
    } catch (error) {
      if (pairing !== currentClient.current) return
      const liveKey = `${currentDestination.current.kind}:${currentDestination.current.id}`
      if (liveKey === key) dispatch({ type: 'interruptFailed', text: String(error) })
    } finally { setUploading(false) }
  }
  const [threadId, setThreadId] = useState('')
  const [openError, setOpenError] = useState('')
  const [cached, setCached] = useState(false)
  const [hydrating, setHydrating] = useState(destination.kind !== 'new')
  const drafts = useRef(new Map<string, string>())
  const [away, setAway] = useState(false)
  const followingLayout = useRef(true)
  const follow = (pinned: boolean) => {
    if (followingLayout.current === pinned) return
    followingLayout.current = pinned
    setAway(!pinned)
  }
  const changeBridge = (next: BridgeConfig | null) => {
    monitor.current?.stop()
    detach()
    cancelPairing()
    setBridge('connecting')
    setConnectionError(null)
    setRecovering(false)
    setTab('chat')
    setShowModels(false)
    setSteerNote(null)
    drafts.current.clear()
    setUploads({})
    draftRef.current = ''
    setHasDraft(false)
    setSlashDraft('')
    setActionMessage(null)
    setThreadId('')
    setSection(null)
    setMenu(null)
    setPicker(false)
    dispatch({ type: 'clear' })
    const fresh = threadStore.fresh()
    threadStore.save(fresh)
    setDestination(fresh)
    setConfig(next)
  }
  const acceptPairing = (next: BridgeConfig) => {
    if (config && config.baseUrl === next.baseUrl && config.token === next.token) {
      cancelPairing()
      void monitor.current?.reconnect()
      return
    }
    configStore.save(next)
    changeBridge(next)
    if (config && config.token !== next.token) leaveRemote(config)
  }
  const beginPairing = (invite?: Invitation) => {
    pairingGeneration.current++
    setSection(null)
    setMenu(null)
    setPicker(false)
    setShowModels(false)
    setTab('chat')
    setPairNotice('')
    setLinkedBridge(undefined)
    setInvitation(invite && { ...invite, id: pairingGeneration.current })
    setReplacing(true)
  }
  const choose = (item: Destination) => {
    setFusionTurn(null)
    setFusionChallenge(null)
    setMenu(null)
    setPicker(false)
    setSection(null)
    setSlashDraft('')
    setSlashRemote(null)
    setActionMessage(null)
    filledSlash.current = null
    if (item.id === destination.id && item.kind === destination.kind && !openError) return
    // A new conversation acquires a stored session ID after acceptance.
    const savedKey = destination.kind === 'new' && session.current && state.segments.length
      ? `thread:${session.current}` : uploadKey
    if (draftRef.current) drafts.current.set(savedKey, draftRef.current)
    else drafts.current.delete(savedKey)
    if (savedKey !== uploadKey && files.length) {
      setUploads(prev => ({ ...prev, [savedKey]: files, [uploadKey]: [] }))
    }
    draftRef.current = drafts.current.get(`${item.kind}:${item.id}`) ?? ''
    setHasDraft(!!draftRef.current.trim())
    detach()
    setHydrating(item.kind !== 'new')
    setCached(false)
    setOpenError('')
    setThreadId('')
    setSessionTitle('')
    follow(true)
    dispatch({ type: 'clear' })
    setDestination(item)
  }
  const reduced = useReduceMotion()
  const touchOrigin = useRef<{ x: number; y: number } | null>(null)
  const pendingScroll = useRef<number | null>(null)

  const client = useMemo(() => (config ? createBridgeClient(config) : null), [config])
  useEffect(() => { setRecent([]); setDeleted([]) }, [client])
  const currentClient = useRef(client)
  currentClient.current = client
  const removeThread = async (id: string) => {
    if (!client || deleting.current.has(id) || (state.running && session.current === id)) throw new Error('Thread busy')
    deleting.current.add(id)
    try {
      await client.deleteSession(id)
      if (client !== currentClient.current) return
      setDeleted(old => [...old, id])
      setRecent(old => old.filter(item => item.id !== id))
      const active = currentDestination.current
      const keys = [`thread:${id}`]
      if (active.id === id || session.current === id && active === destination) {
        titleVersion.current++
        keys.push(`${active.kind}:${active.id}`)
        draftRef.current = ''
        choose(threadStore.fresh())
      }
      for (const key of keys) drafts.current.delete(key)
      setUploads(old => Object.fromEntries(Object.entries(old).filter(([key]) => !keys.includes(key))))
    } finally {
      deleting.current.delete(id)
    }
  }
  const agent = destination.kind === 'agent'
  const catalog = useModelCatalog(client, !threadId || agent && !showModels ? null : destination.kind === 'new' ? '' : threadId)
  const modelName = model.model || catalog.catalog?.model || 'Model'

  // Pairing deep links arrive as init data on cold start and as global props afterwards.
  const initData = useInitData() as { pairLink?: string; androidWorkspace?: boolean; attachments?: boolean; openThread?: string }
  const globalProps = useGlobalProps() as { pairLink?: string; workspaceReturn?: string; modelBack?: string; openThread?: string } | undefined
  const back = globalProps?.modelBack
  const handlesBack = !!(replacing || menu || section || showModels || picker || actionMessage || tab === 'diagnostics')
  useEffect(() => {
    modelPickerVisible(handlesBack)
    return () => modelPickerVisible(false)
  }, [handlesBack])
  useEffect(() => {
    if (menu || section) setActionMessage(null)
  }, [menu, section])
  useEffect(() => {
    if (!back || showModels) return
    if (replacing) cancelPairing()
    else if (tab === 'diagnostics') setTab('chat')
    else if (menu) setMenu(null)
    else if (section) setSection(null)
    else if (actionMessage) setActionMessage(null)
    else setPicker(false)
  }, [back])
  const sidebar = () => {
    void composerInputRef.current?.blur()
    setMenu(null)
    setSection('Threads')
  }
  const drawer = useDrawer(!!section, !!menu || picker || showModels || tab !== 'chat', next => next ? sidebar() : setSection(null))
  const lastSection = useRef<Section>('Threads')
  if (section) lastSection.current = section
  const sections: Section[] = ['Threads', 'Rooms', 'Bots', 'Agents', 'More']
  const canAttach = (!!initData.androidWorkspace || !!initData.attachments) && destination.kind !== 'agent' &&
    !!threadId && !state.running && !hydrating && !recovering && online
  const fromSection = useRef<Section | null>(null)
  const launch = (route: string) => {
    setMenu(null)
    fromSection.current = section
    setPicker(false)
    if (route === 'models') {
      if (!threadId || agent && (state.running || !online || recovering || hydrating)) return
      void composerInputRef.current?.blur()
      setShowModels(true)
      return
    }
    const item = destination.kind === 'new' && state.segments.length ? { ...destination, kind: 'thread' as const } : destination
    try {
      openWorkspace(route, item, draftRef.current)
    } catch (error) {
      setSection(null)
      dispatch({ type: 'interruptFailed', text: String(error) })
    }
  }
  const returned = globalProps?.workspaceReturn
  useEffect(() => {
    if (!returned) return
    const result = JSON.parse(returned) as { destination?: Destination; draft?: string; model?: string }
    const saved = configStore.load()
    setSection(fromSection.current)
    if (saved?.baseUrl !== config?.baseUrl || saved?.token !== config?.token) {
      changeBridge(saved)
      return
    }
    if (!result.destination) return
    const next = result.destination
    if (activeRun.current && next.id === destination.id) return
    choose(next)
    if (result.draft !== undefined) {
      draftRef.current = result.draft
      setHasDraft(!!result.draft.trim())
      void composerInputRef.current?.setValue(result.draft)
    }
  }, [returned])
  // A notification tap outranks a workspace return: this effect runs after it.
  const opened = globalProps?.openThread ?? initData.openThread ?? null
  const openedNonce = useRef('')
  useEffect(() => {
    if (!opened || !client) return
    const nonce = notificationNonce(opened)
    if (nonce && nonce === openedNonce.current) return
    if (nonce) openedNonce.current = nonce
    const next = notificationDestination(opened)
    if (!next) return
    setMenu(null)
    setPicker(false)
    setSection(null)
    setShowModels(false)
    if (tab !== 'chat') setTab('chat')
    if (next.id !== destination.id || next.kind !== destination.kind) {
      choose(next)
      return
    }
    // Same conversation: a tap means something changed server-side. Reload
    // history unless a locally started stream already owns the transcript;
    // neither the draft nor an active send is disturbed.
    if (!activeRun.current) setReload(count => count + 1)
  }, [opened, client])
  const pairLink = globalProps?.pairLink ?? initData.pairLink ?? null
  useEffect(() => {
    if (!pairLink) return
    const invite = remoteInvitation(pairLink)
    if (invite) {
      beginPairing(invite)
      return
    }
    const parsed = parsePairingLink(pairLink)
    if (!parsed) return
    const candidate: BridgeConfig = { baseUrl: parsed.baseURL, token: parsed.token }
    if (config && config.baseUrl === candidate.baseUrl && config.token === candidate.token) {
      acceptPairing(candidate)
      return
    }
    // External links never change the bridge until the user confirms the destination.
    beginPairing()
    setLinkedBridge({ config: candidate, id: pairingGeneration.current })
  }, [pairLink])

  useEffect(() => {
    if (!client || !config) return
    const watch = monitorBridge(client, config, (phase, error) => {
      setBridge(phase)
      setConnectionError(error)
    }, () => {
      configStore.clear()
      changeBridge(null)
      setPairNotice('Remote access ended. Scan a new code from your PC.')
    })
    monitor.current = watch
    return () => {
      watch.stop()
      detach()
    }
  }, [client])

  // Slash completions are debounced and bound to the draft and destination they
  // were requested for; anything stale is dropped instead of flashing old rows.
  const slashHost = destination.kind !== 'agent'
  useEffect(() => {
    if (!slashDraft || !client || !threadId || !online || state.running || !slashHost || files.length) {
      setSlashRemote(null)
      return
    }
    let live = true
    const draft = slashDraft
    const dest = destination
    const thread = threadId
    const timer = setTimeout(() => {
      client.completeSlash(draft, dest.kind === 'new' ? undefined : thread || undefined)
        .then((result) => {
          if (!live) return
          if (draftRef.current !== draft || currentDestination.current !== dest) return
          setSlashRemote(result)
        })
        .catch(() => { if (live) setSlashRemote(null) })
    }, 140)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [slashDraft, client, online, state.running, slashHost, destination, threadId, files.length])

  // A profile is not a thread ID. Only send to the thread the bridge opened.
  useEffect(() => {
    if (!client) return
    setOpenError('')
    setCached(false)
    follow(true)
    setSessionTitle('')
    titleVersion.current++
    setModel({})
    setFusionTurn(null)
    setFusionChallenge(null)
    setShowModels(false)
    setThreadId('')
    session.current = destination.id
    dispatch({ type: 'clear' })
    if (destination.kind === 'new') {
      setThreadId(destination.id)
      threadStore.save(destination)
      setHydrating(false)
      return
    }
    setHydrating(true)
    // Cache content is display-only: no threadId is assigned from it, so nothing
    // can be sent into a conversation the gateway has not actually opened. The watch
    // keeps retrying behind the scenes and the healthy read rehydrates in place —
    // history, scroll and the draft are never cleared by a retry.
    let cacheShown = false
    const preview = destination.kind === 'thread' ? client.previewThread?.(destination.id) : undefined
    if (preview) {
      cacheShown = true
      setCached(true)
      dispatch({ type: 'hydrate', segments: historyToSegments(preview), running: false })
      setHydrating(false)
    }
    return watchConversation(
      () => destination.kind === 'bot'
        ? client.openBot(destination.id, { lazyTools: true })
        : client.openThread(destination.id, { lazyTools: true }),
      (open) => {
        if (activeRun.current || currentDestination.current !== destination || currentClient.current !== client) return
        setCached(false)
        setThreadId(open.threadId)
        session.current = open.sessionId || destination.id
        if (destination.kind === 'thread') setSessionTitle(open.info?.title || '')
        setModel(open.info || {})
        threadStore.save(destination)
        dispatch({ type: 'hydrate', segments: historyToSegments(open.messages, open.running), running: Boolean(open.running) })
        dispatch({ type: 'syncPrompts', prompts: open.prompts })
        setOpenError('')
        setHydrating(false)
      },
      (open) => {
        if (activeRun.current || currentDestination.current !== destination || currentClient.current !== client) return
        cacheShown = true
        setCached(true)
        setOpenError('')
        dispatch({ type: 'hydrate', segments: historyToSegments(open.messages), running: false })
        setHydrating(false)
      },
      (error) => {
        setOpenError(error instanceof Error ? error.message : String(error))
        setHydrating(false)
      },
      (error) => {
        // Auto-retries continue behind the manual affordance; cached content suppresses both.
        if (!cacheShown) {
          setOpenError(error instanceof Error ? error.message : String(error))
          setHydrating(false)
        }
      },
    )
  }, [client, destination, reload])

  // New thread aliases are bound to a stored session by the bridge during the
  // first turn. Read metadata only; never replace the streaming transcript.
  const syncSession = async (acceptedAt?: number, preview?: string) => {
    if (!client || !threadId || destination.kind === 'agent' || destination.kind === 'bot') return
    const version = titleVersion.current
    try {
      const opened = await client.openThread(threadId, { statusOnly: true })
      if (version !== titleVersion.current || !opened.sessionId || currentDestination.current !== destination) return
      const id = opened.sessionId
      session.current = id
      const name = opened.info?.title?.trim()
      if (name) setSessionTitle(name)
      threadStore.save({ ...destination, kind: 'thread', id, title: name || destination.title || preview || '' })
      setRecent(old => {
        const existing = old.find(row => row.id === id)
        if (!acceptedAt && !existing) return old
        return [{ id, title: name || existing?.title || destination.title, preview: preview || existing?.preview,
          last_active_at: acceptedAt || existing?.last_active_at }, ...old.filter(row => row.id !== id)].slice(0, 50)
      })
    } catch { /* The live turn, not a sidebar refresh, owns the chat error. */ }
  }

  useEffect(() => {
    if (!threadId || state.running || state.outcome !== 'complete') return
    const timer = setTimeout(() => void syncSession(), 4500)
    return () => clearTimeout(timer)
  }, [threadId, state.running, state.outcome])

  // A turn restored from history has no local SSE reader. Check only its
  // running flag until it ends, then read the transcript once.
  const watching = (state.running || recovering) && !activeRun.current && !steerBusy
  useEffect(() => {
    if (!client || !online || !watching || !threadId) return
    return watchTurn(client, {
      admissionId: admission.current,
      threadId, profile: destination.kind === 'bot' ? destination.id : undefined, recovering,
      current: () => currentClient.current === client && currentDestination.current === destination &&
        !activeRun.current && !steerFlight.current,
      prompts: prompts => dispatch({ type: 'syncPrompts', prompts }),
      ready: result => {
        session.current = result.sessionId || session.current
        dispatch({ type: 'hydrate', segments: historyToSegments(result.messages), running: false })
        dispatch({ type: 'syncPrompts', prompts: result.prompts })
        setRecovering(false)
      },
      failed: () => {
        setThreadId('')
        setRecovering(false)
        setOpenError('The reply may still be running. Tap to reconnect.')
        dispatch({ type: 'error', text: '' })
      },
    })
  }, [client, destination, online, watching, threadId, recovering])

  // Keep the newest line in view while a reply streams.
  const rows = useMemo(() => transcriptRows(state.segments), [state.segments])
  // One native target survives folded tools, flattened rows and late media resize.
  // Wait for layout rather than guessing the index of a not-yet-mounted row.
  // Index of the always-present footer in the virtualized list; refreshed every render.
  const endIndex = useRef(1)
  endIndex.current = rows.length + 1
  const scrollEnd = () => {
    if (!followingLayout.current || pendingScroll.current !== null || tab !== 'chat') return
    pendingScroll.current = requestAnimationFrame(() => {
      pendingScroll.current = null
      if (!followingLayout.current) return
      lynx.createSelectorQuery().select('#chat-transcript')
        .invoke({ method: 'scrollToPosition', params: { index: endIndex.current, itemKey: 'transcript-end', alignTo: 'bottom', smooth: false } })
        .exec()
    })
  }
  useEffect(() => {
    if (state.segments.length) scrollEnd()
  }, [state.segments.length, state.running, tab, files.length])
  useEffect(() => () => {
    if (pendingScroll.current !== null) cancelAnimationFrame(pendingScroll.current)
    pendingScroll.current = null
  }, [threadId, tab])

  const startRun = (text: string, displayText = text) => {
    if (!client) return
    setFusionTurn(null)
    setPicker(false)
    setActionMessage(null)
    follow(true)
    const media = files.map(file => file.local
      ? `![](frange-media:${file.local}?n=${encodeURIComponent(file.name)}&t=${encodeURIComponent(file.mime)}&s=${file.size ?? -1})`
      : `[User attached file: ${file.name}]`).join('\n')
    dispatch({ type: 'send', text: displayText, media })
    setUploads(prev => ({ ...prev, [uploadKey]: [] }))
    draftRef.current = ''
    void composerInputRef.current?.setValue('')
    setHasDraft(false)
    setSlashDraft('')
    setSlashRemote(null)

    admission.current = undefined
    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const preview = text.slice(0, 100) || files[0]?.name
    let acceptedAt = 0
    activeRun.current = runId
    const writer = turnStream(runId, dispatch)
    const transport = typeof AbortController === 'undefined' ? undefined : new AbortController()
    stream.current = { writer, transport }
    let messageIndex = 0
    let fusionRowSeen = false
    let reportedRowSeen = false
    let fusionPick: FusionTurn | null = null
    const prompts = new Map<string, string>()
    const restoreUnsent = () => {
      if (files.length) {
        setUploads(prev => ({ ...prev, [uploadKey]: [...files, ...(prev[uploadKey] ?? []).filter(f => !files.some(old => old.id === f.id))] }))
      }
      if (!draftRef.current && displayText) {
        draftRef.current = displayText
        void composerInputRef.current?.setValue(displayText)
        setHasDraft(true)
      }
    }
    const lost = (error: unknown) => {
      if (activeRun.current !== runId) return
      detach(true)
      if (runStreamOutcome(acceptedAt > 0, error) === 'recover') {
        setRecovering(true)
        return
      }
      if (!acceptedAt) restoreUnsent()
      dispatch({ type: 'error', text: error instanceof Error ? error.message :
        'The message may not have been sent. Check the conversation before trying again.' })
    }

    client
      .run(threadId, text, runId, {
        signal: transport?.signal,
        onEvent: ({ type, data }) => {
          if (activeRun.current !== runId) return
          const event = (data ?? {}) as Record<string, unknown>
          // The bridge frames some events as `event: <name>` and others inside `data.type`.
          const kind = typeof event.type === 'string' ? event.type : type
          switch (kind) {
            case 'RUN_STARTED':
              admission.current = typeof event.admissionId === 'string' ? event.admissionId : undefined
              acceptedAt = Number(event.timestamp) || Date.now()
              if (destination.kind === 'thread') {
                const id = session.current
                setRecent(old => [{ id, title: sessionTitle || destination.title, preview, last_active_at: acceptedAt },
                  ...old.filter(row => row.id !== id)].slice(0, 50))
              } else if (destination.kind === 'new') {
                setTimeout(() => { if (activeRun.current === runId) void syncSession(acceptedAt, preview) }, 1200)
              }
              if (destination.kind === 'new') threadStore.save({ ...destination, kind: 'thread' })
              break
            case 'TEXT_MESSAGE_CONTENT':
              writer.write('delta', event)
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
              writer.write('reasoningDelta', event)
              break
            case 'THINKING_TEXT_MESSAGE_END':
            case 'REASONING_MESSAGE_END':
              writer.end()
              dispatch({ type: 'reasoning', active: false })
              break
            case 'TOOL_CALL_START':
              writer.end()
              if (String(event.toolCallName).startsWith('hermes_prompt_')) prompts.set(String(event.toolCallId), '')
              dispatch({ type: 'tool', id: `${runId}-tool-${event.toolCallId}`, name: String(event.toolCallName ?? 'tool') })
              break
            case 'TOOL_CALL_ARGS': {
              const id = String(event.toolCallId)
              if (prompts.has(id)) prompts.set(id, prompts.get(id) + String(event.delta ?? ''))
              else dispatch({ type: 'toolArgs', id: `${runId}-tool-${id}`, delta: String(event.delta ?? '') })
              break
            }
            case 'TOOL_CALL_END': {
              const id = String(event.toolCallId)
              const args = prompts.get(id)
              if (args) dispatch({ type: 'prompt', id: `${runId}-tool-${id}`, args })
              prompts.delete(id)
              break
            }
            // TOOL_CALL_END closes the arguments, not the tool or decision.
            case 'ACTIVITY_SNAPSHOT':
              if ((event.activityType === 'open-generative-ui' || event.activityType === 'hermes-browser-live') &&
                  typeof event.messageId === 'string' && event.content && typeof event.content === 'object') {
                writer.end()
                dispatch({ type: 'card', id: `${runId}-card-${event.messageId}`, content: event.content,
                  ...(event.activityType === 'hermes-browser-live' ? { variant: 'browser' as const } : {}) })
              }
              break
            case 'CUSTOM': {
              if (event.name === 'hermes.reaction' && event.value && typeof event.value === 'object') {
                writer.flush()
                dispatch({ type: 'reaction', value: event.value })
              }
              const value = event.value as { promptId?: string; text?: string; summary?: string; detail?: string } | undefined
              if (event.name === 'hermes.system' && (value?.summary || value?.detail)) {
                writer.end()
                dispatch({ type: 'append', segment: { id: `${runId}-notice-${++messageIndex}`, kind: 'message',
                  role: 'notice', text: value.summary || 'Background notice', detail: value.detail } })
              }
              if (event.name === 'hermes.fusion.route') {
                // Accept the receipt even when the local fusion flag is stale; it is a
                // record of what Fusion picked, never evidence of what executed.
                const turn = readFusionRoute(event.value)
                if (turn) {
                  fusionPick = turn
                  setFusionTurn(turn)
                  if (!fusionRowSeen) {
                    writer.end()
                    fusionRowSeen = true
                    dispatch({ type: 'append', segment: { id: `${runId}-fusion`, kind: 'message',
                      role: 'notice', fusion: true, text: fusionCaption(turn), detail: fusionDetail(turn) } })
                  }
                }
              }
              if (event.name === 'hermes.turn.metrics' && fusionRowSeen && !reportedRowSeen) {
                // Only a measured report counts, and only alongside a route receipt —
                // ordinary metrics never guess at routing. A mismatch with the pick
                // stays visible in the detail instead of being reconciled away.
                const metrics = event.value as { model?: unknown; provider?: unknown } | undefined
                if (metrics && typeof metrics.model === 'string' && metrics.model.trim()) {
                  writer.end()
                  reportedRowSeen = true
                  const reported = metrics.model.trim()
                  const reportedProvider = typeof metrics.provider === 'string' && metrics.provider.trim() ? metrics.provider.trim() : undefined
                  const pick = fusionPick
                  const match = !!pick && pick.model === reported && !!reportedProvider && pick.provider === reportedProvider
                  dispatch({ type: 'append', segment: { id: `${runId}-reported`, kind: 'message',
                    role: 'notice', fusion: true,
                    text: `Reported model · ${reported}${reportedProvider ? ` · ${reportedProvider}` : ''}`,
                    detail: pick && match ? 'Matches the Fusion pick for this turn.' : undefined } })
                }
              }
              if (event.name === 'hermes.thinking' && typeof value?.text === 'string') {
                dispatch({ type: 'workLabel', text: value.text })
              }
              if (event.name === 'hermes.request.settled' && value?.promptId) {
                dispatch({ type: 'toolResult', id: `${runId}-tool-canonical-${value.promptId}`, result: 'answered' })
              }
              break
            }
            case 'TOOL_CALL_RESULT':
              dispatch({ type: 'toolResult', id: `${runId}-tool-${event.toolCallId}`, result: String(event.content ?? 'done') })
              break
            case 'RUN_ERROR':
              detach(true)
              setRecovering(false)
              // Fusion refused before anything was staged: the message was never sent,
              // so hand the text and files back to an untouched composer. Never resent.
              let offered = null as ReturnType<typeof readFusionConfirmation>
              if (!acceptedAt || event.code === 'FUSION_NOT_APPLIED') restoreUnsent()
              if (event.code === 'FUSION_NOT_APPLIED') {
                offered = readFusionConfirmation(event.fusionConfirmation)
                if (offered) {
                  setFusionChallenge({
                    route: offered.route, model: offered.model, provider: offered.provider,
                    confirm: offered.confirm, warning: offered.warning, threadId,
                  })
                }
              }
              // A valid challenge carries the gateway's own warning in the card; a second
              // generic line in the dock would only duplicate it.
              dispatch({ type: 'error', text: offered ? '' : String(event.message ?? 'The run failed.') })
              break
            case 'RUN_FINISHED':
              detach(true)
              setRecovering(false)
              void syncSession(acceptedAt || Date.now(), preview)
              dispatch({ type: 'finish' })
              break
            default:
              break
          }
        },
      }, files)
      .then(() => lost(null), lost)
  }

  useEffect(() => () => {
    cancelSlashHide()
    if (steerTimer.current) clearTimeout(steerTimer.current)
  }, [])

  // A finished or stopped turn has nothing left to redirect.
  useEffect(() => {
    if (!state.running) setSteerNote(null)
  }, [state.running])

  // Slash execution goes to the bridge only on an explicit send, never while typing.
  // The draft stays intact until a result arrives, so a failure loses nothing.
  const runSlashCommand = async (command: string) => {
    if (!client || commandPending.current) return
    commandPending.current = true
    const token = commandToken.current
    const dest = destination
    const thread = threadId
    try {
      const result = await client.execSlash(command, thread)
      if (currentDestination.current !== dest || client !== currentClient.current || draftRef.current.trim() !== command) return
      if (result.type === 'skill' && result.message?.trim()) {
        startRun(result.message, command)
        return
      }
      follow(true)
      const fields = [result.output, result.message, result.notice, result.warning, result.display]
        .filter((value): value is string => !!value?.trim())
      const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`
      dispatch({ type: 'append', segment: { id: `u-slash-${stamp}`, kind: 'message', role: 'user', text: command } })
      if (fields.length) {
        dispatch({ type: 'append', segment: { id: `n-slash-${stamp}`, kind: 'message', role: 'notice',
          text: fields[0], ...(fields.length > 1 ? { detail: fields.slice(1).join('\n') } : {}) } })
      }
      draftRef.current = ''
      void composerInputRef.current?.setValue('')
      setHasDraft(false)
      setSlashDraft('')
      setSlashRemote(null)
    } catch (error) {
      if (currentDestination.current === dest && client === currentClient.current) {
        dispatch({ type: 'interruptFailed', text: error instanceof Error ? error.message : String(error) })
      }
    } finally {
      // A destination or client switch invalidates the token, so an abandoned
      // promise never clears a newer command's pending guard.
      if (commandToken.current === token) commandPending.current = false
    }
  }

  // A note attaches to the running turn; the user row appears only after the bridge
  // confirms the queue, exactly once, and nothing about the run itself is reset.
  const steerNoteSend = async (text: string) => {
    if (!client || steerFlight.current) return
    steerFlight.current = true
    setSteerBusy(true)
    const token = steerToken.current
    const dest = destination
    const thread = threadId
    try {
      await queueSteer(client, thread, text)
      if (steerToken.current !== token || currentDestination.current !== dest || client !== currentClient.current) return
      const stamp = `steer-${Date.now()}-${Math.floor(Math.random() * 1e6)}`
      dispatch({ type: 'append', segment: { id: stamp, kind: 'message', role: 'user', text } })
      if (draftRef.current.trim() === text) {
        draftRef.current = ''
        void composerInputRef.current?.setValue('')
        setHasDraft(false)
      }
      setSlashDraft('')
      setSlashRemote(null)
      follow(true)
      // A late ack landing after the turn already finished must not offer a redirect.
      if (!runningRef.current) return
      const note = { id: stamp, text }
      setSteerNote(note)
      if (steerTimer.current) clearTimeout(steerTimer.current)
      steerTimer.current = setTimeout(() => {
        setSteerNote(current => (current?.id === note.id ? null : current))
      }, 4000)
    } catch (error) {
      if (steerToken.current === token && currentDestination.current === dest && client === currentClient.current) {
        dispatch({ type: 'interruptFailed', text: error instanceof Error ? error.message : String(error) })
      }
    } finally {
      if (steerToken.current === token) {
        steerFlight.current = false
        setSteerBusy(false)
      }
    }
  }

  // One replacement path for redirecting a steered note and for interrupting a coding
  // agent: confirm the old turn stopped, then send the composer's text (or the note).
  // The stream stays attached until the interrupt succeeds — a failed interrupt must
  // not drop it — and edits typed during the wait are kept, never sent half-formed.
  const replaceTurn = async (note?: { id: string; text: string }) => {
    if (!client || steerFlight.current || !state.running || !online || hydrating || files.length) return
    steerFlight.current = true
    setSteerBusy(true)
    if (note) {
      setSteerNote(null)
      if (steerTimer.current) clearTimeout(steerTimer.current)
    }
    const token = steerToken.current
    const dest = destination
    const thread = threadId
    const draftAtStart = draftRef.current.trim()
    const current = () => steerToken.current === token && currentDestination.current === dest && currentClient.current === client
    try {
      const stopped = await interruptAndWait(client, thread, current)
      if (!stopped || !current()) return
      detach(true)
      setRecovering(false)
      dispatch({ type: 'stop' })
      if (draftRef.current.trim() !== draftAtStart) return
      const text = draftAtStart || note?.text || ''
      if (!text) return
      if (note) dispatch({ type: 'removeSteer', id: note.id })
      startRun(text)
    } catch (error) {
      if (current()) dispatch({ type: 'interruptFailed', text: error instanceof Error ? error.message : String(error) })
    } finally {
      // A destination or client switch invalidates the token, so this abandoned
      // operation never clears a newer flight's guard.
      if (steerToken.current === token) {
        steerFlight.current = false
        setSteerBusy(false)
      }
    }
  }

  const redirect = async () => {
    const note = steerNote
    if (!note) return
    await replaceTurn(note)
  }

  // One submit path for the send control and the keyboard's confirm. While a reply runs,
  // an empty tap stops it but an empty confirm does nothing at all.
  const confirmFusion = async () => {
    const pending = fusionChallenge
    if (!pending || fusionConfirmLock.current || !client || !threadId || pending.threadId !== threadId) return
    fusionConfirmLock.current = true
    setFusionConfirmBusy(true)
    try {
      await client.confirmFusionRoute(threadId, pending)
      // Only the exact challenge answered here may clear — a navigation or manual
      // pick in the meantime already dropped it and must not be resurrected. The
      // draft stays in the composer for an explicit send.
      setFusionChallenge(current => current === pending ? null : current)
    } catch (failure) {
      const message = failure instanceof Error && failure.message ? failure.message : 'The confirmation did not go through.'
      setFusionChallenge(current => current === pending ? { ...pending, error: message } : current)
    } finally {
      fusionConfirmLock.current = false
      setFusionConfirmBusy(false)
    }
  }

  const submit = (tap: boolean) => {
    const text = draftRef.current.trim()
    if (!threadId || !client || hydrating || !online || uploading || commandPending.current || steerFlight.current || steerBusy || fusionChallenge || fusionConfirmBusy) return
    if (recovering) {
      if (tap && state.running) stop()
      return
    }
    setActionMessage(null)
    filledSlash.current = null
    if (state.running) {
      if (!text && !files.length) {
        if (tap) stop()
        return
      }
      if (files.length) {
        dispatch({ type: 'interruptFailed', text: 'Files can be sent once the reply has finished.' })
        return
      }
      if (!text) return
      if (steerNote) {
        void redirect()
        return
      }
      if (destination.kind === 'agent') {
        void replaceTurn()
        return
      }
      void steerNoteSend(text)
      return
    }
    if ((!text && !files.length) || activeRun.current) return
    if (slashHost && text.startsWith('/')) {
      const local = localSlash(text)
      if (local && !files.length) {
        draftRef.current = ''
        void composerInputRef.current?.setValue('')
        setHasDraft(false)
        setSlashDraft('')
        setSlashRemote(null)
        if (local === 'model') launch('models')
        else choose(threadStore.fresh())
        return
      }
      const command = files.length ? null : slashCommand(text)
      if (command) {
        void runSlashCommand(command)
        return
      }
    }
    startRun(text)
  }

  useEffect(() => {
    setRecovering(false)
    commandToken.current++
    commandPending.current = false
    setSteerNote(null)
    steerToken.current++
    steerFlight.current = false
    setSteerBusy(false)
  }, [client, destination])

  useEffect(() => () => {
    steerToken.current++
  }, [])

  const stop = () => {
    const run = activeRun.current
    if (!client || steerFlight.current) return
    steerFlight.current = true
    setSteerBusy(true)
    const token = steerToken.current
    const dest = destination
    // A remote run has no local stream id, so the ack has to be fenced by identity too.
    const owned = () => steerToken.current === token && currentDestination.current === dest && currentClient.current === client && activeRun.current === run
    setSteerNote(null)
    if (steerTimer.current) clearTimeout(steerTimer.current)
    void interruptAndWait(client, threadId, owned).then(confirmed => {
      if (!confirmed || !owned()) return
      detach(true)
      setRecovering(false)
      dispatch({ type: 'stop' })
    }).catch((error) => {
      if (owned()) dispatch({ type: 'interruptFailed', text: error instanceof Error ? error.message : String(error) })
    }).finally(() => {
      if (steerToken.current === token) {
        steerFlight.current = false
        setSteerBusy(false)
      }
    })
  }

  if (!config || !client || replacing) {
    return <OnboardingScreen key={linkedBridge ? `link-${linkedBridge.id}` : invitation?.id ?? 'manual'}
      pairingGeneration={pairingGeneration} invitation={invitation} linkedBridge={linkedBridge} notice={pairNotice}
      cancel={config ? cancelPairing : undefined} onConnected={acceptPairing} />
  }

  const connection: Connection = {
    address: remoteDevice(config.token) ? 'OpenTunnel · Remote access' : config.baseUrl,
    phase: bridge, error: connectionError,
    reconnect: async () => {
      if (!await monitor.current?.reconnect() || currentClient.current !== client ||
          currentDestination.current !== destination || activeRun.current || runningRef.current) return
      if (openError || cached) retryOpen()
      else if (destination.kind !== 'new') setReload(count => count + 1)
    },
    change: () => beginPairing(),
    diagnostics: () => { setMenu(null); setSection(null); setTab('diagnostics') },
    disconnect: () => { configStore.clear(); changeBridge(null); leaveRemote(config) },
  }
  if (tab === 'diagnostics') {
    return (
      <view style={styles.diagnostics}>
        <view style={styles.nav}>
          <text bindtap={() => setTab('chat')} style={styles.navAction}>
            ‹  Chat
          </text>
          <text style={styles.navTitle}>Diagnostics</text>
        </view>
        <Diagnostics config={config} client={client} connection={connection} />
      </view>
    )
  }

  const first = state.segments.find(item => item.kind === 'message' && item.role === 'user')
  const title = sessionTitle || destination.title || (first?.kind === 'message' ? first.text.split('\n')[0].slice(0, 80) : '') || 'New chat'
  const retryOpen = () => choose(destination.kind === 'new' && state.segments.length
    ? { ...destination, kind: 'thread', id: session.current || destination.id } : { ...destination })
  const dockStatus = openError && state.segments.length ? openError : connectionError ? 'Offline. Tap to reconnect.' : cached ? 'Saved copy. Waiting for a live connection.' :
    recovering ? 'Reconnecting to this reply. Your draft is safe.' : ''
  const titleInput = menu === 'title' ? state.segments.flatMap(item =>
    item.kind === 'message' && (item.role === 'user' || item.role === 'assistant') && item.text
      ? [`${item.role}: ${item.text.slice(0, 480)}`] : []).slice(-6).join('\n') : ''

  const slashLocals: SlashItem[] = slashHost && slashDraft && !/\s/.test(slashDraft)
    ? [
        { text: '/new', meta: 'new conversation' },
        { text: '/model', meta: 'choose model' },
        { text: '/clear', meta: 'start fresh' },
      ].filter(item => item.text.startsWith(slashDraft) && item.text !== slashDraft.trim())
    : []
  const slashMerged: SlashItem[] = []
  const seenSlash = new Set<string>()
  for (const item of [...slashLocals, ...(slashRemote?.items ?? [])]) {
    const trimmed = item.text?.trim()
    if (!trimmed) continue
    // Dedupe on the command token alone ('/new' vs 'new '), but keep
    // case-sensitive argument entries distinct.
    const parts = trimmed.split(/\s+/)
    const key = slashKey(parts[0]) + (parts.length > 1 ? ` ${parts.slice(1).join(' ')}` : '')
    if (seenSlash.has(key)) continue
    seenSlash.add(key)
    slashMerged.push(item)
  }
  const slashVisible = !!slashDraft && slashMerged.length > 0 && !slashBlur && !menu && !section && !picker && !files.length &&
    !actionMessage && !showModels && slashHost && !state.running
  const selectSlash = (item: SlashItem) => {
    const remote = slashRemote?.items.some(entry => entry.text === item.text)
    const filled = applyCompletion(draftRef.current, item.text, remote ? slashRemote?.replace_from : undefined)
    draftRef.current = filled
    filledSlash.current = filled
    void composerInputRef.current?.setValue(filled)
    setHasDraft(true)
    cancelSlashHide()
    setSlashBlur(false)
    setSlashRemote(null)
    // The completion was consumed: nothing suggests again until the next real keystroke.
    setSlashDraft('')
    void composerInputRef.current?.focus()
  }

  useEffect(() => { setActivePreview(null) }, [client, destination, threadId])

  const openPreview = activePreview?.client === client && activePreview?.destination === destination && activePreview.thread === threadId
    ? activePreview : null
  const openFile = client && threadId && !hydrating ? (file: FilePosition) => {
    void composerInputRef.current?.blur()
    setActivePreview({ client, destination, thread: threadId, file })
  } : undefined

  const modelPicker = client && showModels && threadId ? <ModelPicker key={threadId} client={client}
    threadId={threadId} options={catalog} current={model} running={state.running || !online || recovering || hydrating} agent={agent}
    onUpdate={info => { setFusionTurn(null); setFusionChallenge(null); setModel(info) }}
    routeCaption={fusionTurn ? fusionCaption(fusionTurn) : undefined}
    close={() => setShowModels(false)} back={globalProps?.modelBack} /> : null

  return (
    <view style={styles.screen}
      main-thread:bindtouchstart={drawer.start} main-thread:bindtouchmove={drawer.move}
      main-thread:bindtouchend={drawer.release} main-thread:bindtouchcancel={drawer.cancel}>
      <view flatten={false} user-interaction-enabled={!modelPicker && !openPreview} style={{ position: 'absolute', top: '0px', left: '0px', right: '0px', bottom: '0px',
        visibility: modelPicker ? 'hidden' : 'visible', transform: modelPicker ? 'translateX(-110%)' : 'translateX(0%)' }}>
      <view id="chat-backdrop" flatten={false} style={styles.messages}>
        {state.segments.length === 0 ? (
          <view style={styles.empty}>
            {openError ? <view>
              <text style={styles.errorText}>{openError}</text>
              <text style={styles.sectionAction} bindtap={retryOpen}>Retry</text>
            </view> : hydrating ? (
              <ConversationLoading active={true} />
            ) : (
              <>
                <LaunchLockup settle={state.segments.length > 0} />
                <text style={styles.dateLabel}>{brandDateLabel(new Date())}</text>
                {online ? <Wave /> : <text style={styles.offlineNote}>waiting for the bridge</text>}
              </>
            )}
          </view>
        ) : (
        <list key={uploadKey} id="chat-transcript" list-type="single" initial-scroll-index={rows.length + 1} scroll-orientation="vertical" bounces={false} scroll-bar-enable={false} style={styles.transcript}
          bindtouchstart={e => {
            const point = e.touches[0]
            touchOrigin.current = point ? { x: point.pageX, y: point.pageY } : null
          }}
          bindtouchmove={e => {
            const start = touchOrigin.current
            const point = e.touches[0]
            if (start && point && point.pageY - start.y > Math.max(8, Math.abs(point.pageX - start.x))) {
              follow(false)
            }
          }}
          bindscrolltolower={() => follow(true)}
          bindscroll={({ detail }) => {
            // A layout update can move the viewport while text grows. Only
            // a scroll back to the last line should re-enable following.
            if (!followingLayout.current && detail.eventSource === 2 && detail.listHeight > 0 &&
                detail.scrollHeight - detail.scrollTop - detail.listHeight <= 12) follow(true)
          }}
          bindlayoutchange={scrollEnd}>
          <list-item item-key="transcript-top" key="transcript-top" style={{ width: '100%' }}>
            <view style={{ width: '100%', height: '60px' }} />
          </list-item>
          {(
            rows.map((segment, index) => {
              const rowKey = segment.kind === 'work' ? `work:${segment.id}`
                : segment.kind === 'message' ? `${segment.role}:${segment.id}` : `tool:${segment.id}`
              const tailLayout = index === rows.length - 1 ? scrollEnd : undefined
              const content = segment.kind === 'work' ? (
                <view style={{ width: '100%' }} bindlayoutchange={tailLayout}>
                <WorkRow entries={segment.entries} client={threadId ? client : null} session={session.current}
                  running={state.running} openFile={openFile} />
                </view>
              ) : segment.kind === 'message' ? (
                <view style={styles.row} bindlayoutchange={tailLayout}>
                  {segment.role === 'user' ? (
                    <>
                    {segment.text ? <view style={styles.userLine}
                      bindlongpress={() => { if (!segment.streaming) setActionMessage(segment.text) }}>
                      <text style={styles.userMarker}>›</text>
                      <text style={styles.userText}><PathText value={segment.text} openFile={openFile} /></text>
                    </view> : null}
                    {segment.media ? <view style={styles.assistantWrap}>
                      <RichContent variant="media" payload={segment.media} />
                    </view> : null}
                    </>
                  ) : segment.role === 'browser' ? (
                    <view style={styles.assistantWrap}>
                      <RichContent variant="browser" payload={segment.text} />
                    </view>
                  ) : segment.role === 'card' ? (
                    <view style={styles.assistantWrap}>
                      <RichContent variant="card" payload={segment.text} owner={config} thread={threadId || session.current}
                        prompt={value => {
                          const draft = [draftRef.current, value].filter(Boolean).join('\n')
                          draftRef.current = draft
                          setHasDraft(true)
                          void composerInputRef.current?.setValue(draft)
                        }} />
                    </view>
                  ) : segment.role === 'notice' ? (
                    <Notice summary={segment.text} detail={segment.detail} fusion={segment.fusion} openFile={openFile} />
                  ) : (
                    <view style={styles.assistantWrap}
                      bindlongpress={() => { if (!segment.streaming) setActionMessage(segment.text) }}>
                      {!segment.streaming && /(?:frange-media:|```|[*_`#>|]|\]\(|^\s*(?:[-+]|\d+\.)\s)/m.test(segment.text)
                        ? <RichContent variant="markdown" payload={segment.text} />
                        : <FormattedText value={segment.text} openFile={openFile} />}
                    </view>
                  )}
                  {segment.reactions?.length ? <text style={{ marginLeft: '18px', marginTop: '6px', fontSize: '17px', color: colors.text }}
                    accessibility-label={`Hermes reacted ${segment.reactions.join(' ')}`}>{segment.reactions.join(' ')}</text> : null}
                </view>
              ) : (
                <view style={styles.row} bindlayoutchange={tailLayout}>
                  <view style={styles.toolCard}>
                    {segment.prompt && client && threadId && segment.status === 'running' ? (
                      <AgentPrompt client={client} threadId={threadId} args={segment.prompt} name={segment.name}
                        onAnswered={() => {
                          if (currentClient.current === client && currentDestination.current === destination)
                            dispatch({ type: 'toolResult', id: segment.id, result: 'answered' })
                        }} />
                    ) : client ? <ToolRow client={client} session={session.current} tool={segment} running={state.running} openFile={openFile} /> : null}
                  </view>
                </view>
              )
              return <list-item key={rowKey} item-key={rowKey} style={{ width: '100%' }}>{content}</list-item>
            })
          )}
          <list-item item-key="transcript-end" key="transcript-end" style={{ width: '100%' }}>
            <view flatten={false} bindlayoutchange={scrollEnd}
              style={{ width: '100%', height: `${88 + (files.length ? 44 : 0) + (state.error || dockStatus ? 48 : 0) + (actionMessage || steerNote ? 52 : 0) + (fusionTurn && state.running ? 40 : 0) + (fusionChallenge ? 230 : 0)}px` }} />
          </list-item>
        </list>
        )}
      </view>

      <view style={styles.topBar} flatten={false}>
        <Glass paused={!!section || !!modelPicker} />
        <ChatHeader title={title} phase={phase} lines={companionLines(phase, state)} sidebar={sidebar}
          menu={name => { void composerInputRef.current?.blur(); setMenu(name) }} />
      </view>
      {picker && canAttach ? <view bindtap={() => setPicker(false)} style={styles.dismissMenu} /> : null}
      <view style={styles.dock}>
      {away && rows.length > 0 && !picker && !actionMessage ? <view style={styles.messageActions}
        accessibility-element={true} accessibility-label="Jump to latest message" bindtap={() => { follow(true); scrollEnd() }}>
        <text style={styles.messageAction}>Latest ↓</text>
      </view> : null}
      {dockStatus ? <text style={styles.dockNote} bindtap={openError ? retryOpen : connectionError || cached ? connection.reconnect : undefined}>{dockStatus}</text> : null}
      {state.error ? <text style={styles.dockError}>{state.error}</text> : null}
      {files.length ? <scroll-view scroll-orientation="horizontal" style={{ height: '44px', width: '100%', flexShrink: 0 }}>
        <view style={styles.fileRow}>{files.map((file, i) => <text key={file.id} style={styles.file}
          bindtap={() => setUploads(prev => ({ ...prev, [uploadKey]: files.filter((_, index) => index !== i) }))}
          accessibility-label={`Remove ${file.name}`}>{`${file.name}   ×`}</text>)}</view>
      </scroll-view> : null}
      {uploading ? <text style={styles.dockNote}>Uploading…</text> : null}
      {fusionTurn && state.running ? <text style={styles.dockNote}>{fusionCaption(fusionTurn)}</text> : null}
      {fusionChallenge ? <view flatten={false} style={{ alignSelf: 'center', width: '100%', maxWidth: '560px', marginBottom: '8px', padding: '14px', borderRadius: '16px', backgroundColor: colors.raised, borderWidth: '1px', borderColor: colors.border }}>
        <scroll-view scroll-orientation="vertical" style={{ width: '100%', maxHeight: '150px', flexShrink: 1 }}>
          <text style={{ color: colors.bright, fontSize: '14px', lineHeight: '20px' }}>{fusionChallenge.warning}</text>
        </scroll-view>
        <text style={{ color: colors.dim, fontSize: '13px', lineHeight: '19px', marginTop: '8px' }}>{`${fusionChallenge.route} · ${fusionChallenge.model} · ${fusionChallenge.provider}`}</text>
        {fusionChallenge.error ? <text style={{ color: colors.error, fontSize: '13px', lineHeight: '19px', marginTop: '6px' }}>{fusionChallenge.error}</text> : null}
        <view style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '24px', marginTop: '4px' }}>
          <text style={{ color: colors.blue, fontSize: '14px', fontWeight: '600', lineHeight: '44px' }} accessibility-element={true}
            accessibility-label="Confirm Fusion switch"
            bindtap={() => void confirmFusion()}>{fusionConfirmBusy ? 'Confirming…' : 'Confirm switch'}</text>
          <text style={{ color: colors.dim, fontSize: '14px', lineHeight: '44px' }} accessibility-element={true}
            accessibility-label="Cancel Fusion switch"
            bindtap={() => {
              setFusionChallenge(null)
              dispatch({ type: 'interruptFailed', text: 'Switch cancelled. Message not sent.' })
            }}>Cancel</text>
        </view>
      </view> : null}
      {slashVisible ? <SlashMenu items={slashMerged} select={selectSlash} /> : null}
      {steerNote && !actionMessage ? <view style={styles.messageActions}>
        <text style={styles.messageAction} accessibility-element={true} accessibility-label="Redirect response"
          bindtap={() => void redirect()}>↩ Steered · Redirect</text>
      </view> : null}
      {actionMessage ? <view style={styles.messageActions}>
        {canCopyText() ? <text style={styles.messageAction} bindtap={() => { copyText(actionMessage); setActionMessage(null) }}>Copy</text> : null}
        <text style={styles.messageAction} bindtap={() => {
          const draft = quoteText(actionMessage) + draftRef.current
          draftRef.current = draft
          void composerInputRef.current?.setValue(draft)
          setHasDraft(true)
          setSlashDraft('')
          setSlashRemote(null)
          void composerInputRef.current?.focus()
          setActionMessage(null)
        }}>Quote</text>
        <text style={styles.messageAction} bindtap={() => setActionMessage(null)}>Cancel</text>
      </view> : null}
          <view style={styles.composerRow} flatten={false}>
            <Glass composer paused={!!section || !!modelPicker} />
            {canAttach ? <view className={reduced ? '' : 'press'} style={styles.attach} accessibility-element={true} accessibility-label={picker ? 'Close attachments' : 'Attach'}
              bindtap={() => {
                if (uploading) return
                if (files.length >= 10) return dispatch({ type: 'interruptFailed', text: 'Up to 10 files per message.' })
                void composerInputRef.current?.blur()
                setActionMessage(null)
                setPicker(!picker)
              }}><svg style={{ width: '22px', height: '22px' }}
                content={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${picker ? 'M6 6l12 12M18 6 6 18' : 'M4 12h16M12 4v16'}" stroke="${picker ? colors.blue : colors.text}" stroke-width="2" stroke-linecap="round"/></svg>`} /></view> : null}
            <view style={styles.inputWrap}>
              <Input key={uploadKey} ref={composerInputRef} maxLength={100000} defaultValue={draftRef.current}
                onFocus={() => { setPicker(false); cancelSlashHide(); setSlashBlur(false) }}
                onBlur={() => {
                  cancelSlashHide()
                  slashHide.current = setTimeout(() => setSlashBlur(true), 150)
                }}
                onInput={(value: string) => {
                  if (currentDestination.current !== destination || currentClient.current !== client) return
                  // Programmatic completion fills echo through here; they must not
                  // re-open the argument menu the selection just closed.
                  if (filledSlash.current !== null && value === filledSlash.current && draftRef.current === value) return
                  filledSlash.current = null
                  draftRef.current = value
                  setHasDraft(value.trim().length > 0)
                  cancelSlashHide()
                  setSlashBlur(false)
                  setActionMessage(null)
                  setSlashRemote(null)
                  setSlashDraft(value.startsWith('/') && !value.includes('\n') ? value : '')
                }}
                placeholder={cached || recovering ? 'Draft message' : state.running
                  ? destination.kind === 'agent' ? 'Interrupt and send' : `Steer ${destination.recipient}`
                  : `Message ${destination.recipient}`} confirmType="send" onConfirm={() => submit(false)} style={styles.input} />
            </view>
            <view className={reduced ? '' : 'press'} bindtap={() => submit(true)} style={styles.sendControl}
              accessibility-element={true} accessibility-label={state.running
                ? hasDraft && !recovering ? steerNote ? 'Redirect response' : destination.kind === 'agent' ? 'Interrupt and send' : 'Steer response' : 'Stop response'
                : 'Send message'}>
              <view style={state.running || ready ? styles.sendDisc : styles.idleDisc}>
                <svg content={ink(state.running ? hasDraft && !recovering ? UP_ARROW : STOP_ICON : ready ? UP_ARROW : PAPER_PLANE, colors)}
                  style={{ width: '22px', height: '22px', opacity: online && threadId && !hydrating && !uploading && !steerBusy ? 1 : 0.4 }} />
              </view>
            </view>
          </view>
      </view>
      {picker && canAttach ? <AttachmentMenu select={source => void pick(source)} /> : null}
      {menu ? <ChatDetails key={threadId || 'none'} menu={menu} title={title} bridge={bridge} address={connection.address} error={connectionError}
        rename={client && !remoteDevice(config.token) && threadId && titleInput && !state.running && (destination.kind === 'new' || destination.kind === 'thread')
          ? { client, threadId, input: titleInput, saved: name => {
            if (currentDestination.current !== destination) return
            titleVersion.current++
            setSessionTitle(name)
            setMenu(null)
            threadStore.save({ ...destination, kind: 'thread', title: name })
            setRecent(old => old.map(item => item.id === session.current ? { ...item, title: name } : item))
          } } : undefined}
        agent={agent} model={threadId ? agent ? modelName : fusionTurn ? fusionCaption(fusionTurn) : model.fusion_routing ? 'Fusion' : modelName.split('/').pop() : undefined}
        models={() => launch('models')} threads={sidebar} close={() => setMenu(null)}
        diagnostics={connection.diagnostics} reconnect={connection.reconnect} change={connection.change} /> : null}
      <Sidebar drawer={drawer} sections={sections} selected={lastSection.current} select={setSection} close={() => setSection(null)}>
        {(section || drawer.preview) && client ? <Workspace key={lastSection.current} section={lastSection.current} recent={recent}
          deleted={deleted} remove={removeThread} runningId={state.running ? session.current : undefined}
          client={client} connection={connection} remote={remoteDevice(config.token)} select={choose} launch={launch} canModel={!!threadId} agent={agent}
          threadId={section === 'Agents' && destination.kind !== 'agent' ? threadId : undefined} /> : null}
      </Sidebar>
      </view>
      {modelPicker}
      {openPreview ? <FilePreviewPane client={openPreview.client} thread={openPreview.thread} file={openPreview.file}
        close={() => setActivePreview(null)} /> : null}
    </view>
  )
}

function Glass({ composer = false, paused = false }: { composer?: boolean; paused?: boolean }) {
  const { colors } = useTheme()
  const day = colors === light
  const tint = composer
    ? day ? 'rgba(255,255,255,0.68)' : 'rgba(43,42,39,0.70)'
    : day ? 'rgba(250,248,242,0.74)' : 'rgba(18,17,16,0.76)'
  const layer = { position: 'absolute', left: '0px', top: '0px', right: '0px', bottom: '0px', borderRadius: composer ? '26px' : '0px' } as const
  return <view style={{ ...layer, overflow: 'hidden' }} flatten={false}>
    {!paused ? <blur-view android-capture-target="chat-backdrop" blur-radius="22px" blur-sampling={5}
      enable-auto-blur={true} blur-effect={day ? 'light' : 'dark'} style={layer} /> : null}
    <view style={{ ...layer, backgroundColor: tint }} />
  </view>
}

interface WorkProps {
  entries: Segment[]
  client: ReturnType<typeof createBridgeClient> | null
  session: string
  running: boolean
  openFile?: (file: FilePosition) => void
}

function WorkRow({ entries, client, session, running, openFile }: WorkProps) {
  const styles = useStyles()
  // Don't grow and collapse a long reasoning block as the first reply arrives.
  const [visible, setExpanded] = useState(false)
  const count = entries.filter(item => item.kind === 'tool').length
  const summary = [entries.some(item => item.kind === 'message') ? 'Reasoning' : '', count ? `${count} tool ${count === 1 ? 'call' : 'calls'}` : ''].filter(Boolean).join(' · ')
  return <view style={styles.work}>
    <view bindtap={() => setExpanded(!visible)} style={styles.fold} accessibility-element={true}
      accessibility-label={`${visible ? 'Collapse' : 'Expand'} ${summary}`}>
      <text style={styles.reasoning}>{`${visible ? '−' : '+'}  ${summary}`}</text>
    </view>
    {visible ? <view style={styles.workBody}>{entries.map(item => item.kind === 'message'
      ? <FormattedText key={item.id} value={item.text} muted openFile={openFile} />
      : client ? <ToolRow key={item.id} client={client} session={session} tool={item} running={running} openFile={openFile} /> : null)}</view> : null}
  </view>
}

const PAPER_PLANE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M21 3 3 10.5l7.5 3L14 21 21 3Zm0 0L10.5 13.5" fill="none" stroke="#D6D3C8" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/></svg>'
const UP_ARROW = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 20V4M5 11l7-7 7 7" fill="none" stroke="#121110" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4"/></svg>'
const STOP_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="3" fill="#121110"/></svg>'

const QR_GLYPH =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21">' +
  '<path fill="#8DB8E8" fill-rule="evenodd" d="M0 0h7v7H0zM1 1h5v5H1zM14 0h7v7h-7zM15 1h5v5h-5zM0 14h7v7H0zM1 15h5v5H1z"/>' +
  '<path fill="#8DB8E8" d="M2 2h3v3H2zM16 2h3v3h-3zM2 16h3v3H2z"/></svg>'

/**
 * Onboarding — the first view when unpaired, where the cold-launch lockup animation plays.
 * Both pairing fields are primary with scanning alongside them. Pairing is verified
 * before any config is saved, so a wrong address or token says so immediately instead
 * of looking like an empty chat.
 */
function OnboardingScreen({ onConnected, pairingGeneration, invitation, linkedBridge, notice, cancel }: {
  onConnected: (config: BridgeConfig) => void
  pairingGeneration: { current: number }
  invitation?: Invitation
  linkedBridge?: { config: BridgeConfig; id: number }
  notice: string
  cancel?: () => void
}) {
  const styles = useStyles()
  const baseUrlRef = useRef('')
  const tokenRef = useRef('')
  const [cameraMissing, setCameraMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const flight = useRef(false)
  const [approvalNumber, setApprovalNumber] = useState('')
  const [deadline, setDeadline] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const [offer, setOffer] = useState(invitation)
  const [pendingLink, setPendingLink] = useState(linkedBridge)
  const remoteAttempt = useRef(0)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false; remoteAttempt.current = 0 }, [])
  useEffect(() => {
    if (!approvalNumber) return
    const timer = setInterval(() => setSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))), 1000)
    return () => clearInterval(timer)
  }, [deadline, approvalNumber])

  async function requestRemote(invitation: Invitation) {
    if (flight.current) return
    const generation = ++pairingGeneration.current
    remoteAttempt.current = generation
    setOffer(undefined)
    const current = () => remoteAttempt.current === generation && pairingGeneration.current === generation
    flight.current = true
    setBusy(true)
    setError(null)
    let candidate: BridgeConfig | undefined
    try {
      candidate = await joinRemote(invitation, (code, ttl = 90000) => {
        setDeadline(Date.now() + ttl)
        setSeconds(Math.ceil(ttl / 1000))
        setApprovalNumber(code)
      }, current)
      if (!current()) { leaveRemote(candidate); return }
      setApprovalNumber('')
      await verifyPairing(candidate)
      if (current()) onConnected(candidate)
      else leaveRemote(candidate)
    } catch {
      if (candidate) leaveRemote(candidate)
      if (current()) setError('Could not connect. Check the PC and scan a fresh code.')
    } finally {
      if (remoteAttempt.current === generation) {
        remoteAttempt.current = 0
        flight.current = false
        setBusy(false)
        setApprovalNumber('')
      }
    }
  }

  const connectCandidate = (candidate: BridgeConfig) => {
    if (flight.current) return
    flight.current = true
    // Starting a verification claims the pairing generation: a deep link or a newer
    // attempt that began after this one makes its result stale, never written.
    const generation = ++pairingGeneration.current
    setBusy(true)
    setError(null)
    verifyPairing(candidate)
      .then(() => { if (mounted.current && generation === pairingGeneration.current) onConnected(candidate) })
      // The form is uncontrolled native input: a failure changes nothing the user typed.
      .catch(() => {
        if (mounted.current && generation === pairingGeneration.current) setError('Could not verify this bridge. Check the address, token and network.')
      })
      .finally(() => {
        if (generation === pairingGeneration.current) {
          flight.current = false
          if (mounted.current) setBusy(false)
        }
      })
  }

  const scan = () => {
    if (flight.current) return
    const generation = ++pairingGeneration.current
    const started = scanPairingCodeNative((text) => {
      if (!mounted.current || generation !== pairingGeneration.current || !text) return
      setCameraMissing(false)
      const invitation = remoteInvitation(text)
      if (invitation) { void requestRemote(invitation); return }
      const parsed = parsePairingLink(text)
      if (!parsed) {
        setError('That code did not look like a pairing code. Scan the one shown on your PC.')
        return
      }
      connectCandidate({ baseUrl: parsed.baseURL, token: parsed.token })
    })
    if (!started) setCameraMissing(true)
  }

  const connectManual = () => {
    if (flight.current) return
    const url = baseUrlRef.current.trim()
    const invitation = remoteInvitation(url)
    if (invitation) { void requestRemote(invitation); return }
    const parsed = parsePairingLink(url)
    if (parsed) { connectCandidate({ baseUrl: parsed.baseURL, token: parsed.token }); return }
    const clean = tokenRef.current.trim()
    if (!url) { setError('Enter the bridge address first.'); return }
    if (!clean) { setError('Paste the bridge token first.'); return }
    const pairing = manualPairing(url, clean)
    if (!pairing) {
      setError('That address does not look right. Use host:port like 192.168.1.10:8787 — no spaces or extra characters.')
      return
    }
    connectCandidate({ baseUrl: pairing.baseURL, token: pairing.token })
  }

  return (
    <scroll-view scroll-orientation="vertical" style={{ width: '100%', height: '100%', backgroundColor: styles.onboard.backgroundColor }}>
      <view style={{ width: '100%', maxWidth: '460px', alignSelf: 'center', padding: '24px', display: 'flex', flexDirection: 'column' }}>
        <view style={{ height: '128px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <LaunchLockup width={128} />
        </view>

        <text style={{ ...styles.onboardTagline, fontSize: '20px', color: styles.pairLabel.color, flexShrink: 0 }}>
          {pendingLink ? 'Confirm connection' : offer || busy && !!remoteAttempt.current ? 'Pair from anywhere' : cancel ? 'Change bridge' : 'Connect to your PC'}
        </text>
        {cancel ? <text bindtap={cancel} style={{ ...styles.sectionAction, textAlign: 'center' }}>Keep current connection</text> : null}
        {notice && !busy && !error ? <text style={styles.onboardNote}>{notice}</text> : null}
        {pendingLink ? <>
          <text style={styles.onboardNote}>A pairing link wants to connect Interfrange to this PC:</text>
          <text style={{ ...styles.onboardNote, color: styles.pairLabel.color }}>{pendingLink.config.baseUrl}</text>
          <text style={styles.onboardNote}>{cancel ? 'Connecting replaces your saved bridge and clears unsent drafts. Only continue if you recognize this address.' : 'Only continue if you recognize this address. Your messages and attachments will be sent to this PC.'}</text>
          <view bindtap={() => {
            // Keep retrying the same confirmed link after a failed verification: OnboardingScreen
            // is keyed by linkedBridge.id so a newer link or cancel unmounts/replaces pendingLink,
            // while connectCandidate bumps pairingGeneration to fence late completions.
            if (!flight.current && linkedBridge && linkedBridge.id === pendingLink.id) {
              connectCandidate(pendingLink.config)
            }
          }} style={busy ? styles.connectButtonBusy : styles.connectButton}
            accessibility-element={true} accessibility-label="Connect to this PC">
            <text style={{ color: 'inherit', fontSize: '16px', fontWeight: '600', textAlign: 'center', lineHeight: '48px' }}>{busy ? 'Connecting…' : 'Connect to this PC'}</text>
          </view>
          <text bindtap={() => {
            pairingGeneration.current++
            flight.current = false
            setBusy(false)
            setError(null)
            setPendingLink(undefined)
          }} style={styles.sectionAction}>Use another code</text>
          {error ? <text style={{ ...styles.errorText, flexShrink: 0 }}>{error}</text> : null}
        </> : offer ? <>
          <text style={styles.onboardNote}>{cancel ? 'Approving this temporary connection replaces your saved bridge and clears drafts on this device.' : 'Request access through OpenTunnel. Only approve the number on your own PC.'}</text>
          <text style={styles.connectButton} bindtap={() => void requestRemote(offer)}>Request access</text>
          <text style={styles.sectionAction} bindtap={() => setOffer(undefined)}>Use another code</text>
        </> : busy && remoteAttempt.current ? <view>
          <text style={styles.onboardNote}>{approvalNumber ? 'Enter this number on your PC to approve this device' : 'Waiting for your PC...'}</text>
          {approvalNumber ? <>
            <text style={{ ...styles.onboardTagline, color: styles.pairLabel.color, fontSize: '34px', letterSpacing: '5px' }}>{approvalNumber}</text>
            <text style={styles.onboardNote}>Waiting for approval · {seconds}s</text>
          </> : null}
          <text style={styles.sectionAction} bindtap={() => {
            pairingGeneration.current++
            remoteAttempt.current = 0
            flight.current = false
            setApprovalNumber('')
            setError('Request cancelled. Choose New one-time code on your PC.')
            setBusy(false)
          }}>Cancel</text>
        </view> : <>
        <view bindtap={scan} style={{ ...styles.onboardRow, flexShrink: 0 }}
          accessibility-element={true} accessibility-label="Scan pairing code">
          <svg content={QR_GLYPH} style={styles.onboardGlyph} />
          <text style={styles.onboardRowLabel}>Scan pairing code</text>
        </view>
        <text style={styles.onboardNote}>In Interfrange on Windows, open Settings and choose Pair from anywhere or private network pairing.</text>
        {cancel ? <text style={styles.onboardNote}>Connecting to a new PC replaces this pairing and clears unsent drafts. Cancel to keep both.</text> : null}
        {cameraMissing ? <text style={styles.onboardNote}>Camera unavailable. Paste the pairing link below.</text> : null}
        <view style={{ ...styles.field, flexShrink: 0, marginBottom: '16px' }}>
          <text style={styles.pairLabel}>Bridge address or pairing link</text>
          <input placeholder="Address or one-time link" accessibility-label="Bridge address" maxlength={2048}
            bindinput={(event: { detail: { value: string } }) => { baseUrlRef.current = event.detail.value }}
            style={styles.pairInput} />
        </view>
        <view style={{ ...styles.field, flexShrink: 0, marginBottom: '16px' }}>
          <text style={styles.pairLabel}>Bridge token (address only)</text>
          <input type="password" placeholder="Paste your bridge token" accessibility-label="Bridge token" maxlength={2048}
            bindinput={(event: { detail: { value: string } }) => { tokenRef.current = event.detail.value }}
            style={styles.pairInput} />
        </view>

        <view bindtap={connectManual} style={busy ? styles.connectButtonBusy : styles.connectButton}
          accessibility-element={true} accessibility-label="Connect">
          <text style={{ color: 'inherit', fontSize: '16px', fontWeight: '600', textAlign: 'center', lineHeight: '48px' }}>{busy ? 'Connecting…' : 'Connect'}</text>
        </view>

        {error ? <text style={{ ...styles.errorText, flexShrink: 0 }}>{error}</text> : null}
        </>}
      </view>
    </scroll-view>
  )
}

function useStyles() {
  const { colors } = useTheme()
  return useMemo(() => makeStyles(colors), [colors])
}

const makeStyles = (colors: typeof dark) => ({
  screen: { position: 'relative', height: '100%', backgroundColor: colors.bg },
  topBar: { position: 'absolute', top: '0px', left: '0px', right: '0px', zIndex: 10 },
  dock: { position: 'absolute', bottom: '14px', left: '16px', right: '16px', zIndex: 12 },
  dockError: { fontSize: '13px', lineHeight: '18px', padding: '10px', borderRadius: '12px', color: colors.error, backgroundColor: colors.raised },
  dockNote: { fontSize: '13px', padding: '8px', borderRadius: '12px', color: colors.dim, backgroundColor: colors.raised },
  messageActions: { display: 'flex', flexDirection: 'row', alignItems: 'center', alignSelf: 'center', backgroundColor: colors.raised,
    borderRadius: '22px', borderWidth: '1px', borderColor: colors.border, marginBottom: '8px', paddingLeft: '6px', paddingRight: '6px' },
  messageAction: { fontSize: '14px', color: colors.text, lineHeight: '44px', minWidth: '64px', textAlign: 'center', paddingLeft: '10px', paddingRight: '10px' },
  sectionAction: { fontSize: '16px', lineHeight: '48px', minWidth: '44px', textAlign: 'right', color: colors.blue },
  attach: { height: '48px', width: '44px', alignItems: 'center', justifyContent: 'center', marginLeft: '-12px' },
  dismissMenu: { position: 'absolute', top: '0px', bottom: '0px', left: '0px', right: '0px', zIndex: 11 },
  fileRow: { display: 'flex', flexDirection: 'row', gap: '8px' },
  file: { fontSize: '13px', lineHeight: '42px', paddingLeft: '12px', paddingRight: '12px', color: colors.text, backgroundColor: colors.raised, borderRadius: '14px' },
  overline: { fontSize: '9px', fontFamily: 'monospace', letterSpacing: '1.6px', color: colors.faint },
  title: { fontSize: '15px', fontWeight: '500', color: colors.bright },
  row: { display: 'flex', flexDirection: 'column', width: '100%' },
  // The scroll view fills a positioned box: a flex-sized scroller resolved to zero height on
  // Android ("invalid list container's size"), so nothing after the connect screen rendered.
  messages: { position: 'absolute', display: 'flex', flexDirection: 'column', top: '0px', left: '0px', right: '0px', bottom: '0px', backgroundColor: colors.bg },
  transcript: { position: 'absolute', top: '0px', left: '20px', right: '20px', bottom: '0px' },
  empty: { flexGrow: 1, flexShrink: 1, flexBasis: '0px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', paddingBottom: '40px' },
  orbit: { display: 'flex', width: '58px', height: '58px', borderRadius: '99px', borderWidth: '1px', borderColor: '#45433D', alignItems: 'center', justifyContent: 'center', marginBottom: '24px' },
  orbitDot: { width: '15px', height: '15px', borderRadius: '99px', backgroundColor: colors.blue },
  emptyTitle: { fontSize: '20px', fontWeight: '600', color: colors.bright, textAlign: 'center' },
  emptyCopy: { fontSize: '14px', lineHeight: '21px', color: colors.dim, marginTop: '10px' },
  emptyCopyCentered: { fontSize: '14px', lineHeight: '21px', color: colors.dim, textAlign: 'center', marginTop: '10px' },
  offlineNote: { fontSize: '11px', fontFamily: 'monospace', color: colors.dim, textAlign: 'center', marginTop: '10px' },
  dateLabel: { fontSize: '11px', fontFamily: 'monospace', color: colors.dim, textAlign: 'center', marginTop: '18px' },
  userWrap: { marginTop: '22px' },
  assistantWrap: { marginTop: '10px', paddingLeft: '18px', paddingRight: '6px' },
  segmentLabel: { fontSize: '10px', fontFamily: 'monospace', color: colors.dim, marginBottom: '4px' },
  userText: { flexGrow: 1, flexShrink: 1, flexBasis: '0px', fontSize: '15px', lineHeight: '22px', color: colors.bright },
  assistantText: { fontSize: '15px', lineHeight: '22px', color: colors.text },
  reasoning: { fontSize: '13px', lineHeight: '20px', color: colors.dim },
  toolCard: { marginTop: '10px', marginLeft: '18px', paddingLeft: '12px', borderLeftWidth: '1px', borderLeftColor: colors.border },
  toolName: { fontSize: '12px', fontFamily: 'monospace', color: colors.dim },
  toolResult: { fontSize: '12px', lineHeight: '17px', fontFamily: 'monospace', color: colors.dim, marginTop: '3px' },
  errorText: { fontSize: '12px', lineHeight: '18px', color: colors.error, marginTop: '10px' },
  userLine: { display: 'flex', flexDirection: 'row', marginTop: '22px' },
  userMarker: { width: '18px', fontSize: '15px', lineHeight: '22px', color: colors.blue },
  work: { width: '100%', paddingLeft: '18px', marginTop: '6px' },
  workBody: { width: '100%', borderLeftColor: colors.edge, borderLeftWidth: '1px', paddingLeft: '12px', gap: '6px' },
  fold: { width: '100%', display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '10px', minHeight: '44px' },
  composerRow: { position: 'relative', display: 'flex', flexDirection: 'row', flexShrink: 0, marginTop: '10px', alignItems: 'center', paddingLeft: '17px', paddingRight: '5px', height: '56px', borderRadius: '27px', borderWidth: '1px', borderColor: colors === light ? 'rgba(70,63,44,0.20)' : 'rgba(255,250,235,0.18)', boxShadow: '0px 4px 15px rgba(0,0,0,0.14)' },
  inputWrap: { flexGrow: 1, flexShrink: 1, flexBasis: '0px' },
  input: { width: '100%', height: '40px', fontSize: '15px', color: colors.bright, '-x-placeholder-color': colors.dim, backgroundColor: 'transparent', paddingTop: '9px', paddingBottom: '9px' },
  sendControl: { display: 'flex', alignItems: 'center', justifyContent: 'center', height: '48px', width: '48px', flexShrink: 0 },
  idleDisc: { width: '38px', height: '38px', borderRadius: '19px', backgroundColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  sendDisc: { width: '38px', height: '38px', borderRadius: '19px', backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
  diagnostics: { display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: colors.bg },
  placeholder: { display: 'flex', flexDirection: 'column', gap: '8px', height: '100%', backgroundColor: colors.bg, padding: '24px', paddingTop: '40px' },
  nav: { display: 'flex', flexDirection: 'row', justifyContent: 'space-between', padding: '18px' },
  navAction: { fontSize: '14px', color: colors.blue },
  navTitle: { fontSize: '14px', color: colors.bright },
  connectScreen: { display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: colors.bg, padding: '24px', gap: '18px' },
  connectHead: { display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '40px', paddingBottom: '10px' },
  connectTitle: { fontSize: '26px', fontWeight: '600', color: colors.bright },
  connectCopy: { fontSize: '14px', lineHeight: '21px', color: colors.dim },
  field: { display: 'flex', flexDirection: 'column', gap: '7px' },
  fieldLabel: { fontSize: '9px', fontFamily: 'monospace', letterSpacing: '1.4px', color: colors.faint },
  fieldInput: { width: '100%', height: '44px', fontSize: '15px', color: colors.text, backgroundColor: colors.raised, borderRadius: '12px', padding: '11px', borderWidth: '1px', borderColor: colors.border },
  connectButton: { height: '48px', lineHeight: '48px', textAlign: 'center', fontSize: '16px', fontWeight: '600', color: colors.bg, backgroundColor: colors.blue, borderRadius: '14px', marginTop: '6px', flexShrink: 0 },
  pairLabel: { fontSize: '14px', fontWeight: '500', color: colors.text, marginBottom: '7px' },
  pairInput: { width: '100%', height: '50px', fontSize: '16px', color: colors.text, '-x-placeholder-color': colors.dim, backgroundColor: colors.raised, borderRadius: '12px', paddingLeft: '14px', paddingRight: '14px', borderWidth: '1px', borderColor: colors.border, flexShrink: 0 },
  connectButtonBusy: { height: '48px', lineHeight: '48px', textAlign: 'center', fontSize: '16px', fontWeight: '600', color: colors.faint, backgroundColor: '#34322E', borderRadius: '14px', marginTop: '6px' },
  connectFoot: { fontSize: '9px', fontFamily: 'monospace', letterSpacing: '0.8px', color: colors.faint, textAlign: 'center', marginTop: 'auto', paddingBottom: '8px' },
  onboard: { display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: colors.bg, paddingTop: '18px', paddingLeft: '24px', paddingRight: '24px', paddingBottom: '12px' },
  onboardLockup: { flexGrow: 1, flexShrink: 1, flexBasis: '0px', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '120px' },
  onboardTagline: { fontSize: '13px', color: colors.dim, textAlign: 'center', marginBottom: '26px' },
  onboardSteps: { borderTopWidth: '1px', borderTopColor: colors.border, marginBottom: '22px' },
  onboardStepFirst: { display: 'flex', flexDirection: 'row', alignItems: 'center', paddingTop: '12px', paddingBottom: '12px', borderBottomWidth: '1px', borderBottomColor: colors.border },
  onboardStep: { display: 'flex', flexDirection: 'row', alignItems: 'center', paddingTop: '12px', paddingBottom: '12px', borderBottomWidth: '1px', borderBottomColor: colors.border },
  onboardStepNumber: { fontSize: '11px', fontFamily: 'monospace', color: colors.faint, width: '34px' },
  onboardStepText: { fontSize: '13px', fontFamily: 'monospace', color: colors.dim },
  onboardRow: { display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: '10px', height: '48px', borderWidth: '1px', borderColor: colors.edge, borderRadius: '12px', marginBottom: '14px' },
  onboardRowLabel: { fontSize: '14px', fontFamily: 'monospace', color: colors.blue },
  onboardGlyph: { width: '18px', height: '18px' },
  onboardNote: { fontSize: '14px', lineHeight: '21px', color: colors.dim, textAlign: 'center', marginBottom: '18px' },
  onboardManualLink: { fontSize: '12px', color: colors.dim, textAlign: 'center', padding: '10px' },
  onboardManual: { marginTop: '4px' },
  onboardFoot: { fontSize: '9px', fontFamily: 'monospace', letterSpacing: '0.8px', color: colors.faint, textAlign: 'center', marginTop: 'auto', paddingBottom: '8px' },
} as const)