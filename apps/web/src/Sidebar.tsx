import { Fragment, useEffect, useRef, useState } from 'react'
import type { BridgeClient, SessionRow } from './api.js'
import type { AgentRow, AgentThread, RoomSummary } from '../../lynx/src/data/index.js'
import { emptyRoomMessage, roomDirectory } from '../../lynx/src/data/rooms.js'
import { activityLabel, activityTime, sessionRange } from '../../lynx/src/ui/recency.js'
import { NewRoom } from './NewRoom.js'
import { Dialog, Dropdown, Icon } from './Controls.js'

const remote = import.meta.env.MODE === 'remote'

export interface SidebarProps {
  client: BridgeClient
  activeId: string
  running: boolean
  onOpen: (id: string, title: string) => void
  onNew: () => void
  connected: boolean
  open: boolean
  onClose: () => void
  version: number
}

function group(row: SessionRow, today: Date) {
  const time = activityTime(row)
  if (!time) return 'Earlier'
  const date = new Date(time)
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  const days = (day(today) - day(date)) / 86400000
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 8) return 'Previous 7 days'
  return date.toLocaleDateString(undefined, { month: 'long', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}

export function Sidebar({ client, activeId, running: activeRunning, onOpen, onNew, connected, open, onClose, version }: SidebarProps) {
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [confirm, setConfirm] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<SessionRow[]>([])
  const [bots, setBots] = useState<{ name: string; title?: string }[]>([])
  const [agents, setAgents] = useState<AgentRow[]>([])
  const [rooms, setRooms] = useState<RoomSummary[]>([])
  const [roomStatus, setRoomStatus] = useState('Loading rooms…')
  const [roomRefresh, setRoomRefresh] = useState(0)
  const directoryVersion = useRef(0)
  const [profiles, setProfiles] = useState<string[]>([])
  const [creating, setCreating] = useState(false)
  const [agentThreads, setAgentThreads] = useState<AgentThread[]>([])
  const [projects, setProjects] = useState<string[]>([])
  const [project, setProject] = useState('')
  const [starting, setStarting] = useState('')
  const [loading, setLoading] = useState(true)
  const [paging, setPaging] = useState(false)
  const [retry, setRetry] = useState(0)
  const pages = useRef(1)
  const loadedQuery = useRef('')
  const [cursor, setCursor] = useState<string | undefined>()
  const [error, setError] = useState('')
  const generation = useRef(0)
  const filter = query.trim().toLowerCase()
  const search = query.trim()
  const matches = (name: string) => name.toLowerCase().includes(filter)
  const visibleBots = bots.filter(bot => matches(bot.title || bot.name))
  const visibleRooms = rooms.filter(room => matches(room.name || 'Room'))
  const visibleAgents = remote ? [] : agents.filter(agent => agent.available && matches(agent.name))
  const visibleThreads = agentThreads.map(row => {
    const name = agents.find(agent => agent.id === row.agent)?.name || row.agent
    const title = row.title || name
    const detail = [title !== name && name, row.project].filter(Boolean).join(' · ')
    return { ...row, title, detail }
  }).filter(row => matches(`${row.title} ${row.detail}`) && (!remote || (row.transport !== 'terminal' && row.agent !== 'freebuff')))
  const unavailable = remote ? [] : agents.filter(agent => !agent.available && matches(agent.name))
  const [sectionErrors, setSectionErrors] = useState<string[]>([])
  const [rosterVersion, setRosterVersion] = useState(0)
  const launchId = useRef(0)
  const today = new Date()
  const groups = rows.map(row => group(row, today))
  const endSelection = () => { setSelecting(false); setSelected([]); setDeleteError('') }

  useEffect(() => {
    if (open) document.querySelector<HTMLButtonElement>('.rail .panel-btn')?.focus()
  }, [open])
  useEffect(() => () => { launchId.current++ }, [client, activeId, open, search])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const updates = new Set<string>()
    let connected = false
    const refreshAll = () => {
      setRetry(n => n + 1)
      setRosterVersion(n => n + 1)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshAll()
    }
    document.addEventListener('visibilitychange', onVisibility)
    const stop = client.openEvents({ onEvent({ type, data }) {
      if (type === 'resync') return refreshAll()
      if (type === 'ready') {
        if (connected) refreshAll()
        connected = true
        return
      }
      const kind = (data as { kind?: string } | null)?.kind
      if (!kind || !['sessions', 'agents', 'bots', 'rooms', 'presence'].includes(kind)) return
      updates.add(kind)
      if (timer !== undefined) return
      timer = setTimeout(() => {
        timer = undefined
        if (updates.delete('sessions')) setRetry(n => n + 1)
        if (updates.size) setRosterVersion(n => n + 1)
        updates.clear()
      }, 250)
    } })
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      stop()
      clearTimeout(timer)
    }
  }, [client])

  useEffect(() => {
    const current = ++generation.current
    setError('')
    setLoading(true)
    setPaging(false)
    const timer = setTimeout(async () => {
      try {
        const count = loadedQuery.current === search ? pages.current : 1
        const page = await sessionRange(client, count, search, () => generation.current === current)
        if (!page || generation.current !== current) return
        pages.current = page.pages
        loadedQuery.current = search
        setRows(page.sessions)
        setCursor(page.cursor)
        setError('')
      } catch {
        if (generation.current === current) setError('Could not load conversations.')
      } finally {
        if (generation.current === current) setLoading(false)
      }
    }, search && search !== loadedQuery.current ? 250 : 0)
    return () => { generation.current++; clearTimeout(timer) }
  }, [client, search, version, retry])

  // The optional collections must not hold up the first page of conversations.
  useEffect(() => {
    let live = true
    setSectionErrors([])
    const failed = (section: string) => {
      if (live) setSectionErrors(old => [...old, section])
    }
    void client.bots().then(data => { if (live) setBots(data.bots ?? []) }).catch(() => failed('bots'))
    void client.agents().then(roster => {
      if (!live) return
      const names = [...new Set((roster.projects ?? []).map(p => p.name).filter(name => name !== 'Scratch'))]
      setAgents(roster.agents ?? [])
      setProjects(names)
      setProject(old => names.includes(old) ? old : '')
    }).catch(() => failed('agents'))
    void client.agentThreads().then(data => {
      if (live) setAgentThreads(data.threads ?? [])
    }).catch(() => failed('agent conversations'))
    return () => { live = false }
  }, [client, rosterVersion, version])

  useEffect(() => {
    const request = ++directoryVersion.current
    const current = () => request === directoryVersion.current
    void roomDirectory(client, current).then(page => {
      if (!page || !current()) return
      setRooms(page.rooms)
      setProfiles(page.profiles)
      setRoomStatus(page.rooms.length ? '' : emptyRoomMessage(page.writable, page.profiles.length))
    }).catch(() => {
      if (current()) setRoomStatus('Could not refresh rooms')
    })
    return () => { directoryVersion.current++ }
  }, [client, rosterVersion, version, roomRefresh])

  const launch = async (agent: AgentRow) => {
    if (starting) return
    const current = ++launchId.current
    setStarting(agent.id)
    try {
      const thread = await client.startAgent(agent.id, project)
      if (!thread.threadId) throw new Error()
      if (launchId.current !== current) { setRosterVersion(n => n + 1); return }
      setAgentThreads(old => [thread, ...old.filter(item => item.threadId !== thread.threadId)])
      onOpen(thread.threadId, thread.title || agent.name)
    } catch {
      if (launchId.current === current) setError(`Could not open ${agent.name}.`)
    } finally { setStarting('') }
  }

  const more = async () => {
    if (!cursor || paging || loading) return
    setPaging(true)
    const current = generation.current
    try {
      const page = await client.sessions(50, cursor, query.trim() || undefined)
      if (generation.current !== current) return
      setRows(old => {
        const seen = new Set(old.map(row => row.id))
        return [...old, ...page.sessions.filter(row => !seen.has(row.id) && seen.add(row.id))]
      })
      pages.current++
      setCursor(page.next_cursor)
    } catch {
      if (generation.current === current) setError('Could not load more conversations.')
    } finally { if (generation.current === current) setPaging(false) }
  }

  async function removeSelected() {
    if (deleting || !selected.length) return
    setDeleting(true)
    const failed: string[] = []
    const removed = new Set<string>()
    for (const id of selected) {
      try { await client.deleteSession(id); removed.add(id) }
      catch { failed.push(id) }
    }
    if (removed.has(activeId)) onNew()
    setRows(old => old.filter(row => !removed.has(row.id)))
    setSelected(failed)
    setConfirm(false)
    setDeleting(false)
    setSelecting(failed.length > 0)
    setDeleteError(failed.length ? `${failed.length} not confirmed. Check before retrying.` : '')
    setRetry(n => n + 1)
  }

  function thread(id: string, title: string, running?: boolean, detail?: string, showDetail = false) {
    return <button key={id} className={`thread-row${id === activeId ? ' active' : ''}`}
      aria-current={id === activeId ? 'page' : undefined} title={detail ? `${title} · ${detail}` : title}
      onClick={() => onOpen(id, title)}>
      <span className="thread-title">{title}{showDetail && detail && <small className="agent-detail">{detail}</small>}</span>
      {(running || (activeId === id && activeRunning)) && <span className="running-dot" aria-label="running" />}
    </button>
  }

  return (
    <nav className={`rail${open ? ' open' : ''}`} aria-label="Conversations" onKeyDown={event => {
      if (event.key !== 'Escape') return
      if (confirm || creating) { event.stopPropagation(); return }
      if (selecting) { event.preventDefault(); endSelection() }
      else if (query) { event.preventDefault(); setQuery('') }
    }}>
      <div className="rail-head">
        <button className="panel-btn icon-btn" aria-label="Close sidebar" title="Close sidebar" onClick={onClose}><Icon name="panel" size={18} /></button>
        <button className="newchat quiet" onClick={() => { endSelection(); setQuery(''); launchId.current++; onNew() }}><Icon name="pencil" size={16} />New chat</button>
      </div>
      <label className="search-box"><Icon name="search" size={14} />
        <input type="search" className="rail-search" placeholder="Search" value={query} aria-label="Search conversations"
          onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="rail-list" aria-busy={loading}>
        {error ? <div className="rail-empty">{error} <button onClick={() => setRetry(n => n + 1)}>Retry</button></div> : null}
        {loading && !rows.length && <div className="opening" role="status"><i className="blocks" />Loading conversations…</div>}
        {rows.map((row, i) => {
          const title = row.title || row.preview || 'Conversation'
          return <Fragment key={row.id}>
            {groups[i] !== groups[i - 1] && <h2>{groups[i]}</h2>}
            {selecting ? <label className="thread-row"><input type="checkbox" disabled={row.running || (activeId === row.id && activeRunning)} checked={selected.includes(row.id)}
              onChange={event => setSelected(event.target.checked ? [...selected, row.id] : selected.filter(id => id !== row.id))} />
              <span className="thread-title">{title}</span>
            </label> : thread(row.id, title, row.running, activityLabel(row))}
          </Fragment>
        })}
        {!loading && !error && !rows.length && (!filter || selecting || !(visibleBots.length || visibleAgents.length || visibleRooms.length || visibleThreads.length)) &&
          <div className="rail-empty">{filter ? 'No matches' : 'No conversations yet'}</div>}
        {cursor && <button className="more-row" disabled={paging || loading} onClick={() => void more()}>{paging ? 'Loading…' : 'More conversations'}</button>}
        {!selecting && <>
          {(!!visibleRooms.length || !filter) && <h2>Rooms
            <button className="quiet" aria-label="Refresh rooms" onClick={() => setRoomRefresh(n => n + 1)}>Refresh</button>
            {profiles.length >= 2 && <button className="quiet" disabled={!connected} onClick={() => setCreating(true)}><Icon name="plus" size={13} />New room</button>}
          </h2>}
          {!filter && roomStatus && <div className="rail-empty" role="status">{roomStatus}</div>}
          {creating && <NewRoom client={client} profiles={profiles} cancel={() => setCreating(false)} created={room => {
            const id = room.roomId || room.id
            directoryVersion.current++
            setRoomStatus('')
            setRooms(old => [room, ...old.filter(item => (item.roomId || item.id) !== id)])
            setCreating(false)
            setQuery('')
            onOpen(`room:${id}`, room.name || 'Room')
          }} />}
          {visibleRooms.map(room => thread(`room:${room.roomId || room.id}`, room.name || 'Room', room.driver?.working,
            room.members?.map(m => m.displayName || m.handle).join(', ')))}
          {!!visibleBots.length && <h2>Bots</h2>}
          {visibleBots.map(bot => thread('bot:' + bot.name, bot.title || bot.name))}
          {(!!visibleAgents.length || !!unavailable.length) && <h2>Coding agents</h2>}
          {!!visibleAgents.length && !!projects.length && <label className="project">
            <Dropdown aria-label="Agent workspace" value={project} onChange={event => setProject(event.target.value)} disabled={!!starting}>
              <option value="">Scratch workspace</option>
              {projects.map(name => <option key={name}>{name}</option>)}
            </Dropdown>
          </label>}
          {visibleAgents.map(agent => <button className="thread-row" key={agent.id} disabled={!!starting || !connected}
            aria-label={`Start ${agent.name}`} onClick={() => void launch(agent)}>
            <Icon name={agent.transport === 'terminal' ? 'terminal' : 'plus'} size={14} />
            <span className="thread-title">{starting === agent.id ? 'Opening…' : agent.name}</span>
            <small>{agent.transport === 'terminal' ? 'Terminal' : 'ACP'}</small>
          </button>)}
          {!!unavailable.length && <details className="unavailable"><summary>Unavailable on this PC ({unavailable.length})</summary>
            {unavailable.map(a => <p key={a.id}>{a.name}<small>{a.note}</small></p>)}
          </details>}
          {!!visibleThreads.length && <h2>With agents</h2>}
          {visibleThreads.map(row => thread(row.threadId, row.title, row.running, row.detail, true))}
          {!!sectionErrors.length && <div className="rail-empty">Couldn’t load {sectionErrors.join(', ')}.
            <button onClick={() => setRosterVersion(n => n + 1)}>Retry</button></div>}
        </>}
      </div>
      {deleteError && <div role="alert" className="rail-empty">{deleteError}</div>}
      <div className="rail-bottom">
        {selecting ? <>
          <button className="quiet" onClick={endSelection}>Cancel</button>
          <button className="quiet" disabled={!selected.length || !connected} onClick={() => setConfirm(true)}><Icon name="bin" />Delete ({selected.length})</button>
        </> : remote ? <span>Remote access</span> : <button className="quiet" onClick={() => setSelecting(true)}><Icon name="select" />Select conversations</button>}
        {!connected && <span className="offline">Offline</span>}
      </div>
      {confirm && <Dialog title={`Delete ${selected.length} conversation${selected.length === 1 ? '' : 's'}?`}
        close={() => setConfirm(false)} busy={deleting} alert>
        <p>This removes the selected conversations from your PC and all connected devices. You can’t undo this.</p>
        <div className="confirm-actions">
          <button disabled={deleting} onClick={() => setConfirm(false)}>Cancel</button>
          <button disabled={deleting || !connected} className="danger" onClick={removeSelected}>{deleting ? 'Deleting…' : 'Delete permanently'}</button>
        </div>
      </Dialog>}
    </nav>
  )
}
