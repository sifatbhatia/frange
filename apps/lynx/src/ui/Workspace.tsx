import { useEffect, useInitData, useRef, useState } from '@lynx-js/react'
import { Input } from '@lynx-js/lynx-ui'
import { NewThreadButton } from './ChatNavigation.js'
import { AgentActivity } from './AgentActivity.js'
import { Rooms } from './Rooms.js'
import { PhaseEmblem } from '../brand/PhaseEmblem.js'
import type { Connection } from './connection.js'
import type { WorkspacePage } from '../data/workspace.js'
import { PrivateSettings } from './PrivateSettings.js'
import { dark, useTheme } from './theme.js'
import { activityLabel, recentSessions, sessionRange } from './recency.js'
import { canOpenTerminal, openTerminal, threadStore, type AgentRow, type AgentThread, type BotRow, type BridgeClient, type Destination, type SessionRow } from '../data/index.js'

export type Section = 'Threads' | 'Bots' | 'Rooms' | 'Agents' | 'More'

interface WorkspaceProps {
  client: BridgeClient
  connection: Connection
  remote: boolean
  section: Section
  select: (item: Destination) => void
  launch: (route: string) => void
  canModel: boolean
  agent: boolean
  recent: SessionRow[]
  deleted: string[]
  remove: (id: string) => Promise<void>
  runningId?: string
  threadId?: string
}

function Row({ title, detail, onTap }: { title: string; detail?: string; onTap?: () => void }) {
  const s = styles(useTheme().colors)
  return (
    <view bindtap={onTap} style={s.row} accessibility-element={true} accessibility-label={[title, detail].filter(Boolean).join(', ')}>
      <text style={onTap ? s.title : s.note} text-maxline="1">{title}</text>
      {detail ? <text style={s.note} text-maxline="1">{detail.replace(/\s+/g, ' ')}</text> : null}
    </view>
  )
}

export function Workspace({ client, connection, remote, section, select, launch, canModel, agent: agentChat, recent, deleted, remove, runningId, threadId }: WorkspaceProps) {
  const { colors, toggle } = useTheme()
  const s = styles(colors)
  const [sessions, setSessions] = useState<SessionRow[]>([])
  const [cursor, setCursor] = useState<string>()
  const [query, setQuery] = useState('')
  const [bots, setBots] = useState<BotRow[]>([])
  const [agents, setAgents] = useState<AgentRow[]>([])
  const [threads, setThreads] = useState<AgentThread[]>([])
  const [projects, setProjects] = useState<string[]>([])
  const [chosen, setChosen] = useState<AgentRow | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const version = useRef(0)
  const pages = useRef(1)
  const starting = useRef(false)
  const [confirm, setConfirm] = useState<string>()
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [disconnecting, setDisconnecting] = useState(false)
  const [page, setPage] = useState<WorkspacePage>()
  const visible = recentSessions(sessions, recent, query).filter(row => !deleted.includes(row.id))
  const { androidWorkspace } = useInitData() as { androidWorkspace?: boolean }
  const terminalHost = canOpenTerminal()
  const ask = (id?: string) => {
    if (deleting) return
    setConfirm(id)
    setDeleteError('')
  }
  const confirmDelete = async (id: string) => {
    if (deleting || id !== confirm) return
    setDeleting(true)
    try {
      await remove(id)
      setConfirm(undefined)
    } catch {
      setDeleteError('Could not confirm deletion. Refresh and try again.')
    } finally { setDeleting(false) }
  }

  const load = async (after?: string) => {
    const request = ++version.current
    setError('')
    setLoading(true)
    try {
      if (section === 'Threads') {
        const page = await client.sessions(50, after, query.trim())
        if (request !== version.current) return
        const rows = new Map((after ? sessions : []).map(item => [item.id, item]))
        for (const item of page.sessions) if (item.id) rows.set(item.id, item)
        setSessions([...rows.values()])
        setCursor(page.next_cursor)
        pages.current = after ? pages.current + 1 : 1
      } else if (section === 'Bots') {
        const result = await client.bots()
        if (request === version.current) setBots(result.bots)
      } else {
        const [catalog, history] = await Promise.all([client.agents(), client.agentThreads()])
        if (request !== version.current) return
        setAgents(catalog.agents)
        setProjects([...new Set(['Scratch', ...(catalog.projects ?? []).map(project => project.name)])])
        setThreads(history.threads)
      }
    } catch (failure) {
      if (request === version.current) setError(String(failure))
    } finally {
      if (request === version.current) setLoading(false)
    }
  }
  useEffect(() => {
    if (section === 'More' || section === 'Rooms') {
      setLoading(false)
      return
    }
    setLoading(true)
    const timer = setTimeout(() => void load(), query ? 250 : 0)
    return () => { clearTimeout(timer); version.current++ }
  }, [client, query, section])

  useEffect(() => {
    if (section !== 'Threads' || query || loading || error) return
    let live = true
    const request = version.current
    const current = () => live && request === version.current
    const refresh = async () => {
      try {
        const page = await sessionRange(client, pages.current, '', current)
        if (!page || !current()) return
        setSessions(page.sessions)
        setCursor(page.cursor)
        pages.current = page.pages
      } catch { /* Keep the last successful page during reconnect. */ }
      if (current()) timer = setTimeout(refresh, 10000)
    }
    let timer = setTimeout(refresh, 10000)
    return () => { live = false; clearTimeout(timer) }
  }, [client, section, query, loading, error])

  const terminalOnly = (thread: AgentThread) => {
    const agent = agents.find(item => item.id === thread.agent)
    return (thread.transport ?? agent?.transport) === 'terminal' || thread.agent === 'freebuff'
  }

  const openAgent = (thread: AgentThread) => {
    const agent = agents.find(item => item.id === thread.agent)
    if (!thread.threadId) throw new Error('The bridge did not return a thread.')
    if (terminalOnly(thread)) {
      openTerminal(thread.threadId)
      return
    }
    const recipient = agent?.name ?? thread.agent
    select({ kind: 'agent', id: thread.threadId, title: thread.title || thread.project || recipient, recipient })
  }

  const start = async (agent: AgentRow, project: string) => {
    if (starting.current) return
    starting.current = true
    const request = version.current
    setLoading(true)
    setError('')
    try {
      const thread = await client.startAgent(agent.id, project)
      if (request !== version.current) return
      setThreads([thread, ...threads])
      setChosen(null)
      openAgent(thread)
    } catch (failure) {
      if (request === version.current) setError(String(failure))
    } finally {
      starting.current = false
      if (request === version.current) setLoading(false)
    }
  }

  if (section === 'Rooms') return <Rooms client={client} />
  if (section === 'More' && !remote && client.workspace && page) {
    return <PrivateSettings key={page} workspace={client.workspace} page={page} close={() => setPage(undefined)} />
  }
  return (
    <view style={s.body}>
      {section === 'Threads' ? <view style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', height: '52px', borderBottomWidth: '1px', borderBottomColor: colors.border }}>
        <view style={{ flexGrow: 1, flexShrink: 1, flexBasis: '0px' }}>
          <Input placeholder="Search threads" style={s.search} onInput={(value: string) => {
            ask(); setQuery(value); setCursor(undefined)
          }} />
        </view>
        <NewThreadButton create={() => select(threadStore.fresh())} />
      </view> : null}
      <view style={s.body}>
        {section === 'Threads' ? <list initial-scroll-index={0} list-type="single" scroll-orientation="vertical" scroll-bar-enable={false} preload-buffer-count={3} style={s.list}>
          {error ? <list-item item-key="error"><Row title={error} detail="Tap to retry loading" onTap={() => void load()} /></list-item> : null}
          {visible.map(item => {
            const title = item.title || item.preview || 'Untitled thread'
            const running = item.running || runningId === item.id
            const stamp = running ? 'Running' : activityLabel(item)
            const active = confirm === item.id
            return <list-item key={item.id} item-key={`thread:${item.id}`} estimated-main-axis-size-px={item.title && item.preview ? 73 : 51} style={{ width: '100%', borderBottomWidth: '1px', borderBottomColor: colors.border }}>
              <view style={{ display: 'flex', flexDirection: 'row', alignItems: 'center' }}>
                <view style={{ flexGrow: 1, flexShrink: 1, flexBasis: '0px', paddingTop: '14px', paddingBottom: '14px', gap: '4px' }}
                  accessibility-element={true} accessibility-label={`${title}, ${stamp}`}
                  bindtap={() => { if (!deleting) select({ kind: 'thread', id: item.id, title, recipient: 'Hermes' }) }}>
                  <text style={s.title} text-maxline="1">{title}</text>
                  {item.title && item.preview ? <text style={s.note} text-maxline="1">{item.preview.replace(/\s+/g, ' ')}</text> : null}
                </view>
                <text style={{ ...s.note, marginLeft: '8px', color: running ? colors.blue : colors.dim }}>{stamp}</text>
                {!remote ? <view style={{ width: '44px', height: '44px', alignItems: 'center', justifyContent: 'center' }}
                  accessibility-element={true} accessibility-label={`Thread options for ${title}`} bindtap={() => ask(active ? undefined : item.id)}>
                  <text style={{ color: colors.dim, fontSize: '18px' }}>···</text>
                </view> : null}
              </view>
              {active ? <view style={{ paddingBottom: '6px' }}>
                <text style={{ color: colors.dim, fontSize: '14px', lineHeight: '20px' }}>{running ? 'Stop the current run before deleting.' : 'Delete this thread and its history? This cannot be undone.'}</text>
                {deleteError ? <text style={{ color: colors.error, fontSize: '13px' }}>{deleteError}</text> : null}
                <view style={{ display: 'flex', flexDirection: 'row', justifyContent: 'flex-end', gap: '22px' }}>
                  {!deleting ? <text style={{ color: colors.text, lineHeight: '44px' }} bindtap={() => ask()}>Cancel</text> : null}
                  {!running ? <text style={{ color: colors.error, lineHeight: '44px', fontWeight: '500' }}
                    bindtap={() => void confirmDelete(item.id)}>{deleting ? 'Deleting…' : 'Delete thread'}</text> : null}
                </view>
              </view> : null}
            </list-item>
          })}
          <list-item item-key="footer" style={{ width: '100%' }}>
            {cursor && !loading ? <Row title="Older threads" onTap={() => void load(cursor)} /> : null}
            {!loading && !error && !visible.length ? <Row title={query ? 'No matching threads' : 'No saved threads'} /> : null}
            {loading ? <text style={s.heading}>{starting.current ? 'Starting…' : 'Loading…'}</text> : null}
          </list-item>
        </list> : <scroll-view scroll-orientation="vertical" scroll-bar-enable={false} style={s.list}>
          {section === 'More' ? <>
            <view style={s.row}>
              <text style={{ color: colors.blue, fontSize: '14px' }}>Connection</text>
              <PhaseEmblem phase={connection.phase} size={22} />
              <text style={{ color: colors.text, fontSize: '14px' }}>{connection.address}</text>
              {connection.error ? <text style={{ color: colors.error }}>{connection.error}</text> : null}
            </view>
            <Row title="Reconnect" onTap={connection.reconnect} />
            <Row title="Change bridge" detail="Scan a private or OpenTunnel code" onTap={connection.change} />
            <Row title="Diagnostics" onTap={connection.diagnostics} />
            {disconnecting ? <>
              <text style={s.heading}>Forget this PC and clear unsent drafts on this device? Work on the PC continues.</text>
              <Row title="Keep current connection" onTap={() => setDisconnecting(false)} />
              <Row title="Forget this PC" onTap={connection.disconnect} />
            </> : <Row title="Disconnect" onTap={() => setDisconnecting(true)} />}
            <text style={s.heading}>Workspace</text>
            {canModel ? <Row title={agentChat ? 'Agent model' : 'Model and thinking'}
              detail={agentChat ? 'Models offered by this agent' : 'Context window, reasoning effort and Fusion'} onTap={() => launch('models')} /> : null}
            <Row title={colors === dark ? 'Switch to light mode' : 'Switch to dark mode'} onTap={toggle} />
            {remote ? <text style={{ ...s.note, marginTop: '16px', whiteSpace: 'normal' }}>
              Remote access lasts up to eight hours. Manage devices and providers on your PC.
            </text> : null}
            {!androidWorkspace && !remote && client.workspace ? <>
              <Row title="Automation" detail="Schedules and kanban" onTap={() => setPage('Automation')} />
              <Row title="Providers" detail="Connected accounts and default model" onTap={() => setPage('Providers')} />
              <text style={s.heading}>PC settings</text>
              <Row title="Machines" onTap={() => setPage('Machines')} />
              <Row title="MCP servers" detail="Test, enable or disable" onTap={() => setPage('MCP servers')} />
              <Row title="Skills" onTap={() => setPage('Skills')} />
            </> : null}
            {androidWorkspace && !remote ? <>
              <Row title="Full chat" detail="Markdown, media, live cards and slash commands" onTap={() => launch('chat')} />
              <Row title="Manage conversations" detail="Rename, delete and manage bot profiles" onTap={() => launch('manage')} />
              <Row title="Advanced room controls" detail="Manage members, context and attachments" onTap={() => launch('rooms')} />
              <Row title="Automation" detail="Schedules and kanban" onTap={() => launch('automation')} />
              <Row title="Providers" onTap={() => launch('providers')} />
              <Row title="Settings" detail="Bridge, notifications, sounds, skills and MCP" onTap={() => launch('settings')} />
            </> : null}
          </> : null}
          {error ? <Row title={error} detail="Tap to retry loading" onTap={() => void load()} /> : null}
          {section === 'Bots' ? <>
            {bots.map(bot => {
              const title = bot.title || bot.name
              return <Row key={bot.name} title={title} detail={bot.description}
                onTap={() => select({ kind: 'bot', id: bot.name, title, recipient: title })} />
            })}
            {!loading && !error && !bots.length ? <Row title="No bots configured" /> : null}
          </> : null}
          {section === 'Agents' ? chosen ? <>
            <Row title={chosen.name} detail="Choose another agent" onTap={() => setChosen(null)} />
            <text style={s.heading}>Start in project</text>
            {projects.map(project => <Row key={project} title={project} onTap={() => void start(chosen, project)} />)}
            {!projects.length ? <Row title="No projects configured on this bridge" /> : null}
          </> : <>
            {threadId && !remote ? <AgentActivity key={threadId} threadId={threadId} client={client} /> : null}
            <text style={s.heading}>{remote ? 'Start new agents or use a terminal on your private connection' : 'Coding agents'}</text>
            {!remote ? agents.map(agent => {
              const terminalBlocked = (agent.transport === 'terminal' || agent.id === 'freebuff') && !terminalHost
              const usable = agent.available && !terminalBlocked
              return <Row key={agent.id} title={agent.name}
                detail={terminalBlocked ? 'Requires terminal support on this device' : agent.available ? agent.transport === 'terminal' ? 'Terminal' : 'Direct ACP' : agent.note || 'Unavailable'}
                onTap={usable ? () => setChosen(agent) : undefined} />
            }) : null}
            {!loading && !error && !agents.length ? <Row title="No agents configured" /> : null}
            {threads.length ? <text style={s.heading}>Recent</text> : null}
            {threads.filter(thread => !remote || !terminalOnly(thread)).map(thread => {
              const name = agents.find(agent => agent.id === thread.agent)?.name ?? thread.agent
              const terminalBlocked = terminalOnly(thread) && !terminalHost
              return <Row key={thread.threadId} title={thread.title || name}
                detail={[thread.title ? name : '', thread.project, thread.running ? 'Running' : '', terminalBlocked ? 'Requires terminal support on this device' : ''].filter(Boolean).join('  ')}
                onTap={terminalBlocked ? undefined : () => { try { openAgent(thread) } catch (failure) { setError(String(failure)) } }} />
            })}
          </> : null}
          {loading ? <text style={s.heading}>{starting.current ? 'Starting…' : 'Loading…'}</text> : null}
        </scroll-view>}
      </view>
    </view>
  )
}

const styles = (colors: typeof dark) => ({
  body: { position: 'relative', display: 'flex', flexDirection: 'column', flexGrow: 1, flexBasis: '0px', minHeight: '0px' },
  list: { position: 'absolute', left: '0px', right: '0px', top: '0px', bottom: '0px' },
  search: { height: '48px', fontSize: '16px', color: colors.bright, '-x-placeholder-color': colors.dim, backgroundColor: 'transparent' },
  row: { display: 'flex', flexDirection: 'column', gap: '5px', paddingTop: '15px', paddingBottom: '15px', borderBottomWidth: '1px', borderBottomColor: colors.border },
  title: { fontSize: '16px', lineHeight: '22px', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: colors.bright },
  note: { fontSize: '13px', lineHeight: '18px', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: colors.dim },
  heading: { fontSize: '14px', color: colors.blue, marginTop: '24px', marginBottom: '6px' },
} as const)
