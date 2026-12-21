import { useRef, useState } from '@lynx-js/react'
import { Input } from '@lynx-js/lynx-ui'
import { useTheme } from './theme.js'
import type { BridgeClient } from '../data/index.js'

interface PromptProps {
  client: BridgeClient
  threadId: string
  args: string
  name: string
  onAnswered: () => void
}

interface Request {
  promptId: string
  description?: string
  command?: string
  question?: string
  choices?: string[]
  execution_generation?: number
}

export function AgentPrompt({ client, threadId, args, name, onAnswered }: PromptProps) {
  const { colors } = useTheme()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const answer = useRef('')
  let request: Request
  try { request = JSON.parse(args) } catch { return <text>Unreadable request</text> }
  if (!request?.promptId) return <text>Missing request ID</text>
  const approval = name === 'hermes_prompt_approval'
  const listed = Array.isArray(request.choices) ? request.choices.filter(v => typeof v === 'string') : []
  const choices = listed.length ? listed : approval ? ['once', 'deny'] : []
  const submit = async (value: string) => {
    if (busy || busyRef.current || !value.trim()) return
    busyRef.current = true
    setBusy(true)
    try {
      const result = await client.answerPrompt(threadId, approval ? 'approval' : 'clarify', request.promptId, value, request.execution_generation)
      if ((result as { ok?: boolean })?.ok === false) throw new Error('The bridge did not accept this answer.')
      onAnswered()
    } catch (failure) {
      setError(String(failure))
      busyRef.current = false
      setBusy(false)
    }
  }
  const labels: Record<string, string> = { once: 'Allow once', always: 'Always allow', deny: 'Deny' }
  const action = { color: colors.blue, fontSize: '15px', lineHeight: '46px' }
  return <view>
    <text style={{ color: colors.bright, fontSize: '15px' }}>{request.question || request.description || 'Permission requested'}</text>
    {request.command ? <text style={{ color: colors.text, fontFamily: 'monospace', fontSize: '13px' }}>{request.command}</text> : null}
    {choices.map(choice => <text key={choice} style={action} bindtap={() => void submit(choice)}>{approval ? labels[choice] ?? choice : choice}</text>)}
    {!approval ? <>
      <Input placeholder="Your answer" onInput={(value: string) => { answer.current = value }} style={{ color: colors.bright, height: '46px' }} />
      <text style={action} bindtap={() => void submit(answer.current)}>Answer</text>
    </> : null}
    {error ? <text style={{ color: colors.error }}>{error}</text> : null}
  </view>
}
