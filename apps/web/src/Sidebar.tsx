import { useEffect, useRef, useState } from 'react'
import type { BridgeClient, SessionRow } from './api.js'
import type { AgentRow, AgentThread, RoomSummary } from '../../lynx/src/data/index.js'
import { activityLabel, sessionRange } from '../../lynx/src/ui/recency.js'
import { NewRoom } from './NewRoom.js'
import emblem from '../../../brand/emblem.svg'
import wordmark from '../../../brand/wordmark-bone.svg'

export interface SidebarProps {
  client: BridgeClient
  activeId: string
  onOpen: (id: string, title: string) => void
  onNew: () => void
  onDisconnect: () => void
  connected: boolean
  open: boolean
  onClose: () => void
  version: number
}

export function Sidebar({ client, activeId, onOpen, onNew, onDisconnect, connected, open, onClose, version }: SidebarProps) {
  const [tab, setTab] = useState<'threads' | 'bots' | 'agents' | 'rooms'>('threads')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<SessionRow[]>([])
  const [bots, setBots] = useState<{ name: string; title?: string }[]>([])
  const [agents, setAgents] = useState<AgentRow[]>([])
  const [rooms, setRooms] = useState<RoomSummary[]>([])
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
  const search = tab === 'threads' ? query.trim() : ''
  const matches = (name: string) => name.toLowerCase().includes(filter)
  const visibleBots = bots.filter(bot => matches(bot.title || bot.name))
  const visibleRooms = rooms.filter(room => matches(room.name || 'Room'))
  const visibleAgents = agents.filter(agent => agent.available && matches(agent.name))
  const visibleThreads = agentThreads.filter(row => matches(row.title || row.agent))
  const currentTab = useRef(tab)
  currentTab.current = tab

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = client.openEvents({ onEvent({ data }) {
      const kind = (data as { kind?: string } | null)?.kind
      const section = kind === 'sessions' ? 'threads' : kind === 'presence' ? 'bots' : kind
      if (section !== currentTab.current || timer !== undefined) return
      timer = setTimeout(() => {
        timer = undefined
        if (section === currentTab.current) setRetry(n => n + 1)
      }, 250)
    } })
    return () => { stop(); clearTimeout(timer) }
  }, [client])

  useEffect(() => {
    const current = ++generation.current
    setError('')
    setLoading(true)
    setPaging(false)
    const timer = setTimeout(async () => {
      try {
        if (tab === 'threads') {
          const count = loadedQuery.current === search ? pages.current : 1
          const page = await sessionRange(client, count, search, () => generation.current === current)
          if (!page || generation.current !== current) return
          pages.current = page.pages
          loadedQuery.current = search
          setRows(page.sessions)
          setCursor(page.cursor)
        } else if (tab === 'bots') {
          const result = await client.bots()
          if (generation.current !== current) return
          setBots(result.bots)
        } else if (tab === 'rooms') {
          const entries = new Map<string, RoomSummary>()
          let offset = 0
          while (true) {
            const page = await client.rooms(offset)
            if (generation.current !== current) return
            if (offset === 0) setProfiles(page.available === false ? [] : [...new Set(page.seatableProfiles ?? [])])
            for (const room of page.rooms ?? []) {
              const id = room.roomId || room.id
              if (id) entries.set(id, room)
            }
            if (!page.nextOffset || page.nextOffset <= offset || !page.rooms?.length) break
            offset = page.nextOffset
          }
          setRooms([...entries.values()])
        } else {
          const [roster, history] = await Promise.all([client.agents(), client.agentThreads()])
          if (generation.current !== current) return
          const names = (roster.projects ?? []).map(p => p.name)
          setAgents(roster.agents ?? [])
          setProjects(names)
          setProject(old => names.includes(old) ? old : '')
          setAgentThreads(history.threads ?? [])
        }
        setError('')
      } catch {
        if (generation.current === current) setError(`Could not load ${tab}.`)
      } finally {
        if (generation.current === current) setLoading(false)
      }
    }, search && search !== loadedQuery.current ? 250 : 0)
    return () => { generation.current++; clearTimeout(timer) }
  }, [client, tab, search, version, retry])

  const launch = async (agent: AgentRow) => {
    if (starting) return
    const current = generation.current
    setStarting(agent.id)
    try {
      const thread = await client.startAgent(agent.id, project)
      if (!thread.threadId) throw new Error()
      if (generation.current !== current) return
      setAgentThreads(old => [thread, ...old.filter(item => item.threadId !== thread.threadId)])
      onOpen(thread.threadId, thread.title || agent.name)
      onClose()
    } catch {
      if (generation.current === current) setError(`Could not open ${agent.name}.`)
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

  return (
    <nav className={`rail${open ? ' open' : ''}`} aria-label="Conversations">
      <div className="rail-brand">
        <img className="emblem" src={emblem} alt="" />
        <img className="mark" src={wordmark} alt="Interfrange" />
      </div>
      <button className="newchat" onClick={() => { onNew(); onClose() }}>＋ New chat</button>
      <input className="rail-search" placeholder="Search" value={query} aria-label="Search conversations"
        onChange={event => setQuery(event.target.value)} />
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'threads'} className={tab === 'threads' ? 'active' : ''} onClick={() => setTab('threads')}>Threads</button>
        <button role="tab" aria-selected={tab === 'bots'} className={tab === 'bots' ? 'active' : ''} onClick={() => setTab('bots')}>Bots</button>
        <button role="tab" aria-selected={tab === 'agents'} className={tab === 'agents' ? 'active' : ''} onClick={() => setTab('agents')}>Agents</button>
        <button role="tab" aria-selected={tab === 'rooms'} className={tab === 'rooms' ? 'active' : ''} onClick={() => setTab('rooms')}>Rooms</button>
      </div>
      <div className="rail-list" aria-busy={loading}>
        {error ? <div className="rail-empty">{error} <button onClick={() => setRetry(n => n + 1)}>Retry</button></div> : null}
        {loading && (tab === 'threads' ? !rows.length : tab === 'bots' ? !bots.length : tab === 'rooms' ? !rooms.length : !agents.length && !agentThreads.length) &&
          <div className="opening" role="status"><i className="blocks" />Loading {tab}…</div>}
        {tab === 'threads' ? <>
          {rows.map(row => (
            <button key={row.id} className={`thread-row${row.id === activeId ? ' active' : ''}`}
              onClick={() => { onOpen(row.id, row.title || 'Conversation'); onClose() }}>
              <span className="thread-title">
                {row.running ? <span className="running-dot" aria-label="running" /> : null}
                <span>{row.title || row.preview || 'Conversation'}</span>
              </span>
              <span className="thread-time">{activityLabel(row)}</span>
            </button>
          ))}
          {!loading && !error && !rows.length ? <div className="rail-empty">{filter ? 'No matches' : 'No conversations yet'}</div> : null}
          {cursor ? <button className="more-row" disabled={paging || loading} onClick={() => void more()}>{paging ? 'Loading…' : 'More'}</button> : null}
        </> : tab === 'bots' ? <>
          {visibleBots.map(bot => (
            <button key={bot.name} className={`thread-row${activeId === 'bot:' + bot.name ? ' active' : ''}`} onClick={() => { onOpen('bot:' + bot.name, bot.title || bot.name); onClose() }}>
              <span className="thread-title">{bot.title || bot.name}</span>
            </button>
          ))}
          {!loading && !error && !visibleBots.length ? <div className="rail-empty">{filter ? 'No matches' : 'No bots configured'}</div> : null}
        </> : tab === 'rooms' ? <>
          {profiles.length >= 2 && <button className="thread-row" disabled={!connected || !!error}
            onClick={() => setCreating(true)}>＋ New room</button>}
          {creating && <NewRoom client={client} profiles={profiles} cancel={() => setCreating(false)} created={room => {
            const id = room.roomId || room.id
            setRooms(old => [room, ...old.filter(item => (item.roomId || item.id) !== id)])
            setCreating(false)
            setQuery('')
            onOpen(`room:${id}`, room.name || 'Room')
            onClose()
          }} />}
          {visibleRooms.map(room => {
            const id = `room:${room.roomId || room.id}`
            return <button key={id} className={`thread-row${activeId === id ? ' active' : ''}`}
              onClick={() => { onOpen(id, room.name || 'Room'); onClose() }}>
              <span className="thread-title">{room.driver?.working && <span className="running-dot" />}<span>{room.name || 'Room'}</span></span>
              <span className="thread-time">{room.members?.map(m => m.displayName || m.handle).join(', ')}</span>
            </button>
          })}
          {!loading && !error && !visibleRooms.length && <div className="rail-empty">{filter ? 'No matches' : 'No rooms yet'}</div>}
        </> : <>
          {!!visibleAgents.length && <label className="project">Start a conversation
            <select value={project} onChange={event => setProject(event.target.value)} disabled={!!starting}>
              <option value="">Scratch workspace</option>
              {projects.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>}
          {visibleAgents.map(agent => <button className="thread-row" key={agent.id} disabled={!!starting || !connected}
            onClick={() => void launch(agent)}>{starting === agent.id ? 'Opening…' : `+ ${agent.name}${agent.transport === 'terminal' ? ' · Terminal' : ''}`}</button>)}
          {!!visibleThreads.length && <div className="rail-empty">Recent conversations</div>}
          {visibleThreads.map(row => <button key={row.threadId} className={`thread-row${activeId === row.threadId ? ' active' : ''}`}
            onClick={() => { onOpen(row.threadId, row.title || row.agent); onClose() }}>
            <span className="thread-title">{row.running && <span className="running-dot" />}<span>{row.title || row.agent}</span></span>
            <span className="thread-time">{row.project || row.agent}</span>
          </button>)}
          {!loading && !error && !visibleThreads.length && !visibleAgents.length && <div className="rail-empty">{filter ? 'No matches' : 'No chat agents available.'}</div>}
        </>}
      </div>
      <div className="rail-bottom">
        <span className={`conn${connected ? '' : ' off'}`}><span className="dot" />{connected ? 'Connected' : 'Offline'}</span>
        <button className="disconnect" onClick={onDisconnect}>Disconnect</button>
      </div>
    </nav>
  )
}
