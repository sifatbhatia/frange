/**
 * The chat surface. One calm column: messages as plain text, tool work folded into quiet
 * lines, a hairline composer. Everything Hermes can do for a conversation — attachments,
 * model switching, slash commands, stop, resume — is reachable from here without chrome.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAgent } from '@copilotkit/react-native/headless'
import { colors, measure, radii, spacing, typography } from '../../lib/theme'
import { bridge, type ModelOptions } from '../../lib/bridge'
import { toContent, splitAttachmentRefs, type Attachment } from '../../lib/attachments'
import { copyText } from '../../lib/clipboard'
import { usePairing } from '../../lib/pairing-context'
import { Markdown } from '../Markdown'
import { Composer } from '../Composer'
import { ModelPicker } from '../ModelPicker'
import { ToolCallCard } from './ToolCallCard'
import { ApprovalCard } from './ApprovalCard'
import { GenerativeUIActivityView } from './GenerativeUIActivityView'
import { ChatActionsContext } from './chat-context'

interface Props {
  threadId: string
  /** True for a chat that does not exist in Hermes yet. */
  isDraft: boolean
  /** Called after a run so the history list can refresh. */
  onActivity: () => void
  onNewChat: () => void
  onOpenHistory?: () => void
  onOpenSettings: () => void
}

type Row =
  | { id: string; kind: 'user'; text: string; files: string[] }
  | { id: string; kind: 'assistant'; text: string }
  | { id: string; kind: 'reasoning'; text: string }
  | { id: string; kind: 'tool'; callId: string; name: string; args: string; result?: string; done: boolean }
  | { id: string; kind: 'tools'; items: Extract<Row, { kind: 'tool' }>[] }
  | { id: string; kind: 'activity'; activityType: string; content: Record<string, any> }
  | { id: string; kind: 'note'; text: string }

const partText = (c: unknown): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((p: any) => (typeof p === 'string' ? p : p?.type === 'text' ? p.text ?? '' : '')).join('') : ''

const partFiles = (c: unknown): string[] =>
  Array.isArray(c)
    ? c.filter((p: any) => p?.type && p.type !== 'text').map((p: any) => p.metadata?.filename ?? (p.type === 'image' ? 'image' : 'file'))
    : []

function buildRows(messages: any[], notes: { id: string; text: string }[]): Row[] {
  const flat: Row[] = []
  for (const m of messages) {
    if (m.role === 'user') {
      const raw = partText(m.content).replace(/\n*\[Companion app\][^\n]*/g, '')
      const { body, names } = splitAttachmentRefs(raw)
      const files = [...partFiles(m.content), ...names]
      if (body || files.length) flat.push({ id: m.id, kind: 'user', text: body, files })
    } else if (m.role === 'assistant') {
      const text = partText(m.content)
      if (text.trim()) flat.push({ id: m.id, kind: 'assistant', text })
      for (const tc of m.toolCalls ?? []) {
        if (tc.function?.name === 'hermes_clarify') continue
        flat.push({ id: `${m.id}:${tc.id}`, kind: 'tool', callId: tc.id, name: tc.function?.name ?? 'tool', args: tc.function?.arguments ?? '', done: false })
      }
    } else if (m.role === 'reasoning') {
      const text = partText(m.content)
      if (text.trim()) flat.push({ id: m.id, kind: 'reasoning', text })
    } else if (m.role === 'tool') {
      const t = flat.find((r): r is Extract<Row, { kind: 'tool' }> => r.kind === 'tool' && r.callId === m.toolCallId)
      if (t) {
        t.done = true
        const out = partText(m.content)
        if (out) t.result = out
      }
    } else if (m.role === 'activity') {
      flat.push({ id: m.id, kind: 'activity', activityType: m.activityType, content: m.content ?? {} })
    }
  }
  for (const n of notes) flat.push({ id: n.id, kind: 'note', text: n.text })

  // Fold runs of 3+ plain tool calls into one quiet line; approvals always stand alone.
  const isPlain = (r: Row): r is Extract<Row, { kind: 'tool' }> => r.kind === 'tool' && !/^hermes_prompt_(approval|clarify)$/.test(r.name)
  const out: Row[] = []
  for (let i = 0; i < flat.length; ) {
    if (!isPlain(flat[i])) { out.push(flat[i++]); continue }
    const run: Extract<Row, { kind: 'tool' }>[] = []
    while (i < flat.length && isPlain(flat[i])) run.push(flat[i++] as Extract<Row, { kind: 'tool' }>)
    if (run.length >= 3) out.push({ id: `tools:${run[0].id}`, kind: 'tools', items: run })
    else out.push(...run)
  }
  return out
}

function ToolGroup({ items }: { items: Extract<Row, { kind: 'tool' }>[] }) {
  const [open, setOpen] = useState(false)
  const running = items.some(i => !i.done)
  return (
    <View style={styles.fold}>
      <Pressable onPress={() => setOpen(o => !o)} style={styles.foldLine}>
        <Text style={styles.foldText}>{running ? '…' : '·'} {items.length} tool calls</Text>
        <Text style={styles.foldText}>{open ? '–' : '+'}</Text>
      </Pressable>
      {open && (
        <View style={styles.foldBody}>
          {items.map(t => <ToolCallCard key={t.id} name={t.name} args={t.args} result={t.result} status={t.done ? 'complete' : 'running'} />)}
        </View>
      )}
    </View>
  )
}

function Thinking({ text, live }: { text: string; live: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <View style={styles.fold}>
      <Pressable onPress={() => setOpen(o => !o)} style={styles.foldLine}>
        <Text style={styles.foldText}>{live ? 'thinking…' : 'thought'}</Text>
        <Text style={styles.foldText}>{open ? '–' : '+'}</Text>
      </Pressable>
      {open && <Text selectable style={styles.reasoning}>{text}</Text>}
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
      <Text style={styles.copy}>{done ? 'copied' : 'copy'}</Text>
    </Pressable>
  )
}

const modelCache: { at: number; value: ModelOptions | null } = { at: 0, value: null }

export function ChatScreen({ threadId, isDraft, onActivity, onNewChat, onOpenHistory, onOpenSettings }: Props) {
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
  const [settled, setSettled] = useState<Set<string>>(new Set())
  const [link, setLink] = useState<'ok' | 'gateway' | 'bridge'>('ok')

  const [model, setModel] = useState<{ model?: string; provider?: string }>({})
  const [pendingModel, setPendingModel] = useState<{ model: string; provider: string } | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [options, setOptions] = useState<ModelOptions | null>(modelCache.value)
  const [optionsLoading, setOptionsLoading] = useState(false)
  const [optionsError, setOptionsError] = useState<string | null>(null)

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

  // Agent-side signals: run failures and requests settled on another surface.
  useEffect(() => {
    if (!agent) return
    const sub = a.subscribe?.({
      onRunFailed: ({ error }: any) => setRunError(error?.message ?? 'The run failed.'),
      onRunErrorEvent: ({ event }: any) => setRunError(event?.message ?? 'The run failed.'),
      onCustomEvent: ({ event }: any) => {
        if (event?.name === 'hermes.request.settled' && event.value?.promptId) {
          setSettled(s => new Set(s).add(String(event.value.promptId)))
        }
      },
    })
    return () => sub?.unsubscribe?.()
  }, [a, agent])

  const messages: any[] | undefined = a?.messages
  const rows = useMemo(() => buildRows(messages ?? [], notes), [messages, notes])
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
      modelCache.value = o
      modelCache.at = Date.now()
      setOptions(o)
    } catch (e) {
      setOptionsError((e as Error).message)
    } finally {
      setOptionsLoading(false)
    }
  }, [pairing, exists, threadId])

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

  const onSend = useCallback((text: string, attachments: Attachment[]) => {
    if (text.startsWith('/') && attachments.length === 0) void runSlash(text)
    else void submit(text, attachments)
  }, [runSlash, submit])

  const stop = useCallback(() => {
    a?.abortRun?.()
    if (pairing) bridge.interrupt(pairing, threadId).catch(() => {})
  }, [a, pairing, threadId])

  const pick = useCallback(async (m: string, provider: string) => {
    setPickerOpen(false)
    if (!exists) {
      setPendingModel({ model: m, provider })
      return
    }
    if (!pairing) return
    try {
      const res = await bridge.setModel(pairing, threadId, m, provider)
      setModel({ model: res.model ?? m, provider: res.provider ?? provider })
    } catch (e) {
      note(`Couldn't switch model — ${(e as Error).message}`)
    }
  }, [exists, pairing, threadId, note])

  const actions = useMemo(() => ({ sendPrompt: (t: string) => { if (!isRunning) void submit(t, []) } }), [isRunning, submit])

  const shownModel = pendingModel?.model ?? model.model
  const empty = rows.length === 0 && loadState !== 'loading'

  const renderRow = ({ item, index }: { item: Row; index: number }) => {
    switch (item.kind) {
      case 'user':
        return (
          <View style={styles.user}>
            {!!item.text && <Text selectable style={styles.userText}>{item.text}</Text>}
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
      case 'reasoning':
        return <Thinking text={item.text} live={isRunning && index === rows.length - 1} />
      case 'tool': {
        if (item.name === 'hermes_prompt_approval' || item.name === 'hermes_prompt_clarify') {
          let args: Record<string, any> = {}
          try { args = JSON.parse(item.args || '{}') } catch { /* still streaming */ }
          const promptId = String(args.promptId ?? args.prompt_id ?? args.request_id ?? '')
          if (promptId) return <ApprovalCard kind={item.name === 'hermes_prompt_approval' ? 'approval' : 'clarify'} threadId={threadId} args={args} settled={settled.has(promptId)} />
        }
        return <ToolCallCard name={item.name} args={item.args} result={item.result} status={item.done ? 'complete' : 'running'} />
      }
      case 'tools':
        return <ToolGroup items={item.items} />
      case 'activity':
        return <GenerativeUIActivityView activityType={item.activityType} content={item.content} />
      case 'note':
        return <View style={styles.noteBox}><Markdown>{item.text}</Markdown></View>
    }
  }

  const banner =
    link === 'bridge' ? 'Can’t reach the bridge — retrying.' : link === 'gateway' ? 'Hermes gateway is reconnecting.' : null

  return (
    <ChatActionsContext.Provider value={actions}>
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.top}>
          {onOpenHistory ? (
            <Pressable onPress={onOpenHistory} hitSlop={10}><Text style={styles.topText}>History</Text></Pressable>
          ) : <View />}
          <View style={styles.topRight}>
            <Pressable onPress={openPicker} hitSlop={10} style={styles.modelBtn} accessibilityLabel="Switch model">
              <Text style={[styles.topText, styles.model, pendingModel && styles.pending]} numberOfLines={1}>{shownModel ?? 'model'}</Text>
            </Pressable>
            <Pressable onPress={onNewChat} hitSlop={10}><Text style={styles.topText}>New</Text></Pressable>
            <Pressable onPress={onOpenSettings} hitSlop={10}><Text style={styles.topText}>Settings</Text></Pressable>
          </View>
        </View>
        {!!banner && <Text style={styles.banner}>{banner}</Text>}

        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          {loadState === 'loading' ? (
            <ActivityIndicator color={colors.textDim} style={styles.loading} />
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
                  {(uploading || (isRunning && lastKind !== 'assistant')) && <Text style={styles.working}>{uploading ? 'uploading…' : '…'}</Text>}
                  {!!runError && (
                    <View style={styles.error}>
                      <Text style={styles.errorText}>{runError}</Text>
                      {!isRunning && (
                        <Pressable onPress={retry}>
                          <Text style={styles.retry}>retry</Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              }
            />
          )}
          <View style={{ paddingBottom: Math.max(insets.bottom - 8, 0), backgroundColor: colors.bg }}>
            <Composer
              running={isRunning || uploading}
              onSend={onSend}
              onStop={stop}
              placeholder={isDraft ? 'Message Hermes' : 'Reply'}
            />
          </View>
        </KeyboardAvoidingView>

        <ModelPicker
          visible={pickerOpen}
          options={options}
          loading={optionsLoading}
          error={optionsError}
          current={pendingModel ?? model}
          onPick={pick}
          onClose={() => setPickerOpen(false)}
        />
      </View>
    </ChatActionsContext.Provider>
  )
}

/** Matches the sidebar header so the two baselines line up. */
export const TOP_H = 48

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    maxWidth: measure + spacing.lg * 2,
    alignSelf: 'center',
    paddingHorizontal: spacing.lg,
    height: TOP_H,
    gap: spacing.lg,
  },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, flexShrink: 1 },
  topText: { ...typography.small, color: colors.textDim },
  modelBtn: { flexShrink: 1 },
  model: { fontSize: 13, color: colors.textDim },
  pending: { color: colors.action },
  banner: { ...typography.small, color: colors.warn, textAlign: 'center', paddingBottom: spacing.sm },
  loading: { marginTop: spacing.xxl },
  list: { padding: spacing.lg, paddingBottom: spacing.xl, gap: spacing.xl, maxWidth: measure + spacing.lg * 2, width: '100%', alignSelf: 'center', flexGrow: 1 },
  user: { alignSelf: 'stretch', gap: spacing.sm },
  userText: { ...typography.body, color: colors.textBright },
  files: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  file: { ...typography.small, fontSize: 12.5, color: colors.textDim, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, paddingHorizontal: spacing.sm, paddingVertical: 2, maxWidth: 260 },
  assistant: { alignSelf: 'stretch', gap: spacing.sm },
  copy: { ...typography.small, fontSize: 12, color: colors.textFaint },
  fold: { alignSelf: 'stretch' },
  foldLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 2 },
  foldText: { ...typography.small, fontSize: 13, color: colors.textFaint },
  foldBody: { gap: spacing.xs, marginTop: spacing.xs },
  reasoning: { ...typography.small, color: colors.textDim, fontStyle: 'italic', marginTop: spacing.xs, borderLeftWidth: 1, borderLeftColor: colors.border, paddingLeft: spacing.md },
  note: { ...typography.small, color: colors.textDim, fontFamily: Platform.OS === 'web' ? 'ui-monospace, Menlo, monospace' : undefined },
  noteBox: { alignSelf: 'stretch', opacity: 0.85 },
  working: { ...typography.body, color: colors.textFaint },
  error: { flexDirection: 'row', gap: spacing.md, alignItems: 'baseline' },
  errorText: { ...typography.small, color: colors.error, flexShrink: 1 },
  retry: { ...typography.small, color: colors.action },
  empty: { flex: 1, minHeight: 260, justifyContent: 'center', paddingHorizontal: spacing.xs },
  emptyText: { ...typography.title, fontSize: 24, color: colors.textFaint },
})
