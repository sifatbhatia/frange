/**
 * Conversation history: every Hermes session, from every surface (desktop, TUI, CLI,
 * messaging). Set like a table of contents — a quiet date, then the title. Pages in as you
 * scroll; the search field filters server-side.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native'
import { bridge, type SessionRow } from '../lib/bridge'
import { colors, spacing, typography } from '../lib/theme'
import { usePairing } from '../lib/pairing-context'

interface Props {
  activeId?: string
  /** Bump to refetch (after a run finishes). */
  version?: number
  onSelect: (id: string) => void
  onNew: () => void
}

const PAGE = 40

function dateLabel(ts?: number): string {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  const startOfDay = (x: Date) => new Date(x).setHours(0, 0, 0, 0)
  const days = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86_400_000)
  if (days <= 0) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (days === 1) return 'Yesterday'
  if (days < 7) return d.toLocaleDateString([], { weekday: 'short' })
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(days > 300 ? { year: '2-digit' } : null) })
}

/** A live session's count can lag its first turn; a preview, a title or a running turn proves it has content. */
const hasContent = (s: SessionRow) => (s.message_count ?? 0) > 0 || !!s.running || !!(s.title ?? s.preview)?.trim()

const clean = (s?: string) => (s ?? '').replace(/\s+/g, ' ').replace(/\[Companion app\].*$/, '').trim()

export function HistoryList({ activeId, version, onSelect, onNew }: Props) {
  const { pairing } = usePairing()
  const [rows, setRows] = useState<SessionRow[] | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [paging, setPaging] = useState(false)
  const gen = useRef(0)

  const load = useCallback(async (q: string) => {
    if (!pairing) return
    const mine = ++gen.current
    try {
      const page = await bridge.sessions(pairing, { limit: PAGE, query: q.trim() || undefined })
      if (mine !== gen.current) return
      setRows(page.sessions.filter(hasContent))
      setCursor(page.next_cursor)
      setError(null)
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

  return (
    <FlatList
      data={rows ?? []}
      keyExtractor={r => r.id}
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      onEndReachedThreshold={0.6}
      onEndReached={more}
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.textDim} onRefresh={async () => { setRefreshing(true); await load(query); setRefreshing(false) }} />}
      ListHeaderComponent={
        <View>
          <Pressable onPress={onNew} style={styles.new}><Text style={styles.newText}>New chat</Text></Pressable>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search"
            placeholderTextColor={colors.textFaint}
            style={styles.search}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>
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
        const title = clean(item.title) || clean(item.preview) || 'Untitled'
        const active = item.id === activeId
        const foreign = item.source && !['gui', 'local', 'tui', 'cli', 'desktop'].includes(item.source) ? item.source : null
        return (
          <Pressable onPress={() => onSelect(item.id)} style={({ hovered }: any) => [styles.row, hovered && styles.hover]}>
            <Text style={styles.date}>{dateLabel(item.last_active_at ?? item.started_at)}</Text>
            <View style={styles.body}>
              <Text numberOfLines={1} style={[styles.title, active && styles.active]}>{title}</Text>
              {foreign ? <Text style={styles.source}>{foreign}</Text> : null}
            </View>
          </Pressable>
        )
      }}
    />
  )
}

const styles = StyleSheet.create({
  center: { marginVertical: spacing.xl },
  list: { paddingVertical: spacing.sm },
  new: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  newText: { ...typography.small, color: colors.action },
  search: {
    ...typography.small,
    color: colors.textBright,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  row: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 9, alignItems: 'baseline' },
  hover: { backgroundColor: colors.bgRaised },
  date: { ...typography.small, fontSize: 12, color: colors.textFaint, width: 62, fontVariant: ['tabular-nums'] },
  body: { flex: 1, flexDirection: 'row', gap: spacing.sm, alignItems: 'baseline' },
  title: { ...typography.small, fontSize: 14.5, color: colors.text, flexShrink: 1 },
  active: { color: colors.action },
  source: { ...typography.small, fontSize: 11, color: colors.textFaint },
  empty: { ...typography.small, color: colors.textDim, padding: spacing.lg },
})
