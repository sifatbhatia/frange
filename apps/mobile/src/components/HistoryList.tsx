/**
 * Conversation history: every Hermes session, from every surface (desktop, TUI, CLI,
 * messaging). Set like a table of contents — a quiet date, then the title.
 */
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'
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

function dateLabel(ts?: number): string {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  const now = new Date()
  const days = Math.floor((now.setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000)
  if (days <= 0) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (days === 1) return 'Yesterday'
  if (days < 7) return d.toLocaleDateString([], { weekday: 'short' })
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

const clean = (s?: string) => (s ?? '').replace(/\s+/g, ' ').trim()

export function HistoryList({ activeId, version, onSelect, onNew }: Props) {
  const { pairing } = usePairing()
  const [rows, setRows] = useState<SessionRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    if (!pairing) return
    try {
      const sessions = await bridge.sessions(pairing)
      setRows(sessions.filter(s => (s.message_count ?? 0) > 0).sort((a, b) => (b.started_at ?? 0) - (a.started_at ?? 0)))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [pairing])

  useEffect(() => { void load() }, [load, version])

  if (!rows && !error) return <ActivityIndicator color={colors.textDim} style={styles.center} />

  return (
    <FlatList
      data={rows ?? []}
      keyExtractor={r => r.id}
      contentContainerStyle={styles.list}
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.textDim} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false) }} />}
      ListHeaderComponent={
        <Pressable onPress={onNew} style={styles.new}><Text style={styles.newText}>New chat</Text></Pressable>
      }
      ListEmptyComponent={
        <Text style={styles.empty}>{error ? `Couldn't load sessions — ${error}` : 'Conversations from every Hermes surface appear here.'}</Text>
      }
      renderItem={({ item }) => {
        const title = clean(item.title) || clean(item.preview) || 'Untitled'
        const active = item.id === activeId
        const foreign = item.source && !['gui', 'local', 'tui', 'cli'].includes(item.source) ? item.source : null
        return (
          <Pressable onPress={() => onSelect(item.id)} style={({ hovered }: any) => [styles.row, hovered && styles.hover]}>
            <Text style={styles.date}>{dateLabel(item.started_at)}</Text>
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
  center: { marginTop: spacing.xxl },
  list: { paddingVertical: spacing.sm },
  new: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  newText: { ...typography.small, color: colors.action },
  row: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 9, alignItems: 'baseline' },
  hover: { backgroundColor: colors.bgRaised },
  date: { ...typography.small, fontSize: 12, color: colors.textFaint, width: 62, fontVariant: ['tabular-nums'] },
  body: { flex: 1, flexDirection: 'row', gap: spacing.sm, alignItems: 'baseline' },
  title: { ...typography.small, fontSize: 14.5, color: colors.text, flexShrink: 1 },
  active: { color: colors.action },
  source: { ...typography.small, fontSize: 11, color: colors.textFaint },
  empty: { ...typography.small, color: colors.textDim, padding: spacing.lg },
})
