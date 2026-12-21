import { useEffect, useState } from 'react'
import type { Session } from './api.js'
import { Dialog, Icon } from './Controls.js'
import { InstallHelp } from './Remote.js'

interface AutomationItem {
  id: string
  kind: 'cron' | 'kanban'
  title: string
  status: string
  enabled?: boolean
  schedule?: string
  prompt?: string
  profile?: string
  boardSlug?: string
  assignee?: string
}

interface AutomationSnapshot {
  items: AutomationItem[]
  sources?: Partial<Record<AutomationItem['kind'], { available: boolean }>>
}

function Automation({ session, close }: { session: Session; close: () => void }) {
  const [snapshot, setSnapshot] = useState<AutomationSnapshot>()
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState<AutomationItem>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const url = `${session.baseUrl.replace(/\/$/, '')}/api/automation`
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    void (async () => {
      try {
        const response = await fetch(url, {
          headers: { Authorization: `Bearer ${session.token}` }, cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]), redirect: 'error',
        })
        if (!response.ok) throw new Error()
        const data: AutomationSnapshot = await response.json()
        if (!Array.isArray(data?.items)) throw new Error()
        if (!controller.signal.aborted) setSnapshot(data)
      } catch {
        if (!controller.signal.aborted) setError('Could not load automation from your PC.')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    })()
    return () => controller.abort()
  }, [revision, url, session])

  async function changeSchedule() {
    if (!pending || saving || !pending.id.startsWith('cron:') || !pending.id.slice(5)) return
    setSaving(true)
    setError('')
    try {
      const response = await fetch(`${url}/cron`, {
        method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
        // The gateway's cron.manage wire key is "name", but the value is the job ID.
        body: JSON.stringify({ action: pending.enabled ? 'pause' : 'resume', name: pending.id.slice(5), profile: pending.profile || undefined }),
        signal: AbortSignal.timeout(30000),
      })
      if (!response.ok || (await response.json()).source !== 'cron') throw new Error()
      setRevision(n => n + 1)
    } catch {
      setError('Change unconfirmed. Refresh before trying again.')
    } finally {
      setPending(undefined)
      setSaving(false)
    }
  }

  return <Dialog title="Automation" close={close} busy={saving} className="automation">
    {pending ? <>
      <p>{pending.enabled ? 'Pause' : 'Resume'} “{pending.title}” on your PC?</p>
      <div className="confirm-actions">
        <button disabled={saving} onClick={() => setPending(undefined)}>Cancel</button>
        <button className="primary" disabled={saving} onClick={changeSchedule}>{pending.enabled ? 'Pause' : 'Resume'} job</button>
      </div>
    </> : <>
      <button className="quiet" onClick={() => setRevision(n => n + 1)} disabled={loading}>
        <Icon name="refresh" size={15} />{loading ? 'Loading…' : 'Refresh'}
      </button>
      {error && <p role="alert" className="error-text">{error}</p>}
      {snapshot && (['cron', 'kanban'] as const).map(kind => {
        const items = snapshot.items.filter(item => item.kind === kind)
        return <section key={kind}>
          <h3>{kind === 'cron' ? 'Scheduled jobs' : 'Board tasks'}</h3>
          {snapshot.sources?.[kind]?.available === false ? <p>Unavailable on this bridge.</p> :
            items.length === 0 ? <p>{kind === 'cron' ? 'No scheduled jobs.' : 'No board tasks.'}</p> :
            items.map(item => <div className="automation-row" key={item.id}>
              <div>{item.title}
                <small>{[item.boardSlug, item.assignee, item.schedule, item.status].filter(Boolean).join(' · ')}</small>
                {item.prompt && <details><summary>Prompt</summary>{item.prompt}</details>}
              </div>
              {kind === 'cron' && item.id.startsWith('cron:') && typeof item.enabled === 'boolean' &&
                <button className="quiet" disabled={loading || !!error} onClick={() => setPending(item)}>{item.enabled ? 'Pause' : 'Resume'}</button>}
            </div>)}
        </section>
      })}
    </>}
  </Dialog>
}

interface ToolsProps {
  session: Session
  connected: boolean
  checking: boolean
  disconnect: () => void
  reconnect: () => void
  size: number
  setSize: (size: number) => void
}

export function WorkspaceTools({ session, connected, checking, disconnect, reconnect, size, setSize }: ToolsProps) {
  const [panel, setPanel] = useState<'automation' | 'settings'>()
  const close = () => setPanel(undefined)
  return <>
    {import.meta.env.MODE !== 'remote' && <button className="header-btn" aria-label="Automation" title="Automation" onClick={() => setPanel('automation')}>
      <Icon name="clock" /><span>Automation</span>
    </button>}
    <button className={`header-btn${connected ? '' : ' offline'}`} aria-label="Settings" title={connected ? 'Settings' : 'Bridge offline · Settings'} onClick={() => setPanel('settings')}>
      <Icon name="settings" /><span>Settings</span>
    </button>
    {panel === 'automation' && <Automation session={session} close={close} />}
    {panel === 'settings' && <Dialog title="Settings" close={close} className="settings">
      <h3>Conversation text</h3>
      <div className="text-sizes">{[14, 16, 18, 20].map(n =>
        <button key={n} aria-pressed={size === n} onClick={() => setSize(n)} style={{ fontSize: n }}>{n} px</button>)}</div>
      <h3>PC bridge</h3>
      <div className={`conn${connected ? '' : ' off'}`}><span className="dot" />{connected ? 'Connected' : 'Offline'} · {import.meta.env.MODE === 'remote' ? 'Remote access' : new URL(session.baseUrl).host}</div>
      <p>{import.meta.env.MODE === 'remote' ? 'Access lasts up to eight hours in this tab. Reloading or disconnecting ends it.' : 'Your token stays in this tab.'} Disconnecting doesn’t stop work on your PC.</p>
      {import.meta.env.MODE === 'remote' && <InstallHelp />}
      <button className="quiet" disabled={checking} onClick={reconnect}><Icon name="refresh" />{checking ? 'Reconnecting…' : 'Reconnect'}</button>
      <button className="disconnect" onClick={disconnect}>Disconnect</button>
    </Dialog>}
  </>
}
