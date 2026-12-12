/**
 * Conversation history: every Hermes session, from every surface (desktop, TUI, CLI,
 * messaging), grouped by day. The open conversation is a soft pill. Pages in as you scroll;
 * the search row filters server-side.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Modal, Platform, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native'
import { bridge, type AgentInfo, type BotRow, type SessionRow } from '../lib/bridge'
import { colors, radii, spacing, typography } from '../lib/theme'
import { usePairing } from '../lib/pairing-context'

interface Props {
  activeId?: string
  /** Bump to refetch (after a run finishes or the user switches chats). */
  version?: number
  onSelect: (id: string) => void
  /** A history row was deleted server-side; the parent resets the chat when it is the open one. */
  onDeleted?: (id: string) => void
}

const PAGE = 40

type Item =
  | { k: 'h'; key: string; label: string }
  | { k: 's'; key: string; row: SessionRow }
  | { k: 'b'; key: string; bot: BotRow }
  | { k: 'a'; key: string; agent: AgentInfo }

/** A live session's count can lag its first turn; a preview, a title or a running turn proves it has content. */
const hasContent = (s: SessionRow) => (s.message_count ?? 0) > 0 || !!s.running || !!(s.title ?? s.preview)?.trim()

const clean = (s?: string) => (s ?? '').replace(/\s+/g, ' ').replace(/\[Companion app\].*$/, '').trim()

const startOfDay = (d: Date) => new Date(d).setHours(0, 0, 0, 0)

function groupLabel(ts: number): string {
  const days = Math.round((startOfDay(new Date()) - startOfDay(new Date(ts * 1000))) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 8) return 'Previous 7 days'
  const d = new Date(ts * 1000)
  return d.toLocaleDateString([], { month: 'long', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : null) })
}

export function HistoryList({ activeId, version, onSelect, onDeleted }: Props) {
  const { pairing } = usePairing()
  const [rows, setRows] = useState<SessionRow[] | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [paging, setPaging] = useState(false)
  const [bots, setBots] = useState<BotRow[]>([])
  const [agents, setAgents] = useState<AgentInfo[]>([])
  // bot name -> the thread its permanent chat opened as, so the open bot can be highlighted
  const [botThreads, setBotThreads] = useState<Record<string, string>>({})
  const [confirm, setConfirm] = useState<{ id: string; running: boolean; title?: string; renameable?: boolean } | null>(null)
  const [rename, setRename] = useState<{ snapshot: { sessionId: string; revision: number; generation?: number }; id: string } | null>(null)
  const [renameText, setRenameText] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)
  const [renameBusy, setRenameBusy] = useState(false)
  const gen = useRef(0)

  const load = useCallback(async (q: string) => {
    if (!pairing) return
    const mine = ++gen.current
    try {
      const page = await bridge.sessions(pairing, { limit: PAGE, query: q.trim() || undefined })
      if (mine !== gen.current) return
      // Conversations with coding agents live beside Hermes' own, newest first.
      const agentRows: SessionRow[] = q.trim()
        ? []
        : await bridge.agentThreads(pairing).then(r => r.threads.filter(t => t.title).map(t => ({ id: t.threadId, title: t.title ?? undefined, last_active_at: t.updatedAt / 1000, message_count: 1, source: 'agent' }))).catch(() => [])
      const merged = [...agentRows, ...page.sessions.filter(hasContent)].sort((a, b) => (b.last_active_at ?? b.started_at ?? 0) - (a.last_active_at ?? a.started_at ?? 0))
      if (mine !== gen.current) return
      setRows(merged)
      setCursor(page.next_cursor)
      setError(null)
      // Every Hermes profile is a bot with one permanent chat; the roster is optional.
      if (!q.trim()) {
        bridge.bots(pairing).then(r => { if (mine === gen.current) setBots(r.bots) }).catch(() => {})
        bridge.agents(pairing).then(r => { if (mine === gen.current) setAgents(r.agents.filter(a => a.available)) }).catch(() => {})
      } else {
        setBots([])
        setAgents([])
      }
    } catch (e) {
      if (mine === gen.current) setError((e as Error).message)
    }
  }, [pairing])

  // Typing debounces; a finished run (version bump) refreshes in place.
  useEffect(() => {
    const t = setTimeout(() => void load(query), query ? 250 : 0)
    return () => clearTimeout(t)
  }, [load, query, version])

  const more = async () => {
    if (!pairing || !cursor || paging) return
    setPaging(true)
    const mine = gen.current
    try {
      const page = await bridge.sessions(pairing, { limit: PAGE, cursor, query: query.trim() || undefined })
      if (mine !== gen.current) return
      setRows(prev => [...(prev ?? []), ...page.sessions.filter(hasContent)])
      setCursor(page.next_cursor)
    } catch { /* keep what we have */ } finally {
      setPaging(false)
    }
  }

  const items = useMemo<Item[]>(() => {
    const out: Item[] = []
    if (bots.length) {
      out.push({ k: 'h', key: 'h-bots', label: 'Bots' })
      for (const bot of bots) out.push({ k: 'b', key: `bot-${bot.name}`, bot })
    }
    if (agents.length) {
      out.push({ k: 'h', key: 'h-agents', label: 'Coding agents' })
      for (const agent of agents) out.push({ k: 'a', key: `agent-${agent.id}`, agent })
    }
    let last = ''
    for (const row of rows ?? []) {
      const label = groupLabel(row.last_active_at ?? row.started_at ?? 0)
      if (label !== last) { out.push({ k: 'h', key: `h-${label}-${out.length}`, label }); last = label }
      out.push({ k: 's', key: row.id, row })
    }
    return out
  }, [rows, bots, agents])

  const startAgent = async (agent: AgentInfo) => {
    if (!pairing) return
    try {
      const created = await bridge.newAgentThread(pairing, agent.id)
      onSelect(created.threadId)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const openBot = async (bot: BotRow) => {
    if (!pairing) return
    try {
      const opened = await bridge.openBot(pairing, bot.name)
      setBotThreads(m => ({ ...m, [bot.name]: opened.threadId }))
      onSelect(opened.threadId)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const doDelete = async () => {
    const target = confirm
    setConfirm(null)
    if (!target || !pairing) return
    try {
      await bridge.deleteSession(pairing, target.id)
      setRows(prev => (prev ?? []).filter(r => r.id !== target.id))
      void load(query)
      onDeleted?.(target.id)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const prepareRename = async () => {
    const target = confirm
    if (!target || !pairing) return
    try {
      const snapshot = await bridge.renameSnapshot(pairing, target.id)
      setRenameText(snapshot.title || target.title || '')
      setRenameError(null)
      setRename({ snapshot, id: target.id })
      setConfirm(null)
    } catch (e) { setError((e as Error).message); setConfirm(null) }
  }

  const saveRename = async () => {
    if (!rename || !pairing || renameBusy) return
    const title = renameText.trim()
    if (!title || title.length > 200) { setRenameError('Enter a name of 1 to 200 characters.'); return }
    setRenameBusy(true)
    try {
      const result = await bridge.renameSession(pairing, rename.snapshot, title)
      if (typeof result.title !== 'string') throw new Error('Hermes did not return the saved title. Refresh the conversation list.')
      setRows(prev => prev?.map(row => row.id === rename.id ? { ...row, title: result.title } : row) ?? null)
      setRename(null)
      void load(query)
    } catch (e) { setRenameError((e as Error).message) } finally { setRenameBusy(false) }
  }

  return (
    <>
      <FlatList
        data={items}
      keyExtractor={i => i.key}
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      onEndReachedThreshold={0.6}
      onEndReached={more}
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.textDim} onRefresh={async () => { setRefreshing(true); await load(query); setRefreshing(false) }} />}
      ListHeaderComponent={
        <>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search conversations"
            placeholderTextColor={colors.textDim}
            style={styles.search}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {error && rows?.length ? <Text style={styles.empty}>{error}</Text> : null}
        </>
      }
      ListEmptyComponent={
        !rows && !error ? <ActivityIndicator color={colors.textDim} style={styles.center} /> : (
          <Text style={styles.empty}>
            {error ? `Couldn’t load sessions — ${error}` : query ? 'Nothing matches.' : 'Conversations from every Hermes surface appear here.'}
          </Text>
        )
      }
      ListFooterComponent={paging ? <ActivityIndicator color={colors.textFaint} style={styles.center} /> : undefined}
      renderItem={({ item }) => {
        if (item.k === 'h') return <Text style={styles.group}>{item.label}</Text>
        if (item.k === 'a') {
          return (
            <Pressable onPress={() => void startAgent(item.agent)} style={({ hovered }: any) => [styles.row, hovered && styles.rowOn]}>
              <Text numberOfLines={1} style={styles.title}>{item.agent.name}</Text>
            </Pressable>
          )
        }
        if (item.k === 'b') {
          const on = !!activeId && botThreads[item.bot.name] === activeId
          return (
            <Pressable onPress={() => void openBot(item.bot)} style={({ hovered }: any) => [styles.row, (on || hovered) && styles.rowOn]}>
              <Text numberOfLines={1} style={[styles.title, on && styles.titleOn]}>{item.bot.title}</Text>
            </Pressable>
          )
        }
        const active = item.row.id === activeId
        const title = clean(item.row.title) || clean(item.row.preview) || 'Untitled'
        const foreign = item.row.source && !['gui', 'local', 'tui', 'cli', 'desktop'].includes(item.row.source) ? item.row.source : null
        return (
          <Pressable
            onPress={() => onSelect(item.row.id)}
            onLongPress={() => setConfirm({ id: item.row.id, running: !!item.row.running, title, renameable: item.row.source !== 'agent' && title !== 'Bot Chat' })}
            {...(Platform.OS === 'web' ? { onContextMenu: (e: any) => { e.preventDefault(); setConfirm({ id: item.row.id, running: !!item.row.running, title, renameable: item.row.source !== 'agent' && title !== 'Bot Chat' }) } } : {})}
            style={({ hovered }: any) => [styles.row, (active || hovered) && styles.rowOn]}>
            <Text numberOfLines={1} style={[styles.title, active && styles.titleOn]}>{title}</Text>
            {foreign ? <Text style={styles.source}>{foreign}</Text> : null}
          </Pressable>
        )
      }}
      />
      <HistoryDeleteConfirm confirm={confirm} onCancel={() => setConfirm(null)} onDelete={() => void doDelete()} onRename={confirm?.renameable ? () => void prepareRename() : undefined} />
      {rename && <Modal transparent animationType="fade" visible onRequestClose={() => { if (!renameBusy) setRename(null) }}>
        <View style={styles.backdrop}><View style={styles.dialog}>
          <Text style={styles.dialogTitle}>Rename conversation</Text>
          <TextInput value={renameText} onChangeText={setRenameText} accessibilityLabel="Conversation name" maxLength={200} style={styles.search} />
          {renameError && <><Text style={styles.dialogBody}>{renameError}</Text>
            <Pressable disabled={renameBusy} onPress={() => {
              if (!pairing) return
              setRenameBusy(true)
              void bridge.renameSnapshot(pairing, rename.id).then(snapshot => {
                setRename({ ...rename, snapshot }); setRenameError('Conversation refreshed. Review your name and select Save.')
              }).catch(e => setRenameError((e as Error).message)).finally(() => setRenameBusy(false))
            }}><Text style={styles.titleOn}>Refresh conversation</Text></Pressable></>}
          <View style={styles.dialogActions}>
            <Pressable onPress={() => setRename(null)} disabled={renameBusy}><Text style={styles.dialogCancel}>Cancel</Text></Pressable>
            <Pressable onPress={() => void saveRename()} disabled={renameBusy}><Text style={styles.titleOn}>Save</Text></Pressable>
          </View>
        </View></View>
      </Modal>}
    </>
  )
}

export function HistoryDeleteConfirm({ confirm, onCancel, onDelete, onRename }: { confirm: { id: string; running: boolean } | null; onCancel: () => void; onDelete: () => void; onRename?: () => void }) {
  if (!confirm) return null
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onCancel}>
      <Pressable style={styles.backdrop} onPress={onCancel}>
        <Pressable style={styles.dialog} onPress={e => e.stopPropagation()}>
          <Text style={styles.dialogTitle}>{onRename ? 'Conversation actions' : 'Delete this conversation?'}</Text>
          <Text style={styles.dialogBody}>{onRename ? 'Choose an action for this conversation.' : 'It is removed from Hermes for good.'}</Text>
          <View style={styles.dialogActions}>
            <Pressable onPress={onCancel} hitSlop={8}><Text style={styles.dialogCancel}>Cancel</Text></Pressable>
            {onRename && <Pressable onPress={onRename} hitSlop={8}><Text style={styles.titleOn}>Rename</Text></Pressable>}
            <Pressable onPress={onDelete} hitSlop={8} disabled={confirm.running}>
              <Text style={[styles.dialogDelete, confirm.running && { color: colors.textFaint }]}>Delete</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const styles = StyleSheet.create({
  center: { marginVertical: spacing.xl },
  list: { paddingHorizontal: spacing.md, paddingBottom: spacing.lg },
  search: {
    ...typography.body,
    color: colors.textBright,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
    marginBottom: spacing.sm,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  group: { ...typography.small, color: colors.textFaint, paddingHorizontal: spacing.lg, paddingTop: spacing.xl, paddingBottom: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: 13, borderRadius: radii.md + 2 },
  rowOn: { backgroundColor: colors.bgOverlay },
  title: { ...typography.body, fontSize: 16.5, lineHeight: 22, color: colors.textDim, flexShrink: 1 },
  titleOn: { color: colors.textBright },
  source: { ...typography.small, fontSize: 11, color: colors.textFaint },
  empty: { ...typography.small, color: colors.textDim, padding: spacing.lg },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  dialog: { width: '100%', maxWidth: 340, backgroundColor: colors.bgOverlay, borderRadius: radii.md + 4, borderWidth: 1, borderColor: colors.border, padding: spacing.xl },
  dialogTitle: { ...typography.body, color: colors.textBright, marginBottom: spacing.sm },
  dialogBody: { ...typography.body, fontSize: 14, color: colors.textDim, marginBottom: spacing.xl },
  dialogActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.xl },
  dialogCancel: { ...typography.body, color: colors.textDim },
  dialogDelete: { ...typography.body, color: colors.error },
})
