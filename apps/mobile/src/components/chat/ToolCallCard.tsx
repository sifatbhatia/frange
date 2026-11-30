import { useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { colors, spacing, typography, radii } from '../../lib/theme'

interface ToolCallCardProps {
  name: string
  args: string
  result?: string
  status: 'running' | 'complete'
}

/** Strip the hermes_ namespace prefix the bridge adds. */
function displayName(name: string): string {
  return name.startsWith('hermes_') ? name.slice(7) : name
}

export function ToolCallCard({ name, args, result, status }: ToolCallCardProps) {
  const [open, setOpen] = useState(false)
  const isApproval = name === 'hermes_approval' || name === 'hermes_clarify'
  return (
    <TouchableOpacity style={styles.card} onPress={() => setOpen(o => !o)} activeOpacity={0.7}>
      <View style={styles.header}>
        <View style={[styles.dot, status === 'complete' ? styles.dotDone : styles.dotRunning]} />
        <Text style={styles.name}>{displayName(name)}</Text>
        {isApproval && <Text style={styles.badge}>needs you</Text>}
        <Text style={styles.chevron}>{open ? '▾' : '▸'}</Text>
      </View>
      {open && (
        <View style={styles.body}>
          {!!args && args !== '{}' && (
            <>
              <Text style={styles.sectionLabel}>input</Text>
              <Text style={styles.mono} numberOfLines={12}>{pretty(args)}</Text>
            </>
          )}
          {result != null && (
            <>
              <Text style={styles.sectionLabel}>output</Text>
              <Text style={styles.mono} numberOfLines={16}>{pretty(result)}</Text>
            </>
          )}
        </View>
      )}
    </TouchableOpacity>
  )
}

function pretty(text: string): string {
  try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text }
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.toolBg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    alignSelf: 'stretch',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotRunning: { backgroundColor: colors.accent },
  dotDone: { backgroundColor: colors.ok },
  name: { ...typography.small, color: colors.textDim, fontFamily: 'monospace', flex: 1 },
  badge: {
    ...typography.small,
    color: colors.bg,
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 1,
    fontSize: 11,
    overflow: 'hidden',
  },
  chevron: { color: colors.textFaint, fontSize: 12 },
  body: { marginTop: spacing.sm, gap: spacing.xs, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm },
  sectionLabel: { ...typography.small, color: colors.textFaint, fontSize: 11 },
  mono: { ...typography.mono, color: colors.textDim, fontSize: 12 },
})
