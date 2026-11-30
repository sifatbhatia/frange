import { useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { colors, spacing, typography } from '../../lib/theme'

interface ToolCallCardProps {
  name: string
  args: string
  result?: string
  status: 'running' | 'complete'
}

function displayName(name: string): string {
  return name.startsWith('hermes_') ? name.slice(7) : name
}

export function ToolCallCard({ name, args, result, status }: ToolCallCardProps) {
  const [open, setOpen] = useState(false)
  return (
    <View style={styles.wrap}>
      <TouchableOpacity onPress={() => setOpen(o => !o)} activeOpacity={0.6} style={styles.line}>
        <Text style={styles.marker}>{status === 'complete' ? '·' : '…'}</Text>
        <Text style={styles.name}>{displayName(name)}</Text>
        <Text style={styles.chevron}>{open ? '–' : '+'}</Text>
      </TouchableOpacity>
      {open && (
        <View style={styles.body}>
          {!!args && args !== '{}' && <Text style={styles.mono} numberOfLines={10}>{pretty(args)}</Text>}
          {result != null && <Text style={styles.mono} numberOfLines={14}>{pretty(result)}</Text>}
        </View>
      )}
    </View>
  )
}

function pretty(text: string): string {
  try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text }
}

const styles = StyleSheet.create({
  wrap: { alignSelf: 'stretch' },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 2 },
  marker: { color: colors.textFaint, width: 12 },
  name: { ...typography.mono, color: colors.textDim, flex: 1, fontSize: 13 },
  chevron: { color: colors.textFaint, fontSize: 13 },
  body: { marginTop: spacing.xs, marginLeft: 20, gap: spacing.xs, borderLeftWidth: 1, borderLeftColor: colors.border, paddingLeft: spacing.md },
  mono: { ...typography.mono, color: colors.textDim, fontSize: 12 },
})
