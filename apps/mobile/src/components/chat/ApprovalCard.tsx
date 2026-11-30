/**
 * Interactive cards for hermes_approval / hermes_clarify inline tool calls.
 * Answers go through the bridge's generic RPC proxy: approval.respond /
 * clarify.respond — the payload pass-through carries session_id, request_id,
 * execution_generation and prompt_id, so the app never needs the thread mapping.
 */
import { useState } from 'react'
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native'
import { colors, spacing, typography, radii } from '../../lib/theme'
import { bridge } from '../../lib/bridge'
import { usePairing } from '../../lib/pairing-context'

interface ApprovalCardProps {
  kind: 'approval' | 'clarify'
  args: Record<string, any>
  /** Answered from another Hermes surface. */
  settled?: boolean
}

type AnswerState = 'open' | 'sending' | 'answered' | 'error'

const CHOICE_LABELS: Record<string, string> = {
  once: 'Allow once',
  session: 'Allow this session',
  always: 'Always allow',
  deny: 'Deny',
}

export function ApprovalCard({ kind, args, settled }: ApprovalCardProps) {
  const { pairing } = usePairing()
  const [state, setState] = useState<AnswerState>('open')
  const [answered, setAnswered] = useState<string | null>(null)
  const [clarifyText, setClarifyText] = useState('')

  if (settled && state !== 'answered') {
    return <Text style={{ ...typography.small, color: colors.textFaint }}>{kind === 'approval' ? 'approval handled elsewhere' : 'question answered elsewhere'}</Text>
  }

  if (kind === 'approval') return <ApprovalCardInner args={args} state={state} setState={setState} answered={answered} setAnswered={setAnswered} pairing={pairing} />
  return <ClarifyCardInner args={args} state={state} setState={setState} answered={answered} setAnswered={setAnswered} pairing={pairing} text={clarifyText} setText={setClarifyText} />
}

function ApprovalCardInner({ args, state, setState, answered, setAnswered, pairing }: any) {
  const command = args.command as string | undefined
  const description = args.description as string | undefined
  const risk = args.risk as string | undefined
  const toolName = args.tool_name as string | undefined
  const choices: string[] = Array.isArray(args.choices) && args.choices.length ? args.choices : ['once', 'deny']
  const ordered = ['once', 'session', 'always', 'deny'].filter(c => choices.includes(c))

  const respond = async (choice: string) => {
    if (!pairing) return
    setState('sending')
    try {
      await bridge.rpc(pairing, 'approval.respond', {
        session_id: args.session_id,
        choice,
        request_id: args.request_id ?? args.prompt_id ?? undefined,
        profile: null,
      })
      setAnswered(choice)
      setState('answered')
    } catch (e) {
      console.warn('approval.respond failed', e)
      setState('error')
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.shield}>⛨</Text>
        <Text style={styles.title}>approval needed{toolName ? ` — ${toolName}` : ''}</Text>
        {!!risk && <Text style={[styles.risk, risk === 'high' && styles.riskHigh]}>{risk}</Text>}
      </View>
      {!!description && <Text style={styles.description}>{description}</Text>}
      {!!command && (
        <View style={styles.commandBox}>
          <Text style={styles.command} numberOfLines={6}>{command}</Text>
        </View>
      )}
      {state === 'answered' ? (
        <Text style={styles.answered}>{answered === 'deny' ? 'denied' : CHOICE_LABELS[answered ?? ''] ?? answered}</Text>
      ) : (
        <View style={styles.buttonRow}>
          {ordered.map(choice => (
            <TouchableOpacity
              key={choice}
              style={[styles.button, choice === 'deny' ? styles.denyButton : styles.allowButton]}
              disabled={state === 'sending'}
              onPress={() => respond(choice)}
            >
              {state === 'sending' ? (
                <ActivityIndicator size="small" color={choice === 'deny' ? colors.error : colors.bg} />
              ) : (
                <Text style={[styles.buttonText, choice === 'deny' && styles.denyText]}>{CHOICE_LABELS[choice] ?? choice}</Text>
              )}
            </TouchableOpacity>
          ))}
        </View>
      )}
      {state === 'error' && <Text style={styles.error}>answer failed — the request may have expired</Text>}
    </View>
  )
}

function ClarifyCardInner({ args, state, setState, answered, setAnswered, pairing, text, setText }: any) {
  const questions: any[] = Array.isArray(args.questions) ? args.questions : []
  const [answers, setAnswers] = useState<Record<string, string>>({})

  const submit = async () => {
    if (!pairing) return
    setState('sending')
    try {
      // one answer per question; single-question flow uses the text field directly
      const first = questions[0]
      const answer = questions.length === 1 ? (answers[first.qid] ?? text) : JSON.stringify(answers)
      await bridge.rpc(pairing, 'clarify.respond', {
        session_id: args.session_id,
        execution_generation: args.execution_generation,
        prompt_id: args.prompt_id ?? args.request_id,
        answer,
      })
      setAnswered(answer)
      setState('answered')
    } catch (e) {
      console.warn('clarify.respond failed', e)
      setState('error')
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.shield}>?</Text>
        <Text style={styles.title}>the agent is asking</Text>
      </View>
      {questions.map((q: any) => (
        <View key={q.qid} style={{ gap: spacing.sm }}>
          <Text style={styles.description}>{q.question}</Text>
          {Array.isArray(q.choices) && q.choices.length > 0 && (
            <View style={styles.buttonRow}>
              {q.choices.map((c: string) => (
                <TouchableOpacity
                  key={c}
                  style={[styles.button, answers[q.qid] === c ? styles.allowButton : styles.chipButton]}
                  onPress={() => setAnswers(a => ({ ...a, [q.qid]: c }))}
                >
                  <Text style={[styles.buttonText, answers[q.qid] !== c && { color: colors.text }]}>{c}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>
      ))}
      {state === 'answered' ? (
        <Text style={styles.answered}>answered: {answered}</Text>
      ) : (
        <>
          {(questions.length === 0 || questions.some((q: any) => !q.choices?.length)) && (
            <TextInput
              style={styles.input}
              value={text}
              onChangeText={setText}
              placeholder="your answer…"
              placeholderTextColor={colors.textFaint}
              multiline
            />
          )}
          <View style={styles.buttonRow}>
            <TouchableOpacity style={[styles.button, styles.allowButton]} disabled={state === 'sending'} onPress={submit}>
              {state === 'sending' ? <ActivityIndicator size="small" color={colors.bg} /> : <Text style={styles.buttonText}>Send answer</Text>}
            </TouchableOpacity>
          </View>
        </>
      )}
      {state === 'error' && <Text style={styles.error}>answer failed — the request may have expired</Text>}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.bgRaised,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 4,
    padding: spacing.md,
    gap: spacing.sm,
    alignSelf: 'stretch',
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  shield: { color: colors.textDim, fontSize: 14 },
  title: { ...typography.heading, color: colors.text, flex: 1, fontSize: 14, fontWeight: '500' },
  risk: { ...typography.small, color: colors.warn, fontSize: 11 },
  riskHigh: { color: colors.error },
  description: { ...typography.body, color: colors.text, fontSize: 14 },
  commandBox: {
    backgroundColor: colors.bgRaised,
    borderRadius: radii.sm,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  command: { ...typography.mono, color: colors.textDim, fontSize: 12 },
  buttonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  button: {
    borderRadius: 4,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minWidth: 72,
    alignItems: 'center',
  },
  allowButton: { backgroundColor: colors.action },
  denyButton: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.error },
  chipButton: { backgroundColor: colors.bgOverlay, borderWidth: 1, borderColor: colors.border },
  buttonText: { color: colors.bg, fontWeight: '600', fontSize: 13 },
  denyText: { color: colors.error },
  answered: { ...typography.small, color: colors.ok },
  error: { ...typography.small, color: colors.error },
  input: {
    backgroundColor: colors.bgOverlay,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    color: colors.text,
    padding: spacing.sm,
    fontSize: 14,
    minHeight: 40,
  },
})
