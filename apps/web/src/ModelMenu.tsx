import { useEffect, useMemo, useRef, useState } from 'react'
import type { BridgeClient, Catalog, FusionPair } from './api.js'
import { capabilities, reasoningChoices, reasoningLabel } from '../../lynx/src/model/model-choice.js'
import { Dialog, Dropdown, Icon } from './Controls.js'

interface ModelChoice { model: string; provider: string; effort?: string }

const casing: Record<string, string> = { gpt: 'GPT', openai: 'OpenAI', deepseek: 'DeepSeek', glm: 'GLM', nvidia: 'NVIDIA' }
export function modelName(id: string) {
  const parts = id.split('/').at(-1)!.split(/[-_: ]+/).filter(Boolean)
  while (parts.length > 1 && /^\d{4,}$/.test(parts.at(-1)!)) parts.pop()
  return parts.map(word => casing[word.toLowerCase()] ?? word[0].toUpperCase() + word.slice(1)).join(' ')
}

interface Challenge {
  message: string
  retry: () => Promise<void>
}

type Pane =
  | { kind: 'models' }
  | { kind: 'fusion-lead' }
  | { kind: 'fusion-sidekick'; lead: ModelChoice }

/** Model picker + explicit confirmation dialogs. Nothing optimistic: the parent is told only
 *  after the bridge client has verified the readback itself. Fusion is configured in two
 *  explicit steps — lead, then sidekick — and turned off through the same verified path. */
export function ModelMenu({ client, threadId, agent, fusionActive, cache, onChanged, onClose }: {
  client: BridgeClient
  agent: string
  threadId: string
  fusionActive: boolean
  cache: React.RefObject<Catalog | undefined>
  onChanged: (model: string, fusion: boolean) => void
  onClose: () => void
}) {
  // Only reuse the rows for this mounted conversation. Selection and effort
  // are always read from a fresh response, not inferred from cached options.
  const [catalog, setCatalog] = useState<Catalog>(() => agent ? {} : cache.current ?? {})
  const [query, setQuery] = useState('')
  const [pane, setPane] = useState<Pane>({ kind: 'models' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const request = useRef(0)
  const [candidate, setCandidate] = useState<(ModelChoice & { levels: string[] }) | null>(null)
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const flying = useRef(false)
  const mounted = useRef(true)
  const owner = catalog.providers?.find(p => catalog.provider ? p.slug === catalog.provider : p.is_current)
  const caps = capabilities(owner?.capabilities, catalog.model || '')
  const levels = !agent && (caps?.reasoning || caps?.reasoning_efforts?.length) ? reasoningChoices(caps) : []

  const load = async (refresh: boolean) => {
    const ticket = ++request.current
    if (refresh) setRefreshing(true)
    setError('')
    try {
      const catalog = await client.models(threadId, refresh)
      if (!mounted.current || ticket !== request.current) return
      cache.current = catalog
      setCatalog(catalog)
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
    const result = await client.setModel(threadId, choice.model, agent ? undefined : choice.provider, choice.effort, confirm)
    if (!mounted.current) return
    if (result?.status === 'confirmation_required' || result?.confirm_required) {
      // The retry resubmits the exact original choice with the token — never anything else.
      if (confirm) throw new Error('Hermes asked for confirmation again after being answered. Model not changed.')
      if (!result.confirm) throw new Error('Hermes asked for confirmation without a token. Model not changed.')
      setChallenge({
        message: result.confirm_message ?? 'Hermes asks you to confirm this change.',
        retry: () => applyModel(choice, result.confirm as string),
      })
      return
    }
    cache.current = { ...catalog, ...result.info }
    onChanged(result.info?.model ?? choice.model, !!result.info?.fusion_routing)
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
        retry: () => applyFusion(pair, result.confirm as string),
      })
      return
    }
    // The client only reaches here after a verified live readback — active means active.
    cache.current = { ...catalog, ...result.info }
    onChanged(result.info?.model ?? pair?.lead.model ?? '', !!pair)
    onClose()
  })

  const rows = useMemo(() => agent ? (catalog.agentModels ?? []).map(({ value, name }) => ({
    model: value, provider: '', label: name, detail: name === value ? agent : value,
    active: value === catalog.model, search: `${value} ${name}`.toLowerCase(),
  })) : (catalog.providers ?? []).flatMap(group => {
    const provider = group.slug ?? group.name ?? 'other'
    const name = group.name || modelName(provider)
    const labels = new Set<string>()
    const duplicates = new Set<string>()
    const models = [...new Set(group.models)].map(model => {
      const supplied = group.names?.[model]
      const label = supplied && supplied !== model ? supplied : modelName(model)
      if (labels.has(label)) duplicates.add(label)
      labels.add(label)
      const active = model === catalog.model && (catalog.provider ? provider === catalog.provider : group.is_current)
      return { model, provider, label, active, search: `${name} ${provider} ${model} ${label}`.toLowerCase() }
    })
    return models.map(row => ({ ...row, detail: duplicates.has(row.label) ? `${name} · ${row.model}` : name }))
  }).sort((a, b) => Number(!!b.active) - Number(!!a.active)), [catalog, agent])
  const needle = query.trim().toLowerCase()
  const filtered = needle ? rows.filter(row => row.search.includes(needle)) : rows
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!challenge) search.current?.focus()
  }, [pane.kind, challenge])
  useEffect(() => { if (list.current) list.current.scrollTop = 0 }, [needle, pane.kind])

  const picking = pane.kind !== 'models'
  const pickModel = (model: string, provider: string) => {
    if (pane.kind === 'fusion-lead') {
      setQuery('')
      setPane({ kind: 'fusion-sidekick', lead: { model, provider } })
    } else if (pane.kind === 'fusion-sidekick') {
      const sidekick = { model, provider }
      const pair: FusionPair = { lead: { model: pane.lead.model, provider: pane.lead.provider }, sidekick }
      setPane({ kind: 'models' })
      void applyFusion(pair)
    } else {
      const target = catalog.providers?.find(p => (p.slug ?? p.name ?? 'other') === provider)
      const choices = agent ? [] : reasoningChoices(capabilities(target?.capabilities, model))
      if (choices.length) setCandidate({ model, provider, levels: choices })
      else void applyModel({ model, provider })
    }
  }

  const heading = pane.kind === 'fusion-lead' ? 'Fusion — choose the lead'
    : pane.kind === 'fusion-sidekick' ? 'Fusion — choose the sidekick'
    : agent ? `${agent} models` : 'Choose a model'

  if (challenge) return <Dialog key="confirm" title="Confirm model change" className="confirm-dialog" alert busy={busy} close={() => setChallenge(null)}>
    <p>{challenge.message}</p>
    <div className="confirm-actions">
      <button autoFocus onClick={() => setChallenge(null)}>Cancel</button>
      <button className="primary" disabled={busy}
        onClick={() => { setChallenge(null); void challenge.retry() }}>Confirm switch</button>
    </div>
  </Dialog>

  if (candidate) return <Dialog key="effort" className="model-dialog" title="Reasoning effort" busy={busy} close={() => setCandidate(null)}>
    <p>{modelName(candidate.model)}</p>
    {error && <p role="alert">{error}</p>}
    <div className="model-list">
      <button className="model-row" disabled={busy} onClick={() => void applyModel(candidate)}>Keep current setting</button>
      {candidate.levels.map(effort => <button key={effort} className="model-row" disabled={busy}
        onClick={() => void applyModel({ ...candidate, effort })}>{reasoningLabel(effort)}</button>)}
    </div>
  </Dialog>

  return <Dialog key="models" className={agent ? 'model-dialog agent-models' : 'model-dialog'} title={heading} busy={busy} close={onClose}>
    <div className="model-toolbar">
      <label className="search-box"><Icon name="search" size={16} />
        <input ref={search} type="search" aria-label="Search models" placeholder={agent ? 'Search agent models' : 'Search models or providers'}
          value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || busy) return
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              list.current?.querySelector('button')?.focus()
            } else if (event.key === 'Enter' && !event.repeat && filtered.length === 1 && needle) {
              event.preventDefault()
              pickModel(filtered[0].model, filtered[0].provider)
            }
          }} />
      </label>
      <div className="model-meta">
        <span role="status">{busy ? 'Verifying…' : !loaded && !rows.length && !error ? 'Loading…' :
          `${filtered.length} model${filtered.length === 1 ? '' : 's'}`}</span>
        <button className="quiet" type="button" disabled={refreshing || busy} onClick={() => void load(true)}>
          <Icon name="refresh" size={15} />{refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
    </div>
    {picking && <p className="fusion-line">Fusion sends your request and recent context to OpenRouter to choose a model.</p>}
    {pane.kind === 'fusion-sidekick' && <p className="fusion-line">Lead · {modelName(pane.lead.model)}</p>}
    {error && <p className="error-text" role="alert">{error}</p>}
    <div className="model-list" ref={list} onKeyDown={event => {
      if (!(event.target instanceof HTMLButtonElement)) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        const next = event.target.nextElementSibling
        if (next instanceof HTMLButtonElement) next.focus()
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        const previous = event.target.previousElementSibling
        if (previous instanceof HTMLButtonElement) previous.focus()
        else search.current?.focus()
      }
    }}>
      {filtered.map(({ provider, model, label, detail, active }) => (
        <button key={`${provider}/${model}`} title={model} className="model-row" disabled={busy} aria-current={loaded && active || undefined}
          onClick={() => pickModel(model, provider)}>
          <span>{label}<small>{detail}</small></span>{loaded && active && <Icon name="check" size={16} />}
        </button>
      ))}
      {loaded && !error && !filtered.length && <p className="notice">{rows.length ? 'No models match.' :
        agent ? 'This agent or bridge does not offer a model picker.' : 'No models available.'}</p>}
    </div>
    {!picking && !!levels.length && <label className="reasoning-setting">Reasoning
      <Dropdown disabled={!loaded || busy || refreshing} value={loaded ? catalog.reasoning_effort || '' : ''} onChange={event => {
        const next = event.target.value
        void guard(async () => {
          const result = await client.setReasoning(threadId, next || undefined)
          if (result.error || result.ok === false) throw new Error(result.error || 'Reasoning change failed.')
          const verified = await client.models(threadId, true)
          if (!mounted.current) return
          setCatalog(verified)
          cache.current = verified
          if ((verified.reasoning_effort || '') !== next) throw new Error('Hermes did not confirm that reasoning level.')
        })
      }}>
        {['', ...levels].map(level => <option key={level} value={level}>{reasoningLabel(level)}</option>)}
      </Dropdown>
    </label>}
    {!agent && <div className="model-footer">
      {picking ? (
        <button className="quiet" type="button" onClick={() => { setQuery(''); setPane({ kind: 'models' }) }}>Back to models</button>
      ) : (
        <>
          <button className="quiet" type="button" disabled={busy} onClick={() => { setQuery(''); setPane({ kind: 'fusion-lead' }) }}>
            <Icon name="fusion" size={15} />Configure Fusion</button>
          {(loaded ? catalog.fusion_routing ?? fusionActive : fusionActive) && <button className="quiet" type="button" disabled={busy} onClick={() => void applyFusion(null)}>Turn off Fusion</button>}
        </>
      )}
    </div>}
  </Dialog>
}
