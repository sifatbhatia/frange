/**
 * The chat surface: a right-aligned bubble for you, plain text for Hermes, the work it did
 * folded into one "Worked for N seconds" line. Everything Hermes can do for a conversation —
 * attachments, model switching, slash commands, stop, resume — is reachable without extra chrome.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Animated from 'react-native-reanimated'
import { DURATION, EASE_OUT, POP_IN } from '../../lib/motion'
import { Press } from '../Press'
import { Pulse } from '../Pulse'
import { BlocksSpinner } from '../BlocksSpinner'
import { useAgent } from '@copilotkit/react-native/headless'
import { colors, measure, radii, spacing, typography } from '../../lib/theme'
import { bridge, type ModelOptions } from '../../lib/bridge'
import { toContent, splitAttachmentRefs, type Attachment } from '../../lib/attachments'
import { copyText } from '../../lib/clipboard'
import { prettyModel } from '../../lib/models'
import { usePairing } from '../../lib/pairing-context'
import { Markdown } from '../Markdown'
import { Composer } from '../Composer'
import { ModelPicker } from '../ModelPicker'
import { ChevronDownIcon, ComposeIcon, DotsIcon, SidebarIcon } from '../Icons'
import { ToolCallCard } from './ToolCallCard'
import { ApprovalCard } from './ApprovalCard'
import { GenerativeUIActivityView } from './GenerativeUIActivityView'
import { ChatActionsContext } from './chat-context'

/** Shared with the sidebar header so both rows sit on one centre line. */
export const TOP_H = 60

interface Props {
  threadId: string
  /** True for a chat that does not exist in Hermes yet. */
  isDraft: boolean
  /** Called after a run so the history list can refresh. */
  onActivity: () => void
  onNewChat: () => void
  /** Set when the sidebar is not on screen: shows the toggle (and a new-chat button) in the top bar. */
  onToggleSidebar?: () => void
  onOpenSettings: () => void
}

type ToolRow = { id: string; kind: 'tool'; callId: string; name: string; args: string; result?: string; done: boolean; at?: number }
type ThoughtRow = { id: string; kind: 'reasoning'; text: string; at?: number }

type Row =
  | { id: string; kind: 'user'; text: string; files: string[] }
  | { id: string; kind: 'assistant'; text: string; at?: number }
  | ThoughtRow
  | ToolRow
  | { id: string; kind: 'work'; items: (ThoughtRow | ToolRow)[]; seconds?: number; live: boolean; tools: number }
  | { id: string; kind: 'activity'; activityType: string; content: Record<string, any> }
  | { id: string; kind: 'note'; text: string }
  | { id: string; kind: 'system'; summary: string; detail: string }

/** A machinery notice that arrived live (a hermes.system custom event). The anchor is how many
 * messages the agent held when it arrived — the notice paints after exactly those messages, so
 * it sits above the reply it triggered even though the reply streams in afterwards. */
type SystemNotice = { id: string; summary: string; detail: string; anchor: number }

const partText = (c: unknown): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((p: any) => (typeof p === 'string' ? p : p?.type === 'text' ? p.text ?? '' : '')).join('') : ''

const partFiles = (c: unknown): string[] =>
  Array.isArray(c)
    ? c.filter((p: any) => p?.type && p.type !== 'text').map((p: any) => p.metadata?.filename ?? (p.type === 'image' ? 'image' : 'file'))
    : []

const isPrompt = (name: string) => /^hermes_prompt_(approval|clarify)$/.test(name)

/** Wall-clock for a message: its stored timestamp (history), else when this device first saw it. */
const atOf = (m: any, seen: Record<string, number>): number | undefined => (typeof m.ts === 'number' ? m.ts * 1000 : seen[m.id])

function buildRows(messages: any[], notes: { id: string; text: string }[], systemRows: SystemNotice[], seen: Record<string, number>, running: boolean): Row[] {
  const flat: Row[] = []
  // A re-read history persists the notice the live event already painted: keep the stored copy.
  const storedNotices = new Set<string>()
  for (const m of messages) {
    if (m.role === 'system') storedNotices.add(`${m.summary ?? ''}\n${m.detail ?? ''}`)
  }
  const byAnchor = new Map<number, SystemNotice[]>()
  for (const s of systemRows) {
    if (storedNotices.has(`${s.summary}\n${s.detail}`)) continue
    const list = byAnchor.get(s.anchor)
    if (list) list.push(s)
    else byAnchor.set(s.anchor, [s])
  }
  const flush = (anchor: number) => {
    for (const s of byAnchor.get(anchor) ?? []) flat.push({ id: s.id, kind: 'system', summary: s.summary, detail: s.detail })
    byAnchor.delete(anchor)
  }
  flush(0)
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.role === 'user') {
      const raw = partText(m.content).replace(/\n*\[Companion app\][^\n]*/g, '')
      const { body, names } = splitAttachmentRefs(raw)
      const files = [...partFiles(m.content), ...names]
      if (body || files.length) flat.push({ id: m.id, kind: 'user', text: body, files })
    } else if (m.role === 'assistant') {
      const text = partText(m.content)
      const at = atOf(m, seen)
      if (text.trim()) flat.push({ id: m.id, kind: 'assistant', text, at })
      for (const tc of m.toolCalls ?? []) {
        if (tc.function?.name === 'hermes_clarify') continue
        flat.push({ id: `${m.id}:${tc.id}`, kind: 'tool', callId: tc.id, name: tc.function?.name ?? 'tool', args: tc.function?.arguments ?? '', done: false, at })
      }
    } else if (m.role === 'reasoning') {
      const text = partText(m.content)
      if (text.trim()) flat.push({ id: m.id, kind: 'reasoning', text, at: atOf(m, seen) })
    } else if (m.role === 'tool') {
      const t = flat.find((r): r is ToolRow => r.kind === 'tool' && r.callId === m.toolCallId)
      if (t) {
        t.done = true
        const out = partText(m.content)
        if (out) t.result = out
      }
    } else if (m.role === 'activity') {
      flat.push({ id: m.id, kind: 'activity', activityType: m.activityType, content: m.content ?? m.activityContent ?? {} })
    } else if (m.role === 'system') {
      // A machinery notice the bridge re-classified out of the user stream.
      const summary = typeof m.summary === 'string' && m.summary.trim() ? m.summary : 'Background notice'
      flat.push({ id: m.id, kind: 'system', summary, detail: typeof m.detail === 'string' ? m.detail : '' })
    }
    flush(i + 1)
  }
  // A notice whose anchor is past the end (the transcript was re-read underneath it) still renders.
  for (const anchor of [...byAnchor.keys()].sort((a, b) => a - b)) flush(anchor)
  for (const n of notes) flat.push({ id: n.id, kind: 'note', text: n.text })

  // Fold each run of thinking + tool calls into one "Worked for N seconds" line.
  const foldable = (r: Row): r is ThoughtRow | ToolRow => r.kind === 'reasoning' || (r.kind === 'tool' && !isPrompt(r.name))
  const out: Row[] = []
  for (let i = 0; i < flat.length; ) {
    if (!foldable(flat[i])) { out.push(flat[i++]); continue }
    const items: (ThoughtRow | ToolRow)[] = []
    while (i < flat.length && foldable(flat[i])) items.push(flat[i++] as ThoughtRow | ToolRow)
    const next = flat[i]
    const start = items.find(x => x.at != null)?.at
    const nextAt = next && 'at' in next ? next.at : undefined
    const last = [...items].reverse().find(x => x.at != null)?.at
    const end = nextAt ?? last
    const live = running && i >= flat.length
    out.push({
      id: `work:${items[0].id}`,
      kind: 'work',
      items,
      live,
      tools: items.filter(x => x.kind === 'tool').length,
      seconds: start != null && end != null ? Math.max(1, Math.round((end - start) / 1000)) : undefined,
    })
  }
  return out
}

function duration(s: number): string {
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`
  const m = Math.floor(s / 60)
  return `${m} minute${m === 1 ? '' : 's'}${s % 60 ? ` ${s % 60} s` : ''}`
}

function WorkFold({ row }: { row: Extract<Row, { kind: 'work' }> }) {
  const [open, setOpen] = useState(false)
  const label = row.live
    ? 'Working…'
    : row.tools === 0
      ? row.seconds ? `Thought for ${duration(row.seconds)}` : 'Thought'
      : row.seconds ? `Worked for ${duration(row.seconds)}` : `Used ${row.tools} tool${row.tools === 1 ? '' : 's'}`
  return (
    <View style={styles.fold}>
      <Press onPress={() => setOpen(o => !o)} style={styles.foldLine} hitSlop={6} scale={0.98}>
        <Pulse active={row.live} style={[styles.foldText, row.live && styles.foldLive]}>{label}</Pulse>
        <Animated.Text
          style={[
            styles.foldChevron,
            { transform: [{ rotate: open ? '90deg' : '0deg' }], transitionProperty: 'transform', transitionDuration: DURATION.state, transitionTimingFunction: EASE_OUT },
          ]}
        >
          ›
        </Animated.Text>
      </Press>
      {open && (
        <View style={styles.foldBody}>
          {row.items.map(it =>
            it.kind === 'reasoning'
              ? <Text key={it.id} selectable style={styles.reasoning}>{it.text}</Text>
              : <ToolCallCard key={it.id} name={it.name} args={it.args} result={it.result} status={it.done ? 'complete' : 'running'} />,
          )}
        </View>
      )}
    </View>
  )
}

/** A machinery notice: one dim mono line; the raw payload stays behind the chevron. */
function SystemNoticeRow({ row }: { row: Extract<Row, { kind: 'system' }> }) {
  const [open, setOpen] = useState(false)
  const expandable = row.detail.length > 0
  return (
    <View style={styles.fold}>
      <Press
        onPress={() => setOpen(o => !o)}
        style={styles.foldLine}
        hitSlop={6}
        scale={0.98}
        disabled={!expandable}
        accessibilityLabel={`System notice: ${row.summary}`}
      >
        <Text style={styles.systemText}>{row.summary}</Text>
        {expandable && (
          <Animated.Text
            style={[
              styles.systemChevron,
              { transform: [{ rotate: open ? '90deg' : '0deg' }], transitionProperty: 'transform', transitionDuration: DURATION.state, transitionTimingFunction: EASE_OUT },
            ]}
          >
            ›
          </Animated.Text>
        )}
      </Press>
      {open && expandable && <Text selectable style={styles.systemDetail}>{row.detail}</Text>}
    </View>
  )
}

function CopyLink({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <Pressable
      hitSlop={8}
      onPress={async () => {
        if (await copyText(text)) {
          setDone(true)
          setTimeout(() => setDone(false), 1400)
        }
      }}
    >
      <Text style={styles.copy}>{done ? 'Copied' : 'Copy'}</Text>
    </Pressable>
  )
}

const modelCache: { at: number; value: ModelOptions | null } = { at: 0, value: null }

export function ChatScreen({ threadId, isDraft, onActivity, onNewChat, onToggleSidebar, onOpenSettings }: Props) {
  const { pairing } = usePairing()
  const insets = useSafeAreaInsets()
  const { agent, isReady } = useAgent({ agentId: `hermes-chat-${threadId}`, threadId, runtimeAgentId: 'hermes' }) as { agent: any; isReady?: boolean }
  const a = agent as any
  const isRunning: boolean = a?.isRunning ?? false

  const [exists, setExists] = useState(!isDraft)
  const [uploading, setUploading] = useState(false)
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'error'>(isDraft ? 'idle' : 'loading')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  const [notes, setNotes] = useState<{ id: string; text: string }[]>([])
  // Live machinery notices belong to the thread they arrived in, so the rows are tagged with it
  // rather than reset in an effect (a render-phase reset would cascade).
  const [systemRows, setSystemRows] = useState<{ thread: string; rows: SystemNotice[] }>({ thread: threadId, rows: [] })
  const [settled, setSettled] = useState<Set<string>>(new Set())
  const [link, setLink] = useState<'ok' | 'gateway' | 'bridge'>('ok')
  const [seen, setSeen] = useState<Record<string, number>>({})
  const [menuOpen, setMenuOpen] = useState(false)

  const [model, setModel] = useState<{ model?: string; provider?: string }>({})
  const [agentName, setAgentName] = useState<string | null>(null)
  const [pendingModel, setPendingModel] = useState<{ model: string; provider: string } | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [options, setOptions] = useState<ModelOptions | null>(modelCache.value)
  const [optionsLoading, setOptionsLoading] = useState(false)
  const [optionsError, setOptionsError] = useState<string | null>(null)
  const [refreshingModels, setRefreshingModels] = useState(false)

  const listRef = useRef<FlatList<Row>>(null)
  const stick = useRef(true)

  // Resume a stored session: pull its transcript into the agent.
  useEffect(() => {
    if (isDraft || !pairing || !agent || isReady === false) return
    let cancelled = false
    bridge.openThread(pairing, threadId)
      .then(opened => {
        if (cancelled) return
        if (!a.isRunning) a.setMessages?.(opened.messages)
        setAgentName(opened.agent?.name ?? null)
        setModel({ model: opened.info.model, provider: opened.info.provider })
        setLoadState('idle')
        stick.current = true
      })
      .catch(e => {
        if (cancelled) return
        setLoadError((e as Error).message)
        setLoadState('error')
      })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, isDraft, pairing, agent, isReady])

  // Default model label for a draft chat.
  useEffect(() => {
    if (!isDraft || !pairing) return
    let cancelled = false
    const fresh = modelCache.value && Date.now() - modelCache.at < 60_000
    const apply = (o: ModelOptions) => !cancelled && setModel({ model: o.model, provider: o.provider })
    if (fresh) apply(modelCache.value!)
    else bridge.modelOptions(pairing).then(o => { modelCache.value = o; modelCache.at = Date.now(); setOptions(o); apply(o) }).catch(() => {})
    return () => { cancelled = true }
  }, [isDraft, pairing, threadId])

  // Connection health: bridge reachable, gateway attached.
  useEffect(() => {
    if (!pairing) return
    let alive = true
    const tick = async () => {
      try {
        const h = await bridge.health(pairing)
        if (alive) setLink(h.gateway ? 'ok' : 'gateway')
      } catch {
        if (alive) setLink('bridge')
      }
    }
    void tick()
    const t = setInterval(tick, 8000)
    return () => { alive = false; clearInterval(t) }
  }, [pairing])

  // Agent-side signals: run failures, requests settled elsewhere, and when each message first arrived.
  useEffect(() => {
    if (!agent) return
    const sub = a.subscribe?.({
      onRunFailed: ({ error }: any) => setRunError(error?.message ?? 'The run failed.'),
      onRunErrorEvent: ({ event }: any) => setRunError(event?.message ?? 'The run failed.'),
      onMessagesChanged: ({ messages }: any) => {
        setSeen(prev => {
          let next: Record<string, number> | null = null
          const t = Date.now()
          for (const m of messages ?? []) {
            if (m?.id && prev[m.id] == null) (next ??= { ...prev })[m.id] = t
          }
          return next ?? prev
        })
      },
      onCustomEvent: ({ event }: any) => {
        if (event?.name === 'hermes.request.settled' && event.value?.promptId) {
          setSettled(s => new Set(s).add(String(event.value.promptId)))
        }
        if (event?.name === 'hermes.system') {
          // An adopted automation turn paints its machinery notice ahead of the reply,
          // same as the history read does.
          const summary = typeof event.value?.summary === 'string' && event.value.summary.trim() ? event.value.summary : 'Background notice'
          const detail = typeof event.value?.detail === 'string' ? event.value.detail : ''
          const anchor = (a?.messages as any[] | undefined)?.length ?? 0
          setSystemRows(prev => {
            const rows = prev.thread === threadId ? prev.rows : []
            return { thread: threadId, rows: [...rows, { id: `sys-${Date.now()}-${rows.length}`, summary, detail, anchor }] }
          })
        }
      },
    })
    return () => sub?.unsubscribe?.()
  }, [a, agent, threadId])

  const messages: any[] | undefined = a?.messages
  const rows = useMemo(
    () => buildRows(messages ?? [], notes, systemRows.thread === threadId ? systemRows.rows : [], seen, isRunning),
    [messages, notes, systemRows, threadId, seen, isRunning],
  )
  const lastKind = rows[rows.length - 1]?.kind

  const note = useCallback((text: string) => setNotes(n => [...n, { id: `note-${Date.now()}-${n.length}`, text }]), [])

  const submit = useCallback(async (text: string, attachments: Attachment[]) => {
    if (!agent || !pairing) return
    setRunError(null)
    stick.current = true
    try {
      if (pendingModel) {
        await bridge.setModel(pairing, threadId, pendingModel.model, pendingModel.provider)
        setModel({ model: pendingModel.model, provider: pendingModel.provider })
        setPendingModel(null)
      }
      let ids: string[] = []
      if (attachments.length) {
        setUploading(true)
        try {
          ids = await Promise.all(attachments.map(f => bridge.upload(pairing, { name: f.name, mimeType: f.mimeType, base64: f.base64 }).then(r => r.id)))
        } finally {
          setUploading(false)
        }
      }
      a.addMessage({ id: `user-${Date.now()}`, role: 'user', content: toContent(text, attachments, ids) })
      setExists(true)
      await a.runAgent()
    } catch (e) {
      setRunError((e as Error).message || 'The run failed.')
    } finally {
      onActivity()
    }
  }, [a, agent, pairing, pendingModel, threadId, onActivity])

  const openPicker = useCallback(async () => {
    setPickerOpen(true)
    if (!pairing) return
    setOptionsLoading(true)
    setOptionsError(null)
    try {
      const o = await bridge.modelOptions(pairing, exists ? threadId : undefined)
      if (!agentName) {
        modelCache.value = o
        modelCache.at = Date.now()
      }
      setOptions(o)
    } catch (e) {
      setOptionsError((e as Error).message)
    } finally {
      setOptionsLoading(false)
    }
  }, [pairing, exists, threadId, agentName])

  const refreshModels = useCallback(async () => {
    if (!pairing || refreshingModels) return
    setRefreshingModels(true)
    setOptionsError(null)
    try {
      const o = await bridge.modelOptions(pairing, exists ? threadId : undefined, true)
      if (!agentName) {
        modelCache.value = o
        modelCache.at = Date.now()
      }
      setOptions(o)
    } catch (e) {
      setOptionsError((e as Error).message)
    } finally {
      setRefreshingModels(false)
    }
  }, [pairing, exists, threadId, agentName, refreshingModels])

  const runSlash = useCallback(async (text: string) => {
    if (!pairing) return
    const [name, ...rest] = text.slice(1).split(/\s+/)
    if (name === 'new' || name === 'clear') return onNewChat()
    if (name === 'model' && rest.length === 0) return void openPicker()
    try {
      const res = await bridge.slash(pairing, threadId, text)
      if (res.type === 'skill' && res.message) return void submit(res.message, [])
      const out = res.output ?? res.message ?? res.notice ?? res.warning ?? res.display
      note(out ? String(out) : `${text} ran.`)
    } catch (e) {
      note(`${text} — ${(e as Error).message}`)
    } finally {
      onActivity()
    }
  }, [pairing, threadId, submit, note, onNewChat, onActivity, openPicker])

  const retry = useCallback(() => {
    setRunError(null)
    stick.current = true
    a.runAgent().catch((e: Error) => setRunError(e.message || 'The run failed.')).finally(onActivity)
  }, [a, onActivity])

  const runningRef = useRef(false)
  useEffect(() => { runningRef.current = isRunning }, [isRunning])
  const [steered, setSteered] = useState<string | null>(null)
  const steerTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  /** Text typed while a reply runs goes into the running turn instead of starting a new one. */
  const steer = useCallback(async (text: string) => {
    if (!pairing) return
    note(`steering: ${text}`)
    try {
      const res = await bridge.steer(pairing, threadId, text)
      if (res.status === 'rejected') throw new Error('Hermes can’t take a note in the middle of this step.')
      setSteered(text)
      if (steerTimer.current) clearTimeout(steerTimer.current)
      steerTimer.current = setTimeout(() => setSteered(null), 5000)
    } catch (e) {
      note(`Couldn't steer — ${(e as Error).message}`)
    }
  }, [pairing, threadId, note])

  const onSend = useCallback((text: string, attachments: Attachment[]) => {
    if (runningRef.current && !text.startsWith('/') && attachments.length === 0) void steer(text)
    else if (text.startsWith('/') && attachments.length === 0) void runSlash(text)
    else void submit(text, attachments)
  }, [runSlash, submit, steer])

  const stop = useCallback(() => {
    a?.abortRun?.()
    if (pairing) bridge.interrupt(pairing, threadId).catch(() => {})
  }, [a, pairing, threadId])

  /** Right after a steer: stop the current reply and send that message as a fresh turn. */
  const redirect = useCallback(() => {
    const text = steered
    if (!text) return
    setSteered(null)
    stop()
    const started = Date.now()
    const timer = setInterval(() => {
      if (!runningRef.current || Date.now() - started > 6000) {
        clearInterval(timer)
        void submit(text, [])
      }
    }, 150)
  }, [steered, stop, submit])

  const pick = useCallback(async (m: string, provider: string) => {
    setPickerOpen(false)
    if (!exists) {
      setPendingModel({ model: m, provider })
      return
    }
    if (!pairing) return
    try {
      const res = await bridge.setModel(pairing, threadId, m, provider)
      setModel({ model: res.info?.model ?? res.model ?? m, provider: res.provider ?? provider })
    } catch (e) {
      note(`Couldn't switch model — ${(e as Error).message}`)
    }
  }, [exists, pairing, threadId, note])

  const actions = useMemo(() => ({ sendPrompt: (t: string) => { if (!isRunning) void submit(t, []) } }), [isRunning, submit])

  const shownModel = pendingModel?.model ?? model.model
  const modelLabel = agentName
    ? shownModel && shownModel !== agentName
      ? `${agentName} · ${prettyModel(shownModel)}`
      : agentName
    : prettyModel(shownModel)
  const empty = rows.length === 0 && loadState !== 'loading'

  const renderRow = ({ item, index }: { item: Row; index: number }) => {
    switch (item.kind) {
      case 'user':
        return (
          <View style={styles.userWrap}>
            {!!item.text && (
              <View style={styles.bubble}>
                <Text selectable style={styles.userText}>{item.text}</Text>
              </View>
            )}
            {item.files.length > 0 && (
              <View style={styles.files}>{item.files.map((f, i) => <Text key={i} style={styles.file} numberOfLines={1}>{f}</Text>)}</View>
            )}
          </View>
        )
      case 'assistant': {
        const streaming = isRunning && index === rows.length - 1
        return (
          <View style={styles.assistant}>
            <Markdown>{item.text}</Markdown>
            {!streaming && <CopyLink text={item.text} />}
          </View>
        )
      }
      case 'work':
        return <WorkFold row={item} />
      case 'reasoning':
      case 'tool': {
        if (item.kind === 'tool' && isPrompt(item.name)) {
          let args: Record<string, any> = {}
          try { args = JSON.parse(item.args || '{}') } catch { /* still streaming */ }
          const promptId = String(args.promptId ?? args.prompt_id ?? args.request_id ?? '')
          if (promptId) return <ApprovalCard kind={item.name === 'hermes_prompt_approval' ? 'approval' : 'clarify'} threadId={threadId} args={args} settled={settled.has(promptId)} />
        }
        return null
      }
      case 'activity':
        return <GenerativeUIActivityView activityType={item.activityType} content={item.content} />
      case 'note':
        return <View style={styles.noteBox}><Markdown>{item.text}</Markdown></View>
      case 'system':
        return <SystemNoticeRow row={item} />
    }
  }

  const banner =
    link === 'bridge' ? 'Can’t reach the bridge — retrying.' : link === 'gateway' ? 'Hermes gateway is reconnecting.' : null

  return (
    <ChatActionsContext.Provider value={actions}>
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.top}>
          <View style={styles.topLeft}>
            {onToggleSidebar && (
              <>
                <Pressable onPress={onToggleSidebar} hitSlop={10} style={styles.iconBtn} accessibilityLabel="Show conversations">
                  <SidebarIcon color={colors.textDim} />
                </Pressable>
                <Pressable onPress={onNewChat} hitSlop={10} style={styles.iconBtn} accessibilityLabel="New chat">
                  <ComposeIcon color={colors.textDim} />
                </Pressable>
              </>
            )}
            <Pressable onPress={openPicker} hitSlop={8} style={styles.modelBtn} accessibilityLabel="Switch model">
              <Text style={[styles.modelText, pendingModel && styles.modelPending]} numberOfLines={1}>{modelLabel}</Text>
              <ChevronDownIcon color={colors.textDim} />
            </Pressable>
          </View>
          <Pressable onPress={() => setMenuOpen(true)} hitSlop={10} style={styles.iconBtn} accessibilityLabel="More">
            <DotsIcon color={colors.textDim} />
          </Pressable>
        </View>
        {!!banner && <Text style={styles.banner}>{banner}</Text>}

        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          {loadState === 'loading' ? (
            <View style={styles.loading}><BlocksSpinner size={30} /></View>
          ) : loadState === 'error' ? (
            <View style={styles.empty}><Text style={styles.note}>Couldn’t open this conversation — {loadError}</Text></View>
          ) : (
            <FlatList
              ref={listRef}
              data={rows}
              keyExtractor={r => r.id}
              renderItem={renderRow}
              contentContainerStyle={styles.list}
              onScroll={e => {
                const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent
                stick.current = contentSize.height - (contentOffset.y + layoutMeasurement.height) < 140
              }}
              scrollEventThrottle={64}
              onContentSizeChange={() => { if (stick.current) listRef.current?.scrollToEnd({ animated: false }) }}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={empty ? <View style={styles.empty}><Text style={styles.emptyText}>What are we working on?</Text></View> : undefined}
              ListFooterComponent={
                <View>
                  {(uploading || (isRunning && lastKind !== 'assistant' && lastKind !== 'work')) && (
                    <View style={styles.workingRow}><BlocksSpinner size={16} /><Pulse style={styles.working}>{uploading ? 'Uploading…' : 'Working…'}</Pulse></View>
                  )}
                  {isRunning && lastKind === 'assistant' && <View style={styles.streamingRow}><BlocksSpinner size={14} /></View>}
                  {!!runError && (
                    <View style={styles.error}>
                      <Text style={styles.errorText}>{runError}</Text>
                      {!isRunning && (
                        <Pressable onPress={retry}>
                          <Text style={styles.retry}>Retry</Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              }
            />
          )}
          <View style={{ paddingBottom: Math.max(insets.bottom - 8, 0) }}>
            <Composer
              running={isRunning || uploading}
              onSend={onSend}
              onStop={stop}
              steerHint={steered ? 'steered · tap to redirect instead' : isRunning ? 'send steers the reply' : null}
              onRedirect={steered ? redirect : undefined}
              placeholder="Message Hermes"
            />
          </View>
        </KeyboardAvoidingView>

        <ModelPicker
          visible={pickerOpen}
          options={options}
          loading={optionsLoading}
          error={optionsError}
          current={pendingModel ?? model}
          agentName={agentName}
          onPick={pick}
          onClose={() => setPickerOpen(false)}
          onRefresh={refreshModels}
          refreshing={refreshingModels}
        />

        <Modal transparent visible={menuOpen} animationType="none" onRequestClose={() => setMenuOpen(false)}>
          <Pressable style={styles.menuBackdrop} onPress={() => setMenuOpen(false)}>
            <Animated.View entering={POP_IN} style={[styles.menu, { top: insets.top + TOP_H - 6, transformOrigin: 'top right' }]}>
              <Pressable style={styles.menuRow} onPress={() => { setMenuOpen(false); onNewChat() }}><Text style={styles.menuText}>New chat</Text></Pressable>
              <Pressable style={styles.menuRow} onPress={() => { setMenuOpen(false); onOpenSettings() }}><Text style={styles.menuText}>Settings</Text></Pressable>
            </Animated.View>
          </Pressable>
        </Modal>
      </View>
    </ChatActionsContext.Provider>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: TOP_H,
    paddingHorizontal: spacing.xl - 2,
    gap: spacing.lg,
  },
  topLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flexShrink: 1 },
  iconBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  modelBtn: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 1, paddingVertical: spacing.sm },
  modelText: { ...typography.body, fontSize: 17, color: colors.text, flexShrink: 1 },
  modelPending: { color: colors.textBright },
  banner: { ...typography.small, color: colors.warn, textAlign: 'center', paddingBottom: spacing.sm },
  loading: { marginTop: spacing.xxl, alignItems: 'center' },
  list: { paddingHorizontal: spacing.xl, paddingTop: spacing.md, paddingBottom: spacing.xl, gap: spacing.xl + 4, maxWidth: measure + spacing.xl * 2, width: '100%', alignSelf: 'center', flexGrow: 1 },
  userWrap: { alignSelf: 'stretch', alignItems: 'flex-start', gap: spacing.sm },
  bubble: { alignSelf: 'stretch' },
  userText: { ...typography.body, color: colors.textBright, fontWeight: '500' },
  files: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, justifyContent: 'flex-start' },
  file: { ...typography.small, fontSize: 13, color: colors.textDim, backgroundColor: colors.bgRaised, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: 4, maxWidth: 280, overflow: 'hidden' },
  assistant: { alignSelf: 'stretch', gap: spacing.sm },
  copy: { ...typography.small, fontSize: 13, color: colors.textFaint },
  fold: { alignSelf: 'stretch' },
  foldLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, alignSelf: 'flex-start', paddingVertical: 2 },
  foldText: { ...typography.small, fontSize: 15, color: colors.textDim },
  foldLive: { color: colors.text },
  foldChevron: { ...typography.small, fontSize: 18, lineHeight: 20, color: colors.textDim },
  foldChevronOpen: { transform: [{ rotate: '90deg' }] },
  foldBody: { gap: spacing.md, marginTop: spacing.md },
  systemText: { ...typography.mono, fontSize: 12, lineHeight: 18, color: colors.textDim },
  systemChevron: { ...typography.mono, fontSize: 14, lineHeight: 18, color: colors.textDim },
  systemDetail: { ...typography.mono, fontSize: 12, lineHeight: 18, color: colors.textFaint, marginTop: spacing.xs, paddingLeft: spacing.md },
  reasoning: { ...typography.small, color: colors.textDim, fontStyle: 'italic', borderLeftWidth: 1, borderLeftColor: colors.borderStrong, paddingLeft: spacing.md },
  note: { ...typography.small, color: colors.textDim },
  noteBox: { alignSelf: 'stretch', opacity: 0.85 },
  working: { ...typography.small, fontSize: 15, color: colors.textDim },
  workingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  streamingRow: { paddingVertical: spacing.sm },
  error: { flexDirection: 'row', gap: spacing.md, alignItems: 'baseline' },
  errorText: { ...typography.small, color: colors.error, flexShrink: 1 },
  retry: { ...typography.small, color: colors.textBright, textDecorationLine: 'underline' },
  empty: { flex: 1, minHeight: 280, justifyContent: 'center', alignItems: 'center' },
  emptyText: { ...typography.title, fontSize: 28, lineHeight: 36, color: colors.textFaint },
  menuBackdrop: { flex: 1 },
  menu: {
    position: 'absolute',
    right: spacing.xl,
    backgroundColor: colors.composer,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.lg,
    paddingVertical: spacing.xs,
    minWidth: 170,
  },
  menuRow: { paddingHorizontal: spacing.lg + 2, paddingVertical: spacing.md },
  menuText: { ...typography.body, fontSize: 16, color: colors.text },
})
