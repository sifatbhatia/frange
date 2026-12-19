import { useEffect, useRef, useState } from 'react'
import type { BridgeClient } from './api.js'
import type { FusionPair } from './api.js'
import { capabilities, reasoningChoices, reasoningLabel } from '../../lynx/src/model/model-choice.js'

interface ModelChoice { model: string; provider: string }

interface Challenge {
  message: string
  token: string
  retry: () => Promise<void>
}

type Pane =
  | { kind: 'models' }
  | { kind: 'fusion-lead' }
  | { kind: 'fusion-sidekick'; lead: ModelChoice }

/** Model picker + explicit confirmation dialogs. Nothing optimistic: the parent is told only
 *  after the bridge client has verified the readback itself. Fusion is configured in two
 *  explicit steps — lead, then sidekick — and turned off through the same verified path. */
export function ModelMenu({ client, threadId, onChanged, onClose }: {
  client: BridgeClient
  threadId: string
  onChanged: (model: string) => void
  onClose: () => void
}) {
  const [groups, setGroups] = useState<Record<string, string[]>>({})
  const [query, setQuery] = useState('')
  const [pane, setPane] = useState<Pane>({ kind: 'models' })
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [effort, setEffort] = useState('')
  const [levels, setLevels] = useState<string[]>([])
  const [loaded, setLoaded] = useState(false)
  const request = useRef(0)
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const flying = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    setChallenge(null)
  }, [threadId])

  const load = async (refresh: boolean) => {
    const ticket = ++request.current
    if (refresh) setRefreshing(true)
    setError('')
    try {
      const catalog = await client.models(threadId, refresh)
      if (!mounted.current || ticket !== request.current) return
      const map: Record<string, string[]> = {}
      for (const provider of catalog.providers ?? []) {
        const name = provider.slug ?? provider.name ?? 'other'
        map[name] = (provider.models ?? []).map(String)
      }
      setGroups(map)
      const owner = catalog.providers?.find(p => catalog.provider ? p.slug === catalog.provider : p.is_current)
      const caps = capabilities(owner?.capabilities, catalog.model || '')
      setLevels(caps?.reasoning || caps?.reasoning_efforts?.length ? reasoningChoices(caps) : [])
      setEffort(catalog.reasoning_effort || '')
      setLoaded(true)
    } catch (failure) {
      if (mounted.current && ticket === request.current) setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (mounted.current && ticket === request.current) setRefreshing(false)
    }
  }

  useEffect(() => {
    mounted.current = true
    void load(false)
    return () => { mounted.current = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, threadId])

  const guard = async (action: () => Promise<void>) => {
    if (flying.current) return
    flying.current = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      flying.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const applyModel = (choice: ModelChoice, confirm?: string) => guard(async () => {
    const result = await client.setModel(threadId, choice.model, choice.provider, undefined, confirm)
    if (!mounted.current) return
    if (result?.status === 'confirmation_required' || result?.confirm_required) {
      // The retry resubmits the exact original choice with the token — never anything else.
      if (confirm) throw new Error('Hermes asked for confirmation again after being answered. Model not changed.')
      if (!result.confirm) throw new Error('Hermes asked for confirmation without a token. Model not changed.')
      setChallenge({
        message: result.confirm_message ?? 'Hermes asks you to confirm this change.',
        token: result.confirm,
        retry: () => applyModel(choice, result.confirm as string),
      })
      return
    }
    onChanged(result.info?.model ?? choice.model)
    onClose()
  })

  const applyFusion = (pair: FusionPair | null, confirm?: string) => guard(async () => {
    const result = await client.setFusion(threadId, pair, confirm)
    if (!mounted.current) return
    if (result?.status === 'confirmation_required' || result?.confirm_required) {
      if (confirm) throw new Error('Hermes asked for confirmation again after being answered. Fusion not changed.')
      if (!result.confirm) throw new Error('Hermes asked for confirmation without a token. Fusion not changed.')
      setChallenge({
        message: result.confirm_message ?? 'Hermes asks you to confirm this change.',
        token: result.confirm,
        retry: () => applyFusion(pair, result.confirm as string),
      })
      return
    }
    // The client only reaches here after a verified live readback — active means active.
    if (pair) {
      onChanged(result.info?.model ?? pair.lead.model)
      setNotice('')
      onClose()
    } else {
      onChanged(result.info?.model ?? '')
      onClose()
    }
  })

  const filtered = (() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return groups
    const out: Record<string, string[]> = {}
    for (const [provider, models] of Object.entries(groups)) {
      const providerHit = provider.toLowerCase().includes(needle)
      const matching = models.filter(model => providerHit || model.toLowerCase().includes(needle))
      if (matching.length) out[provider] = matching
    }
    return out
  })()

  const picking = pane.kind !== 'models'
  const pickModel = (model: string, provider: string) => {
    if (pane.kind === 'fusion-lead') {
      setPane({ kind: 'fusion-sidekick', lead: { model, provider } })
    } else if (pane.kind === 'fusion-sidekick') {
      const sidekick = { model, provider }
      const pair: FusionPair = { lead: { model: pane.lead.model, provider: pane.lead.provider }, sidekick }
      setPane({ kind: 'models' })
      void applyFusion(pair)
    } else {
      void applyModel({ model, provider })
    }
  }

  const heading = pane.kind === 'fusion-lead' ? 'Fusion — choose the lead'
    : pane.kind === 'fusion-sidekick' ? 'Fusion — choose the sidekick'
    : 'Model for this conversation'

  return (
    <div className="model-overlay" role="presentation" onClick={event => { if (event.target === event.currentTarget) onClose() }}>
      {challenge ? (
        <div className="confirm-dialog" role="alertdialog" aria-label="Confirm model change"
          onKeyDown={event => { if (event.key === 'Escape') setChallenge(null) }}>
          <p>{challenge.message}</p>
          {error ? <p className="error-text" role="alert">{error}</p> : null}
          <div className="confirm-actions">
            <button autoFocus onClick={() => setChallenge(null)}>Cancel</button>
            <button className="primary" disabled={busy}
              onClick={() => { const retry = challenge.retry; setChallenge(null); void retry() }}>Confirm switch</button>
          </div>
        </div>
      ) : (
        <div className="model-dialog" role="dialog" aria-label="Choose model"
          onKeyDown={event => {
            if (event.key === 'Escape') {
              if (pane.kind !== 'models') setPane({ kind: 'models' })
              else onClose()
            }
          }}>
          <h2>{heading}</h2>
          {!picking && !!levels.length && <label className="reasoning-setting">Reasoning
            <select disabled={busy || refreshing} value={effort} onChange={event => {
              const next = event.target.value
              void guard(async () => {
                const result = await client.setReasoning(threadId, next || undefined)
                if (result.error || result.ok === false) throw new Error(result.error || 'Reasoning change failed.')
                const verified = await client.models(threadId, true)
                setEffort(verified.reasoning_effort || '')
                if ((verified.reasoning_effort || '') !== next) throw new Error('Hermes did not confirm that reasoning level.')
              })
            }}>
              {['', ...levels].map(level => <option key={level} value={level}>{reasoningLabel(level)}</option>)}
            </select>
          </label>}
          {pane.kind === 'fusion-sidekick' ? <p className="notice">Lead · {pane.lead.model}</p> : null}
          {error ? <p className="error-text" role="alert">{error}</p> : null}
          {notice ? <p className="notice" role="status">{notice}</p> : null}
          {busy ? <p className="notice">Verifying…</p> : null}
          <div className="model-toolbar">
            <input
              type="search"
              aria-label="Search models"
              placeholder="Search models"
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
            <button type="button" disabled={refreshing || busy} onClick={() => void load(true)}>
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          <div className="model-list">
            {Object.entries(filtered).map(([provider, models]) => (
              <div key={provider}>
                <div className="model-group">{provider} · {models.length}</div>
                {models.map(model => (
                  <button key={`${provider}/${model}`} className="model-row" disabled={busy}
                    onClick={() => pickModel(model, provider)}>{model}</button>
                ))}
              </div>
            ))}
            {!Object.keys(groups).length && !error ? <p className="notice">{loaded ? 'No models available.' : 'Loading…'}</p> : null}
            {!!Object.keys(groups).length && !Object.keys(filtered).length ? <p className="notice">No models match.</p> : null}
          </div>
          <div className="model-footer">
            {picking ? (
              <button type="button" onClick={() => setPane({ kind: 'models' })}>Back</button>
            ) : (
              <>
                <button type="button" disabled={busy} onClick={() => setPane({ kind: 'fusion-lead' })}>Configure Fusion</button>
                <button type="button" disabled={busy} onClick={() => void applyFusion(null)}>Turn off Fusion</button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
