/**
 * Inline cards for the two things Hermes can stop and ask: approve an action, or answer a
 * question. Quiet by design — a hairline rule, plain words, text-button choices — because
 * they block the agent and need no extra shouting to be noticed.
 */
import { useState } from 'react'
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { colors, spacing, typography } from '../../lib/theme'
import { bridge } from '../../lib/bridge'
import { usePairing } from '../../lib/pairing-context'

interface Props {
  kind: 'approval' | 'clarify'
  threadId: string
  args: Record<string, any>
  /** Answered from another Hermes surface. */
  settled?: boolean
}

type Phase = 'open' | 'sending' | 'done' | 'error'

const CHOICE_LABEL: Record<string, string> = {
  once: 'Allow once',
  session: 'Allow for this session',
  always: 'Always allow',
  deny: 'Deny',
}
const ORDER = ['once', 'session', 'always', 'deny']
const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, Menlo, Consolas, monospace' })

export function ApprovalCard({ kind, threadId, args, settled }: Props) {
  const { pairing } = usePairing()
  const [phase, setPhase] = useState<Phase>('open')
  const [answer, setAnswer] = useState<string | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  const promptId = String(args.promptId ?? args.prompt_id ?? args.request_id ?? '')
  const generation = typeof args.execution_generation === 'number' ? args.execution_generation : undefined

  if (settled && phase !== 'done') {
    return <Text style={styles.quiet}>{kind === 'approval' ? 'handled on another device' : 'answered on another device'}</Text>
  }

  const submit = async (value: string, label = value) => {
    if (!pairing || !promptId) return
    setPhase('sending')
    setError(null)
    try {
      await bridge.respondPrompt(pairing, threadId, kind, promptId, value, generation)
      setAnswer(label)
      setPhase('done')
    } catch (e) {
      setError(/stale|unavailable|expired|not.?found/i.test((e as Error).message) ? 'This request has expired.' : (e as Error).message)
      setPhase('error')
    }
  }

  if (phase === 'done') {
    return <Text style={styles.quiet}>{kind === 'approval' ? (answer === 'Deny' ? 'denied' : `approved — ${String(answer).toLowerCase()}`) : `answered — ${answer}`}</Text>
  }

  const busy = phase === 'sending'

  if (kind === 'approval') {
    const choices: string[] = Array.isArray(args.choices) && args.choices.length ? args.choices : ['once', 'deny']
    const options = ORDER.filter(c => choices.includes(c))
    const what = args.command ?? args.path ?? args.host ?? args.label
    return (
      <View style={styles.card}>
        <Text style={styles.title}>{args.description || 'Hermes wants to run something'}</Text>
        {!!what && <Text selectable style={styles.mono}>{String(what)}</Text>}
        <View style={styles.row}>
          {options.map(c => (
            <Pressable key={c} disabled={busy} onPress={() => submit(c, CHOICE_LABEL[c] ?? c)} hitSlop={6}>
              <Text style={[styles.choice, c === 'deny' && styles.deny, busy && styles.dim]}>{CHOICE_LABEL[c] ?? c}</Text>
            </Pressable>
          ))}
          {busy && <ActivityIndicator size="small" color={colors.textDim} />}
        </View>
        {!!error && <Text style={styles.error}>{error}</Text>}
      </View>
    )
  }

  // clarify: a question, optionally with choices; always allow a free-form answer.
  const questions: { question: string; choices: string[]; multi: boolean }[] = Array.isArray(args.questions) && args.questions.length
    ? args.questions.map((q: any) => ({ question: q.question, choices: q.choices ?? [], multi: !!q.multi_select }))
    : [{ question: args.question ?? 'Hermes has a question', choices: args.choices ?? [], multi: !!args.multi_select }]
  const q = questions[0]
  const toggle = (c: string) => setPicked(p => (p.includes(c) ? p.filter(x => x !== c) : [...p, c]))

  return (
    <View style={styles.card}>
      <Text style={styles.title}>{q.question}</Text>
      {q.choices.length > 0 && (
        <View style={styles.col}>
          {q.choices.map(c => {
            const on = picked.includes(c)
            return (
              <Pressable key={c} disabled={busy} onPress={() => (q.multi ? toggle(c) : submit(c))} hitSlop={4}>
                <Text style={[styles.choice, on && styles.on, busy && styles.dim]}>{q.multi ? `${on ? '◉' : '○'}  ${c}` : c}</Text>
              </Pressable>
            )
          })}
        </View>
      )}
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder={q.choices.length ? 'Or write your own' : 'Your answer'}
          placeholderTextColor={colors.textFaint}
          editable={!busy}
          onSubmitEditing={() => text.trim() && submit(text.trim())}
        />
        <Pressable
          disabled={busy || (!text.trim() && picked.length === 0)}
          onPress={() => submit(text.trim() || picked.join(', '))}
          hitSlop={8}
        >
          <Text style={[styles.choice, (busy || (!text.trim() && picked.length === 0)) && styles.dim]}>Send</Text>
        </Pressable>
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { alignSelf: 'stretch', gap: spacing.sm, borderLeftWidth: 1, borderLeftColor: colors.action, paddingLeft: spacing.md },
  title: { ...typography.body, color: colors.textBright },
  mono: { fontFamily: mono, fontSize: 13, lineHeight: 19, color: colors.textDim },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, alignItems: 'center' },
  col: { gap: spacing.sm },
  choice: { ...typography.small, fontSize: 15, color: colors.action },
  on: { color: colors.textBright },
  deny: { color: colors.textDim },
  dim: { opacity: 0.4 },
  quiet: { ...typography.small, color: colors.textFaint },
  error: { ...typography.small, color: colors.error },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  input: {
    flex: 1,
    ...typography.small,
    fontSize: 15,
    color: colors.textBright,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
})
