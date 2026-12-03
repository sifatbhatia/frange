/**
 * Model picker: a searchable list grouped by provider. Opening it never starts inference;
 * choosing a model applies to this conversation only (Hermes fences it per session).
 */
import { useMemo, useState } from 'react'
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { colors, measure, radii, spacing, typography } from '../lib/theme'
import type { ModelOptions } from '../lib/bridge'

interface Props {
  visible: boolean
  options: ModelOptions | null
  loading: boolean
  error: string | null
  current: { model?: string; provider?: string }
  /** Set on coding-agent threads so an empty provider list can explain itself. */
  agentName?: string | null
  onPick: (model: string, provider: string) => void
  onClose: () => void
  /** Re-asks every provider for its live list (slow); omit to hide the action. */
  onRefresh?: () => void
  refreshing?: boolean
}

type Row = { k: 'h'; key: string; name: string } | { k: 'm'; key: string; model: string; disp: string; provider: string }

const bare = (slug?: string) => (slug ?? '').replace(/^custom:/, '')

export function ModelPicker({ visible, options, loading, error, current, agentName, onPick, onClose, onRefresh, refreshing }: Props) {
  const [query, setQuery] = useState('')

  const rows = useMemo<Row[]>(() => {
    const q = query.trim().toLowerCase()
    const out: Row[] = []
    const providers = [...(options?.providers ?? [])].sort((x, y) => Number(bare(y.slug) === bare(current.provider) || !!y.is_current) - Number(bare(x.slug) === bare(current.provider) || !!x.is_current))
    for (const p of providers) {
      if (p.authenticated === false) continue
      const all = p.models ?? []
      const ordered = [...(p.featured_models ?? []).filter(m => all.includes(m)), ...all.filter(m => !(p.featured_models ?? []).includes(m))]
      const hit = ordered.filter(m => !q || m.toLowerCase().includes(q) || (p.names?.[m] ?? '').toLowerCase().includes(q) || p.name.toLowerCase().includes(q))
      if (!hit.length) continue
      out.push({ k: 'h', key: `h-${p.slug}`, name: p.name })
      for (const m of hit.slice(0, q ? 200 : 60)) out.push({ k: 'm', key: `${p.slug}/${m}`, model: m, disp: p.names?.[m] ?? m, provider: p.slug })
    }
    return out
  }, [options, query, current.provider])

  const isCurrent = (r: Extract<Row, { k: 'm' }>) => (r.model === current.model || r.disp === current.model) && (bare(r.provider) === bare(current.provider) || current.provider == null)

  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.head}>
            <TextInput
              autoFocus
              value={query}
              onChangeText={setQuery}
              placeholder="Search models"
              placeholderTextColor={colors.textFaint}
              style={styles.search}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {onRefresh && (
              <Pressable onPress={onRefresh} disabled={refreshing} hitSlop={10}>
                <Text style={[styles.close, refreshing && styles.dim]}>refresh</Text>
              </Pressable>
            )}
            <Pressable onPress={onClose} hitSlop={10}><Text style={styles.close}>close</Text></Pressable>
          </View>
          {refreshing && (
            <View style={styles.refreshing}>
              <ActivityIndicator size="small" color={colors.textDim} />
              <Text style={styles.note}>Refreshing providers…</Text>
            </View>
          )}
          {loading && !options ? (
            <ActivityIndicator color={colors.textDim} style={styles.pad} />
          ) : error ? (
            <Text style={[styles.note, styles.pad]}>{error}</Text>
          ) : (
            <FlatList
              data={rows}
              keyExtractor={r => r.key}
              keyboardShouldPersistTaps="handled"
              initialNumToRender={24}
              ListEmptyComponent={
              <Text style={[styles.note, styles.pad]}>
                {options && options.providers.length === 0
                  ? agentName
                    ? `${agentName} doesn't offer a model choice.`
                    : 'No models available.'
                  : 'No models match.'}
              </Text>
            }
              renderItem={({ item }) =>
                item.k === 'h' ? (
                  <Text style={styles.group}>{item.name}</Text>
                ) : (
                  <Pressable onPress={() => onPick(item.model, item.provider)} style={styles.row}>
                    <Text style={[styles.model, isCurrent(item) && styles.active]} numberOfLines={1}>{item.disp}</Text>
                    {isCurrent(item) && <Text style={styles.active}>·</Text>}
                  </Pressable>
                )
              }
            />
          )}
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(16,15,15,0.6)', alignItems: 'center', justifyContent: 'flex-start', paddingTop: 72 },
  sheet: {
    width: '92%',
    maxWidth: measure,
    maxHeight: '78%',
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.lg,
    overflow: 'hidden',
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  search: { flex: 1, ...typography.body, color: colors.textBright, paddingVertical: spacing.md, outlineStyle: 'none' } as any,
  close: { ...typography.small, color: colors.textDim },
  dim: { color: colors.textFaint },
  refreshing: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  group: { ...typography.small, fontSize: 12, color: colors.textFaint, paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.xs },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingVertical: 9 },
  model: { ...typography.small, color: colors.text, flex: 1, fontSize: 14.5 },
  active: { color: colors.action },
  note: { ...typography.small, color: colors.textDim },
  pad: { padding: spacing.xl },
})
