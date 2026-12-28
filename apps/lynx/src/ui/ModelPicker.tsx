import { useEffect, useMemo, useRef, useState } from '@lynx-js/react'
import { Input } from '@lynx-js/lynx-ui'
import type { BridgeClient, Catalog, FusionPair, FusionStatus, ModelInfo, ModelRoute } from '../data/index.js'
import { baseId, budgetLabel, capabilities, reasoningChoices, reasoningLabel, rows, window as contextWindow } from '../model/model-choice.js'
import { useTheme } from './theme.js'

interface CatalogState {
  id: string
  catalog?: Catalog
  loading: boolean
  error?: string
}

// Keep the catalog with the open thread, not with the lifetime of the picker.
export function useModelCatalog(client: BridgeClient | null, id: string | null) {
  const [state, setState] = useState<CatalogState>({ id: '', loading: false })
  const [revision, setRevision] = useState(0)
  const refresh = useRef(false)
  useEffect(() => {
    if (!client || id === null) return
    let live = true
    const force = refresh.current
    refresh.current = false
    setState(old => ({ id, loading: true, catalog: force && old.id === id ? old.catalog : undefined }))
    client.models(id, force).then(catalog => {
      if (live) setState({ id, catalog, loading: false })
    }).catch(error => {
      if (live) setState(old => ({ ...old, loading: false, error: String(error) }))
    })
    return () => { live = false }
  }, [client, id, revision])
  return { ...state, catalog: state.id === id ? state.catalog : undefined,
    reload: () => { if (!state.loading) { refresh.current = true; setRevision(v => v + 1) } } }
}

interface PickerProps {
  agent?: boolean
  client: BridgeClient
  threadId: string
  options: ReturnType<typeof useModelCatalog>
  current: ModelInfo
  onUpdate: (info: ModelInfo) => void
  close: () => void
  back?: string
  running: boolean
  /** Last route Fusion picked this session — a receipt, never proof of execution. */
  routeCaption?: string
}

function display(id: string) {
  return id.split('/').pop()!.replace(/^gpt-/i, 'GPT-').replace(/^glm-/i, 'GLM-').replace(/_/g, ' ')
}

export function ModelPicker({ client, threadId, options, current, onUpdate, close, back, running, routeCaption, agent }: PickerProps) {
  const { colors: c } = useTheme()
  const [query, setQuery] = useState('')
  const [panel, setPanel] = useState<'models' | 'effort' | 'thinking' | 'fusion' | 'lead' | 'sidekick'>('models')
  const [lead, setLead] = useState<ModelRoute>()
  const [fusion, setFusion] = useState<FusionStatus>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [candidate, setCandidate] = useState<{ id: string; provider?: string; levels: string[] }>()
  const [folds, setFolds] = useState<Record<string, boolean>>({})
  const [pending, setPending] = useState<{
    message: string; confirm: string; label: string
    model?: string; provider?: string; effort?: string; fusion?: FusionPair | null; next: ModelInfo
  } | null>(null)
  const backToken = useRef(back)
  const locked = useRef(false)
  const resubmitting = useRef(false)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  const selectingPair = panel === 'lead' || panel === 'sidekick'
  const active = agent ? options.catalog?.model ?? '' : current.model || options.catalog?.model || ''
  const agentChoices = options.catalog?.agentModels ?? []
  const providers = useMemo(() => {
    const built = (agent ? [] : options.catalog?.providers ?? []).map(p => {
      const models = p.models ?? []
      return { ...p, choices: rows(models).map(row => ({
        ...row, title: p.names?.[row.baseId] || display(row.baseId),
        id: models.includes(row.baseId) ? row.baseId : row.extendedId!,
      })) }
    }).filter(p => p.choices.length)
    // Rare collisions between display names across providers would be indistinguishable
    // rows; qualify exactly those with their provider and leave every other label alone.
    const counts = new Map<string, number>()
    for (const p of built) for (const choice of p.choices) counts.set(choice.title, (counts.get(choice.title) ?? 0) + 1)
    return built.map(p => ({
      ...p, choices: p.choices.map(choice => (counts.get(choice.title) ?? 0) > 1
        ? { ...choice, title: `${choice.title} · ${p.name || p.slug || 'provider'}` } : choice),
    }))
  }, [options.catalog, agent])
  const owner = providers.find(p => p.slug && p.slug === (current.provider || options.catalog?.provider))
    ?? providers.find(p => p.is_current) ?? providers.find(p => p.choices.some(r => r.baseId === baseId(active)))
  const selected = owner?.choices.find(row => row.baseId === baseId(active))
  const caps = capabilities(owner?.capabilities, active)
  const levels = reasoningChoices(caps)
  const search = query.trim().toLowerCase()
  const filtered = agentChoices.filter(item => `${item.name} ${item.value}`.toLowerCase().includes(search))
  const groups = providers.map(p => ({
    provider: p, choices: p.choices.filter(row => !search ||
      `${row.title} ${row.id} ${p.name || ''} ${p.slug || ''}`.toLowerCase().includes(search)),
  })).filter(group => group.choices.length).sort((a, b) => Number(b.provider === owner) - Number(a.provider === owner))
  const exit = () => {
    if (locked.current) return
    setPending(null)
    if (panel === 'models') close()
    else { setQuery(''); setPanel(selectingPair ? 'fusion' : 'models'); setError('') }
  }
  useEffect(() => {
    if (back && back !== backToken.current) { backToken.current = back; exit() }
  }, [back])
  useEffect(() => {
    if (panel !== 'fusion' || fusion) return
    let live = true
    client.fusionStatus().then(value => { if (live) setFusion(value) })
      .catch(() => { if (live) setError('Could not check Fusion. Go back and retry.') })
    return () => { live = false }
  }, [panel, client])

  const apply = async (label: string, change: () => ReturnType<BridgeClient['setModel']>, next: ModelInfo,
    meta?: { model?: string; provider?: string; effort?: string; fusion?: FusionPair | null }) => {
    if (locked.current || running) return
    // Any fresh selection abandons a pending confirmation; only the explicit Confirm
    // tap resubmits, and it is the single path that keeps the pending state alive.
    const resubmit = resubmitting.current
    resubmitting.current = false
    if (!resubmit) setPending(null)
    locked.current = true
    setBusy(label)
    setError('')
    try {
      const result = await change()
      if (!mounted.current) return
      if (result?.error || result?.ok === false) throw new Error(result.error || 'The bridge declined this change.')
      if (result?.status === 'confirmation_required' || result?.confirm_required) {
        // Fail closed when the bridge asks for confirmation without a token to echo back,
        // and never treat an unanswered challenge as a success.
        if (resubmit) throw new Error('The gateway repeated the confirmation request.')
        if (!result.confirm || !meta) {
          setError('The bridge asked for confirmation without a token. Nothing changed.')
          setBusy('')
          return
        }
        setPending({
          message: result.confirm_message || 'Hermes needs confirmation before switching this model.',
          confirm: result.confirm, label, next, ...meta,
        })
        setBusy('')
        return
      }
      onUpdate({ ...current, ...next, ...result?.info })
      close()
    } catch (failure) {
      if (!mounted.current) return
      setError(failure instanceof Error && failure.message ? failure.message : String(failure))
      setBusy('')
    } finally { locked.current = false }
  }
  const confirmPending = () => {
    if (!pending || locked.current || running) return
    const { label, next, confirm } = pending
    resubmitting.current = true
    // Only the explicit Confirm tap resubmits, echoing the original change with the
    // bridge's token — never a re-derived or default pair.
    if ('fusion' in pending) {
      const fusionPair = pending.fusion ?? null
      void apply(label, () => client.setFusion(threadId, fusionPair, confirm), next, { fusion: fusionPair })
      return
    }
    const { model, provider, effort } = pending
    if (!model) { setPending(null); setError('The pending change was incomplete. Nothing changed.'); return }
    void apply(label, () => client.setModel(threadId, model, provider, effort, confirm), next, { model, provider, effort })
  }
  const pair = (value: FusionPair | null) => apply('Fusion', () => client.setFusion(threadId, value),
    { ...value?.lead, fusion_routing: !!value }, { fusion: value })
  const choose = (model: string, provider?: string, effort?: string) => {
    if (selectingPair) {
      if (!provider) { setError('This model has no provider for Fusion.'); return }
      if (panel === 'lead') { setLead({ model, provider }); setQuery(''); setPanel('sidekick') }
      else if (lead) void pair({ lead, sidekick: { model, provider } })
      return
    }
    if (!agent && panel === 'models') {
      if (model === active && provider === owner?.slug && !current.fusion_routing) {
        setPanel('thinking')
        return
      }
      const target = providers.find(p => p.slug === provider)
      const choices = reasoningChoices(capabilities(target?.capabilities, model))
      if (choices.length) {
        setCandidate({ id: model, provider, levels: choices })
        setPanel('effort')
        return
      }
    }
    void apply(display(model), () => client.setModel(threadId, model, provider, effort),
      { model, provider, reasoning_effort: effort, fusion_routing: false }, { model, provider, effort })
  }
  const row = { display: 'flex', flexDirection: 'row', alignItems: 'center', width: '100%', gap: '10px', minHeight: '48px' } as const
  const title = { flexGrow: 1, flexShrink: 1, flexBasis: '0px', color: c.bright, fontSize: '15px', lineHeight: '21px' }
  const small = { color: c.dim, fontSize: '13px', lineHeight: '19px' }
  const action = { color: c.blue, fontSize: '14px', lineHeight: '44px' }
  const searchStyle = { color: c.bright, '-x-placeholder-color': c.dim, backgroundColor: c.raised, borderWidth: '1px', borderColor: c.border, borderRadius: '14px', paddingLeft: '14px', height: '46px', fontSize: '15px' }
  const heading = { color: c.dim, fontSize: '12px', fontWeight: '600', marginTop: '20px', marginBottom: '6px' } as const
  const panelTitle = { models: 'Choose model', effort: 'Reasoning effort', thinking: 'Thinking & context', fusion: 'Fusion routing', lead: 'Choose lead', sidekick: 'Choose sidekick' }[panel]
  const option = (label: string, value: string, tap: () => void) => <view key={label} style={{ ...row, flexShrink: 0, width: '100%' }} bindtap={tap}>
    <text style={title}>{label}</text><text style={small}>{value}</text><text style={action}>›</text>
  </view>
  return <view style={{ display: 'flex', flexDirection: 'column', position: 'absolute', left: '0px', right: '0px', top: '0px', bottom: '0px', zIndex: 100, backgroundColor: c.bg, paddingLeft: '20px', paddingRight: '20px' }} flatten={false} native-interaction-enabled={true}>
    <view style={{ ...row, minHeight: '62px', flexShrink: 0 }}>
      <text style={{ ...action, fontSize: '28px', width: '32px' }} bindtap={exit} accessibility-label="Back">‹</text>
      <text style={{ ...title, fontWeight: '600', fontSize: '19px', lineHeight: '25px' }}>{panelTitle}</text>
      {panel === 'models' ? <text style={action} bindtap={() => { setPending(null); options.reload() }}>{options.loading ? 'Loading…' : 'Refresh'}</text> : null}
    </view>
    {panel === 'models' || selectingPair ? <Input key={panel} placeholder={agent ? 'Search agent models' : 'Search models or providers'} onInput={setQuery}
      style={{ ...searchStyle, flexShrink: 0 }} /> : null}
    {pending ? <view style={{ flexShrink: 0, marginTop: '10px' }}>
      <text style={{ ...small, color: c.bright }}>{pending.message}</text>
      <view style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '20px' }}>
        <text style={{ ...action, lineHeight: '44px', minHeight: '44px', fontWeight: '600' }} bindtap={confirmPending}
          accessibility-element={true} accessibility-label="Confirm model switch">Confirm switch</text>
        <text style={{ ...action, lineHeight: '44px', minHeight: '44px', color: c.dim }} bindtap={() => setPending(null)}
          accessibility-element={true} accessibility-label="Cancel model switch">Cancel</text>
      </view>
    </view> : null}
    {running || busy || error || options.error ? <text style={{ ...small, flexShrink: 0, color: error || options.error ? c.error : c.dim, marginTop: '10px' }}>
      {running ? 'Wait for this reply to finish before switching models.' : busy ? `Applying ${busy}…` : error || options.error}
    </text> : null}
    <view style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, flexShrink: 1, flexBasis: '0px', minHeight: '0px', position: 'relative' }}>
      <scroll-view key={panel} flatten={false} scroll-orientation="vertical" scroll-bar-enable={true} style={{ position: 'absolute', top: '0px', bottom: '0px', left: '0px', right: '0px' }}>
        {!agent && panel === 'models' && !search ? <>
          <text style={heading}>THIS CONVERSATION</text>
          <view style={{ backgroundColor: c.raised, borderRadius: '16px', paddingLeft: '14px', paddingRight: '14px' }}>
            {option(selected?.title || display(active) || 'Current model', reasoningLabel(current.reasoning_effort), () => setPanel('thinking'))}
            <view style={{ height: '1px', backgroundColor: c.border }} />
            {option('Fusion routing', current.fusion_routing ? 'On' : 'Off', () => setPanel('fusion'))}
            {routeCaption ? <text style={{ ...small, paddingBottom: '12px' }}>{routeCaption}</text> : null}
          </view>
        </> : null}
        {agent ? <>
          {!filtered.length && !options.loading && !options.error ? <text style={small}>
            {agentChoices.length ? 'No matching models' : 'This agent or bridge does not offer a model picker.'}
          </text> : null}
          {filtered.map(({ name, value }) => <view key={value} style={row}
            bindtap={options.loading || options.error ? undefined : () => choose(value)}>
            <view style={{ flex: 1, paddingTop: '10px', paddingBottom: '10px' }}>
              <text style={{ fontSize: '16px', color: value === active ? c.blue : c.bright }}>{name}</text>
              {value !== name ? <text style={small}>{value}</text> : null}
            </view>
            {value === active ? <text style={action}>✓</text> : null}
          </view>)}
        </> : panel === 'effort' && candidate ? <>
          <text style={heading}>{display(candidate.id)}</text>
          {option('Keep current setting', '', () => choose(candidate.id, candidate.provider))}
          {candidate.levels.map(level => option(reasoningLabel(level), '', () => choose(candidate.id, candidate.provider, level)))}
        </> : panel === 'thinking' ? <>
          <text style={heading}>THINKING · {display(active)}</text>
          {levels.length ? ['', ...levels].map(level => option(reasoningLabel(level), level === (current.reasoning_effort || '') ? '✓' : '',
            () => void apply(reasoningLabel(level), () => client.setReasoning(threadId, level || undefined), { reasoning_effort: level })))
            : <text style={small}>This model has no thinking control.</text>}
          <text style={heading}>CONTEXT WINDOW</text>
          {[selected?.id || active, selected?.extendedId].filter((id, i, all) => id && all.indexOf(id) === i).map(id => {
            const size = contextWindow(capabilities(owner?.capabilities, id!))
            return option(id === selected?.extendedId ? 'Extended' : 'Standard', `${size ? budgetLabel(size) : 'Auto'}${active === id ? '  ✓' : ''}`,
              () => choose(id!, owner?.slug, current.reasoning_effort))
          })}
        </> : panel === 'fusion' ? <>
          <text style={heading}>ROUTING</text>
          <text style={small}>OpenRouter receives the request and recent chat context to choose between the lead and sidekick.</text>
          {current.fusion_routing ? option('Turn off Fusion', '', () => void pair(null)) : null}
          {fusion?.available ? <>
            {fusion.defaults ? option('Use Hermes pair', '', () => void pair(fusion.defaults!)) : null}
            {option('Choose two models', '', () => { setQuery(''); setPanel('lead') })}
          </> : <text style={small}>{fusion ? 'Add an OpenRouter key on the bridge to enable routing.' : error ? '' : 'Checking availability…'}</text>}
        </> : <>
          {!groups.length && !options.loading && !options.error ? <text style={heading}>{search ? 'No matching models' : 'No models available'}</text> : null}
          {groups.map(({ provider, choices }, index) => {
            const name = provider.name || provider.slug || 'Provider'
            const key = provider.slug || name
            const open = !!search || (folds[key] ?? index === 0)
            return <view key={key} style={{ display: 'flex', flexDirection: 'column', flexShrink: 0, width: '100%' }}>
              <view style={{ ...row, flexShrink: 0, marginTop: '8px' }} bindtap={() => setFolds({ ...folds, [key]: !open })}>
                <text style={{ ...title, color: c.dim, fontSize: '14px', fontWeight: '600' }}>{name}</text>
                <text style={small}>{choices.length}{search ? '' : open ? '   −' : '   +'}</text>
              </view>
              {open ? choices.map(choice => {
                const marked = !selectingPair && provider === owner && choice.baseId === baseId(active)
                const size = contextWindow(capabilities(provider.capabilities, choice.id))
                return <view key={choice.baseId} bindtap={() => choose(marked ? active : choice.id, provider.slug)}
                  style={{ ...row, flexShrink: 0, width: '100%', paddingLeft: '12px', paddingRight: '12px', borderRadius: '12px', backgroundColor: marked ? c.raised : 'transparent' }}>
                  <text style={{ ...title, color: marked ? c.blue : c.bright }}>{choice.title}</text>
                  {size ? <text style={small}>{budgetLabel(size)}</text> : null}
                  {marked ? <text style={action}>✓</text> : null}
                </view>
              }) : null}
            </view>
          })}
        </>}
        <view style={{ height: '72px', flexShrink: 0 }} />
      </scroll-view>
    </view>
  </view>
}
