import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pairing } from './Pairing.js'
import { Remote } from './Remote.js'
import { leaveRemote } from '../../lynx/src/data/remote.js'
import { Sidebar } from './Sidebar.js'
import { Chat, type Destination } from './Chat.js'
import { createBridgeClient } from './api.js'
import type { Session } from './api.js'
import { WorkspaceTools } from './WorkspaceTools.js'

const Room = lazy(() => import('./Room.js'))

export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [destination, setDestination] = useState<Destination | null>(null)
  const [chatKey, setChatKey] = useState(0)
  const [connected, setConnected] = useState(true)
  const [ended, setEnded] = useState(false)
  const [retry, setRetry] = useState(0)
  const [checking, setChecking] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [textSize, setTextSize] = useState(16)
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 900px)').matches)
  const [railVersion, setRailVersion] = useState(0)
  const [current, setCurrent] = useState({ id: '', running: false })
  const onActive = useCallback((id: string, running: boolean) => setCurrent({ id, running }), [])

  useEffect(() => {
    const media = matchMedia('(max-width: 900px)')
    const resize = () => { setCompact(media.matches); setSidebarOpen(false) }
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])

  const showRail = () => compact ? setSidebarOpen(true) : setCollapsed(false)
  const hideRail = () => compact ? setSidebarOpen(false) : setCollapsed(true)
  // One stable client per pairing — navigation never rebuilds it.
  const client = useMemo(() => {
    if (!session) return null
    return createBridgeClient({
      baseUrl: session.baseUrl,
      token: session.token,
    })
  }, [session])

  // Continuous health: every 10s while healthy, every 3s while offline. Nothing here is
  // ever permanently Connected — the indicator is only as fresh as the last probe.
  const connectedRef = useRef(true)
  useEffect(() => {
    if (!client) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const probe = async () => {
      let healthy = false
      try {
        await client.health()
        healthy = true
      } catch (error) {
        if (!stopped && import.meta.env.MODE === 'remote' && (error as {kind?: string})?.kind === 'unauthorized') {
          setEnded(true)
          setSession(null)
          newChat()
          setCollapsed(false)
          return
        }
      }
      if (stopped) return
      setChecking(false)
      if (healthy !== connectedRef.current) {
        connectedRef.current = healthy
        setConnected(healthy)
        if (healthy) setRailVersion(version => version + 1) // reconnects refresh the roster
      }
      timer = setTimeout(() => void probe(), healthy ? 10_000 : 3_000)
    }
    void probe()
    return () => { stopped = true; if (timer) clearTimeout(timer) }
  }, [client, retry])

  const newChat = useCallback(() => {
    setDestination(null)
    setCurrent({ id: '', running: false })
    setSidebarOpen(false)
    setChatKey(key => key + 1)
  }, [])

  const openThread = useCallback((id: string, title: string) => {
    setSidebarOpen(false)
    if (destination?.id === id || current.id === id) return
    setCurrent({ id, running: false })
    setDestination({ id, title })
    setChatKey(key => key + 1)
  }, [destination, current.id])

  // Ctrl+K focuses search, Ctrl+N starts a new chat.
  useEffect(() => {
    if (!session) return
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || document.querySelector('dialog[open]')) return
      if (event.key === 'k' || event.key === 'K') {
        event.preventDefault()
        if (compact) setSidebarOpen(true)
        else setCollapsed(false)
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.rail-search')?.focus())
      }
      if (event.key === 'n' || event.key === 'N') {
        event.preventDefault()
        newChat()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [session, newChat, compact])

  // Escape closes the mobile sidebar.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) setSidebarOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!session) {
    if (import.meta.env.MODE === 'remote') return <Remote ended={ended} connect={next => {
      setEnded(false)
      setSession(next)
      setConnected(true)
      connectedRef.current = true
    }} />
    return <Pairing onConnected={next => { setSession(next); setConnected(true); connectedRef.current = true }} />
  }

  const tools = <WorkspaceTools session={session} connected={connected} checking={checking} size={textSize} setSize={setTextSize}
    reconnect={() => { setChecking(true); setRetry(n => n + 1); setRailVersion(n => n + 1) }}
    disconnect={() => { if (import.meta.env.MODE === 'remote') leaveRemote(session); setSession(null); newChat(); setCollapsed(false) }} />
  return (
    <div className={`app${collapsed ? ' collapsed' : ''}`} style={{ '--reading-size': `${textSize}px` } as React.CSSProperties}>
      {sidebarOpen ? <div className="backdrop" onClick={() => setSidebarOpen(false)} /> : null}
      {client ? (
        <Sidebar
          client={client}
          activeId={current.id}
          running={current.running}
          onOpen={openThread}
          onNew={newChat}
          connected={connected}
          open={sidebarOpen}
          onClose={hideRail}
          version={railVersion}
        />
      ) : null}
      <main className="workspace" inert={compact && sidebarOpen}>
        {client && destination?.id.startsWith('room:') ? (
          <Suspense fallback={<div className="opening" role="status"><i className="blocks" />Opening room…</div>}>
            <Room key={chatKey} client={client} session={session} destination={destination} onMenu={showRail} tools={tools} />
          </Suspense>
        ) : client ? (
          <Chat key={chatKey} client={client} session={session} destination={destination}
            onNew={newChat}
            onMenu={showRail} tools={tools} onActive={onActive}
            onRunFinished={() => setRailVersion(version => version + 1)} />
        ) : null}
      </main>
    </div>
  )
}
