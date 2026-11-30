import { useEffect, useState } from 'react'
import { View, Text, FlatList, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native'
import { colors, spacing, typography, radii } from '../lib/theme'
import { bridge } from '../lib/bridge'
import { usePairing } from '../lib/pairing-context'

interface SessionRow {
  session_id: string
  title?: string
  preview?: string
  last_active_at?: number
  cwd?: string
}

export default function SessionsScreen() {
  const { pairing } = usePairing()
  const [rows, setRows] = useState<SessionRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!pairing) return
    bridge
      .rpc<{ sessions: SessionRow[] }>(pairing, 'session.list', { picker: true })
      .then(r => setRows(r.sessions ?? []))
      .catch(e => setError((e as Error).message))
      .finally(() => setLoading(false))
  }, [pairing])

  if (loading) return <View style={styles.center}><ActivityIndicator color={colors.accent} size="large" /></View>
  if (error) return <View style={styles.center}><Text style={styles.error}>{error}</Text></View>

  return (
    <FlatList
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={styles.list}
      data={rows}
      keyExtractor={r => r.session_id}
      ListEmptyComponent={
        <View style={styles.center}>
          <Text style={styles.empty}>No sessions yet — start chatting and they appear here, including ones from Desktop, TUI and CLI.</Text>
        </View>
      }
      renderItem={({ item }) => (
        <TouchableOpacity style={styles.row}>
          <Text style={styles.title} numberOfLines={1}>{item.title ?? item.preview ?? 'untitled'}</Text>
          {!!item.last_active_at && (
            <Text style={styles.meta}>{new Date(item.last_active_at * 1000).toLocaleString()}</Text>
          )}
          {!!item.cwd && <Text style={styles.meta} numberOfLines={1}>{item.cwd}</Text>}
        </TouchableOpacity>
      )}
    />
  )
}

const styles = StyleSheet.create({
  center: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  error: { color: colors.error, ...typography.small },
  empty: { color: colors.textDim, ...typography.small, textAlign: 'center', lineHeight: 20 },
  list: { padding: spacing.lg, gap: spacing.sm },
  row: {
    backgroundColor: colors.bgRaised,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: 2,
  },
  title: { ...typography.heading, color: colors.text },
  meta: { ...typography.small, color: colors.textFaint },
})
