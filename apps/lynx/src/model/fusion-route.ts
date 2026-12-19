/**
 * Fusion routing receipts. A `hermes.fusion.route` CUSTOM event records which
 * side of the pair Fusion *picked* for a turn — it is not proof of what actually
 * executed, so every label here says "picked" and never overwrites model state.
 */
export interface FusionTurn {
  route: 'lead' | 'sidekick'
  model: string
  provider?: string
  reason?: string
}

export function readFusionRoute(value: unknown): FusionTurn | null {
  if (!value || typeof value !== 'object') return null
  const event = value as Record<string, unknown>
  const route = event.route
  if (route !== 'lead' && route !== 'sidekick') return null
  const model = typeof event.model === 'string' ? event.model.trim() : ''
  if (!model) return null
  const provider = typeof event.provider === 'string' && event.provider.trim() ? event.provider.trim() : undefined
  const reason = typeof event.reason === 'string' && event.reason.trim() ? event.reason.trim() : undefined
  return { route, model, ...(provider ? { provider } : {}), ...(reason ? { reason } : {}) }
}

/** One quiet line; the exact model id is preserved in full. */
export function fusionCaption(turn: FusionTurn): string {
  return `Fusion picked · ${turn.route} · ${turn.model}`
}

const explanations: Record<string, string> = {
  unavailable: 'Routing detail was unavailable for this turn, so the pick could not be explained.',
  private: 'Classification was skipped for this private conversation; a stored fallback made the pick.',
  uncertain: 'The router was not confident enough to explain the pick, so it fell back rather than guess.',
  context: 'The routing context was unavailable, so a stored fallback made the pick.',
}

export function fusionDetail(turn: FusionTurn): string {
  const lines: string[] = []
  if (turn.provider) lines.push(`Provider · ${turn.provider}`)
  if (turn.reason) lines.push(explanations[turn.reason] ?? turn.reason)
  lines.push('The pick is what Fusion selected, not proof of what executed.')
  return lines.join('\n')
}

export interface FusionConfirmation {
  route: 'lead' | 'sidekick'
  model: string
  provider: string
  confirm: string
  /** The gateway's own full warning text — displayed verbatim, never paraphrased. */
  warning: string
}

/**
 * A run-time Fusion challenge worth answering: a valid pick with a nonblank
 * provider, a confirmation token and the gateway's warning message. Anything
 * incomplete is not a confirmation at all.
 */
export function readFusionConfirmation(value: unknown): FusionConfirmation | null {
  const turn = readFusionRoute(value)
  if (!turn || !turn.provider || !value || typeof value !== 'object') return null
  const event = value as Record<string, unknown>
  const confirm = typeof event.confirm === 'string' && event.confirm.trim() ? event.confirm : undefined
  const warning = typeof event.confirm_message === 'string' && event.confirm_message.trim() ? event.confirm_message.trim() : undefined
  if (!confirm || !warning) return null
  return { route: turn.route, model: turn.model, provider: turn.provider, confirm, warning }
}
