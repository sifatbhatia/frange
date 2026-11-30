/**
 * The headless chat surface: message stream (user/assistant/reasoning/tool calls/
 * generative-UI activities) + composer with interrupt. Built on useAgent directly
 * rather than the prebuilt components so every Hermes concept has a native rendering.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native'
import { useAgent } from '@copilotkit/react-native/headless'
import { colors, spacing, typography, radii } from '../../lib/theme'
import { ToolCallCard } from './ToolCallCard'
import { GenerativeUIActivityView } from './GenerativeUIActivityView'
import { ApprovalCard } from './ApprovalCard'

interface ChatScreenProps {
  threadId: string
}

interface Row {
  id: string
  kind: 'user' | 'assistant' | 'reasoning' | 'tool' | 'activity'
  text?: string
  toolName?: string
  toolCallId?: string
  toolArgs?: string
  toolResult?: string
  toolStatus?: 'running' | 'complete'
  activityType?: string
  activityContent?: Record<string, any>
}

export function ChatScreen({ threadId }: ChatScreenProps) {
  const { agent } = useAgent({ agentId: `hermes-chat-${threadId}`, threadId, runtimeAgentId: 'hermes' })
  const [input, setInput] = useState('')
  const listRef = useRef<FlatList<Row>>(null)
  const isRunning = (agent as any)?.isRunning ?? false

  const rows = useMemo<Row[]>(() => {
    const messages: any[] = (agent as any)?.messages ?? []
    const out: Row[] = []
    for (const m of messages) {
      if (m.role === 'user' && typeof m.content === 'string' && m.content) {
        out.push({ id: m.id, kind: 'user', text: m.content })
      } else if (m.role === 'assistant') {
        if (typeof m.content === 'string' && m.content) {
          out.push({ id: m.id, kind: 'assistant', text: m.content })
        }
        for (const tc of m.toolCalls ?? []) {
          out.push({
            id: `${m.id}-${tc.id}`,
            kind: 'tool',
            toolName: tc.function?.name ?? tc.name ?? 'tool',
            toolCallId: tc.id,
            toolArgs: tc.function?.arguments ?? '',
            toolStatus: 'running',
          })
        }
      } else if (m.role === 'reasoning' && typeof m.content === 'string' && m.content) {
        out.push({ id: m.id, kind: 'reasoning', text: m.content })
      } else if (m.role === 'tool') {
        // Attach results to their tool row.
        const idx = out.findIndex(r => r.kind === 'tool' && r.toolCallId === (m as any).toolCallId)
        if (idx >= 0) {
          out[idx] = { ...out[idx], toolResult: typeof m.content === 'string' ? m.content : JSON.stringify(m.content), toolStatus: 'complete' }
        }
      } else if ((m as any).role === 'activity' || m.type === 'activity') {
        const act = m as any
        out.push({
          id: act.id ?? `act-${out.length}`,
          kind: 'activity',
          activityType: act.activityType,
          activityContent: act.content,
        })
      }
    }
    return out
  }, [(agent as any)?.messages])

  // Activities arrive outside messages in some SDK paths — read them off the agent.
  const activities = useMemo(() => {
    const acts: any[] = (agent as any)?.activities ?? []
    return acts
  }, [(agent as any)?.activities])

  const send = useCallback(() => {
    const text = input.trim()
    if (!text || isRunning) return
    setInput('')
    ;(agent as any)?.addMessage?.({ id: `user-${Date.now()}`, role: 'user', content: text })
    ;(agent as any)?.runAgent?.()?.catch?.((e: Error) => console.warn('run failed', e))
  }, [agent, input, isRunning, threadId])

  useEffect(() => {
    if (rows.length) {
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 60)
    }
  }, [rows.length])

  const renderRow = ({ item }: { item: Row }) => {
    switch (item.kind) {
      case 'user':
        return (
          <View style={[styles.bubble, styles.userBubble]}>
            <Text style={styles.userText}>{item.text}</Text>
          </View>
        )
      case 'assistant':
        return (
          <View style={[styles.bubble, styles.assistantBubble]}>
            <Text style={styles.assistantText}>{item.text}</Text>
          </View>
        )
      case 'reasoning':
        return (
          <View style={styles.reasoning}>
            <Text style={styles.reasoningLabel}>reasoning</Text>
            <Text style={styles.reasoningText} numberOfLines={6}>{item.text}</Text>
          </View>
        )
      case 'tool': {
        if (item.toolName === 'hermes_approval' || item.toolName === 'hermes_clarify') {
          let args: Record<string, any> = {}
          try { args = JSON.parse(item.toolArgs ?? '{}') } catch { /* partial */ }
          if (args.promptId || args.prompt_id || args.request_id) {
            return <ApprovalCard kind={item.toolName === 'hermes_approval' ? 'approval' : 'clarify'} args={args} />
          }
        }
        return (
          <ToolCallCard
            name={item.toolName ?? 'tool'}
            args={item.toolArgs ?? ''}
            result={item.toolResult}
            status={item.toolStatus ?? 'running'}
          />
        )
      }
      case 'activity':
        return <GenerativeUIActivityView activityType={item.activityType ?? ''} content={item.activityContent ?? {}} />
      default:
        return null
    }
  }

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <FlatList
        ref={listRef}
        data={rows}
        keyExtractor={r => r.id}
        renderItem={renderRow}
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>Hermes</Text>
            <Text style={styles.emptyHint}>Ask anything. The agent can render interactive answers — charts, calculators, diagrams — right here.</Text>
          </View>
        }
        ListFooterComponent={() => (
            <>
          {activities.length
            ? activities.map((a: any, i: number) => (
                <GenerativeUIActivityView key={a.id ?? i} activityType={a.activityType ?? a.type ?? ''} content={a.content ?? {}} />
              ))
            : isRunning
              ? <ActivityIndicator color={colors.accent} style={styles.spinner} />
              : null}
            </>
        )}
      />
      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder="Message Hermes…"
          placeholderTextColor={colors.textFaint}
          multiline
          onSubmitEditing={send}
        />
        {isRunning ? (
          <TouchableOpacity style={styles.stopButton} onPress={() => (agent as any)?.abortRun?.()}>
            <Text style={styles.stopText}>■</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={[styles.sendButton, !input.trim() && styles.sendDisabled]} onPress={send} disabled={!input.trim()}>
            <Text style={styles.sendText}>↑</Text>
          </TouchableOpacity>
        )}
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  list: { padding: spacing.lg, gap: spacing.md, maxWidth: 760, width: '100%', alignSelf: 'center' },
  bubble: { borderRadius: radii.lg, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, maxWidth: '88%' },
  userBubble: { backgroundColor: colors.userBubble, alignSelf: 'flex-end', borderBottomRightRadius: radii.sm },
  assistantBubble: { alignSelf: 'flex-start', maxWidth: '100%' },
  userText: { ...typography.body, color: colors.text },
  assistantText: { ...typography.body, color: colors.text },
  reasoning: {
    borderLeftWidth: 2,
    borderLeftColor: colors.accentDim,
    paddingLeft: spacing.md,
    opacity: 0.75,
  },
  reasoningLabel: { ...typography.small, color: colors.accentDim, marginBottom: 2 },
  reasoningText: { ...typography.small, color: colors.textDim, fontStyle: 'italic' },
  empty: { alignItems: 'center', paddingTop: 120, gap: spacing.md, paddingHorizontal: spacing.xl },
  emptyTitle: { ...typography.title, color: colors.accent, fontSize: 28 },
  emptyHint: { ...typography.small, color: colors.textDim, textAlign: 'center', lineHeight: 20 },
  spinner: { marginVertical: spacing.lg },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: spacing.md,
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.bgRaised,
  },
  input: {
    flex: 1,
    ...typography.body,
    color: colors.text,
    backgroundColor: colors.bgOverlay,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    maxHeight: 140,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendDisabled: { opacity: 0.35 },
  sendText: { color: colors.bg, fontSize: 20, fontWeight: '700' },
  stopButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.bgOverlay,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopText: { color: colors.error, fontSize: 14 },
})
