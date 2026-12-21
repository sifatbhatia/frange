import { useRef, useState } from 'react'
import type { BridgeClient } from './api.js'

interface PromptRequest {
  promptId?: string
  prompt_id?: string
  description?: string
  command?: string
  question?: string
  choices?: string[]
  execution_generation?: number
}

const LABELS: Record<string, string> = { once: 'Allow once', always: 'Always allow', deny: 'Deny' }

/** One canonical approval/clarify prompt with explicit actions — answers go only through answerPrompt. */
export function PromptCard({ client, threadId, kind, args, generation, onAnswered }: {
  client: BridgeClient
  threadId: string
  kind: 'approval' | 'clarify'
  args: string
  generation?: number
  onAnswered: () => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const flying = useRef(false)
  const answer = useRef('')

  let request: PromptRequest
  try { request = JSON.parse(args) } catch { return <p className="notice">Unreadable request</p> }
  const promptId = request.promptId ?? request.prompt_id
  if (!promptId) return <p className="notice">Missing request ID</p>
  const listed = Array.isArray(request.choices) ? request.choices.filter(v => typeof v === 'string') : []
  const choices = listed.length ? listed : kind === 'approval' ? ['once', 'deny'] : []

  const submit = async (value: string) => {
    if (busy || flying.current || !value.trim()) return
    flying.current = true
    setBusy(true)
    setError('')
    try {
      const result = await client.answerPrompt(threadId, kind, promptId, value, generation ?? request.execution_generation) as { ok?: boolean }
      if (result?.ok === false) throw new Error('The bridge did not accept this answer.')
      onAnswered()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      flying.current = false
      setBusy(false)
    }
  }

  return (
    <div className="prompt-card">
      <p>{request.question || request.description || 'Permission requested'}</p>
      {request.command ? <code className="cmd">{request.command}</code> : null}
      <div className="prompt-actions">
        {choices.map((choice, index) => (
          <button key={choice} className={index === 0 && kind === 'approval' ? 'primary' : ''}
            disabled={busy} onClick={() => void submit(choice)}>
            {kind === 'approval' ? LABELS[choice] ?? choice : choice}
          </button>
        ))}
        {kind === 'clarify' ? <>
          <input placeholder="Your answer" aria-label="Your answer" onChange={event => { answer.current = event.target.value }}
            onKeyDown={event => { if (event.key === 'Enter') void submit(answer.current) }} />
          <button className="primary" disabled={busy} onClick={() => void submit(answer.current)}>Answer</button>
        </> : null}
      </div>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
    </div>
  )
}
