import { useEffect, useRef, useState } from '@lynx-js/react'
import type { PrivateWorkspace, Provider, WorkspaceData, WorkspacePage } from '../data/workspace.js'
import { useTheme } from './theme.js'

interface Props {
  workspace: PrivateWorkspace
  page: WorkspacePage
  close: () => void
}

interface Action { title: string; run: () => Promise<void> }

function Entry({ title, detail, tap }: { title: string; detail?: string; tap?: () => void }) {
  const { colors } = useTheme()
  return <view bindtap={tap} accessibility-element={true} accessibility-label={[title, detail].filter(Boolean).join(', ')}
    style={{ paddingTop: '13px', paddingBottom: '13px', gap: '4px', borderBottomColor: colors.border, borderBottomWidth: '1px' }}>
    <text style={{ color: tap ? colors.blue : colors.bright, fontSize: '16px', lineHeight: '22px' }}>{title}</text>
    {detail ? <text style={{ color: colors.dim, fontSize: '14px', lineHeight: '20px' }}>{detail}</text> : null}
  </view>
}

export function PrivateSettings({ workspace, page, close }: Props) {
  const { colors } = useTheme()
  const [snapshot, setSnapshot] = useState<WorkspaceData>()
  const [selected, setSelected] = useState<Provider>()
  const [pending, setPending] = useState<Action>()
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const flight = useRef(false)
  useEffect(() => {
    let stale = false
    setBusy(true)
    setSnapshot(undefined)
    setSelected(undefined)
    setError('')
    void workspace.load(page, revision > 0).then(data => {
      if (!stale) setSnapshot(data)
    }, () => {
      if (!stale) setError('Could not load this page. Check the private connection and try again.')
    }).finally(() => { if (!stale) { setBusy(false); flight.current = false } })
    return () => { stale = true }
  }, [workspace, page, revision])

  const confirm = async (action: Action) => {
    if (flight.current) return
    flight.current = true
    setBusy(true)
    setResult('')
    try {
      await action.run()
      setResult('Confirmed by your PC')
      setRevision(n => n + 1)
    } catch {
      setSnapshot(undefined)
      setSelected(undefined)
      setError('Not confirmed by your PC. Refresh before trying again.')
      setBusy(false)
      flight.current = false
    } finally {
      setPending(undefined)
    }
  }
  const heading = { color: colors.dim, fontSize: '14px', marginTop: '18px', marginBottom: '8px' } as const
  const nav = { color: colors.blue, lineHeight: '48px', fontSize: '15px' } as const
  return <view style={{ flexGrow: 1, flexBasis: '0px', minHeight: '0px' }}>
    <view style={{ display: 'flex', flexDirection: 'row', justifyContent: 'space-between' }}>
      <text style={nav} bindtap={selected ? () => { setSelected(undefined); setPending(undefined) } : close}>
        {selected ? 'Back to providers' : 'Back to More'}
      </text>
      {!busy && !pending ? <text style={nav} bindtap={() => { setResult(''); setRevision(n => n + 1) }}>Refresh</text> : null}
    </view>
    <text style={{ fontSize: '22px', color: colors.bright, fontWeight: '600', marginBottom: '8px' }}>{selected?.name || page}</text>
    {busy ? <text style={heading}>{pending ? 'Waiting for your PC...' : 'Loading...'}</text>
      : error ? <text style={{ ...heading, color: colors.error }}>{error}</text>
      : pending ? <>
        <text style={heading}>{pending.title}</text>
        <Entry title="Confirm" tap={() => void confirm(pending)} />
        <Entry title="Cancel" tap={() => setPending(undefined)} />
      </> : <scroll-view scroll-orientation="vertical" style={{ flexGrow: 1, flexBasis: '0px' }}>
        {result ? <text style={heading}>{result}</text> : null}
        {snapshot?.page === 'Automation' ? (['cron', 'kanban'] as const).map(kind => {
          const items = snapshot.data.items.filter(item => item.kind === kind)
          return <view key={kind}>
            <text style={heading}>{kind === 'cron' ? 'Scheduled jobs' : 'Board tasks'}</text>
            {snapshot.data.sources?.[kind]?.available === false ? <Entry title="Unavailable on this PC" />
              : !items.length ? <Entry title={kind === 'cron' ? 'No scheduled jobs' : 'No board tasks'} />
                : items.map(job => {
                  const action = job.enabled ? 'Pause' : 'Resume'
                  const editable = kind === 'cron' && job.id.startsWith('cron:') && typeof job.enabled === 'boolean'
                  return <Entry key={`${job.profile}:${job.id}`} title={job.title}
                    detail={[job.profile, job.boardSlug, job.assignee, job.schedule, job.status, editable && action].filter(Boolean).join(' · ')}
                    tap={editable ? () => setPending({ title: `${action} ${job.title} on your PC?`, run: () => workspace.toggleJob(job) }) : undefined} />
                })}
          </view>
        }) : null}
        {snapshot?.page === 'Providers' ? selected ? <>
          <text style={heading}>Select a default model for new Hermes chats. Your current chat will not change.</text>
          {selected.models.map(model => <Entry key={model} title={model} tap={() => setPending({
            title: `Use ${model} from ${selected.name} for new chats?`, run: () => workspace.setDefault(selected, model),
          })} />)}
        </> : <>
          <Entry title="Default model" detail={[snapshot.data.provider, snapshot.data.model].filter(Boolean).join(' · ') || 'None set'} />
          <text style={heading}>Choose a connected provider to change the default. Sign in or edit keys on your PC.</text>
          {snapshot.data.providers.length === 0 ? <Entry title="No providers configured" /> : null}
          {snapshot.data.providers.map(provider => <Entry key={provider.slug} title={provider.name || provider.slug}
            detail={`${provider.authenticated ? 'Connected' : 'Not connected'} · ${provider.modelCount} models`}
            tap={provider.authenticated && provider.models?.length ? () => setSelected(provider) : undefined} />)}
        </> : null}
        {snapshot?.page === 'Machines' ? snapshot.data.length ? snapshot.data.map(machine =>
          <Entry key={machine.name} title={machine.name} detail={`${machine.platform} · ${machine.status} · ${machine.profiles ?? machine.profilesCount ?? 0} profiles`} />)
          : <Entry title="No machines reported" /> : null}
        {snapshot?.page === 'Skills' ? Object.keys(snapshot.data).length ? Object.entries(snapshot.data).map(([category, names]) =>
          <Entry key={category} title={category} detail={names.join(', ')} />) : <Entry title="No skills reported" /> : null}
        {snapshot?.page === 'MCP servers' ? snapshot.data.length ? snapshot.data.map(server => {
          const enabled = server.enabled ?? !server.disabled
          const toggle = enabled ? 'Disable' : 'Enable'
          return <view key={server.name}>
            <Entry title={server.name} detail={[enabled ? server.status || 'Enabled' : 'Disabled', server.transport, `${server.tools ?? 0} tools`].filter(Boolean).join(' · ')} />
            <view style={{ display: 'flex', flexDirection: 'row', justifyContent: 'space-between' }}>
              <text style={nav} bindtap={() => setPending({ title: `Test ${server.name} on your PC?`, run: () => workspace.testServer(server.name) })}>Test</text>
              {(!server.source || server.source === 'config') ? <text style={nav} bindtap={() => setPending({
                title: `${toggle} ${server.name} on your PC?`, run: () => workspace.toggleServer(server.name, !enabled),
              })}>{toggle}</text> : null}
            </view>
          </view>
        }) : <Entry title="No MCP servers configured" /> : null}
      </scroll-view>}
  </view>
}
