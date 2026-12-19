import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pairing } from './Pairing.js'
import { Sidebar } from './Sidebar.js'
import { Chat, type Destination } from './Chat.js'
import { Room } from './Room.js'
import { createBridgeClient } from './api.js'
import type { Session } from './api.js'

export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [destination, setDestination] = useState<Destination | null>(null)
  const [chatKey, setChatKey] = useState(0)
  const [connected, setConnected] = useState(true)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [railVersion, setRailVersion] = useState(0)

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
      } catch { /* offline */ }
      if (stopped) return
      if (healthy !== connectedRef.current) {
        connectedRef.current = healthy
        setConnected(healthy)
        if (healthy) setRailVersion(version => version + 1) // reconnects refresh the roster
      }
      timer = setTimeout(() => void probe(), healthy ? 10_000 : 3_000)
    }
    void probe()
    return () => { stopped = true; if (timer) clearTimeout(timer) }
  }, [client])

  const newChat = useCallback(() => {
    setDestination(null)
    setSidebarOpen(false)
    setChatKey(key => key + 1)
  }, [])

  const openThread = useCallback((id: string, title: string) => {
    if (destination?.id === id) return
    setDestination({ id, title })
    setChatKey(key => key + 1)
  }, [destination])

  // Ctrl+K focuses search, Ctrl+N starts a new chat.
  useEffect(() => {
    if (!session) return
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return
      if (event.key === 'k' || event.key === 'K') {
        event.preventDefault()
        if (matchMedia('(max-width: 900px)').matches) setSidebarOpen(true)
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.rail-search')?.focus())
      }
      if (event.key === 'n' || event.key === 'N') {
        event.preventDefault()
        newChat()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [session, newChat])

  // Escape closes the mobile sidebar.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!session) {
    return <Pairing onConnected={next => { setSession(next); setConnected(true); connectedRef.current = true }} />
  }

  return (
    <div className="app">
      {sidebarOpen ? <div className="backdrop" onClick={() => setSidebarOpen(false)} /> : null}
      {client ? (
        <Sidebar
          client={client}
          activeId={destination?.id ?? ''}
          onOpen={openThread}
          onNew={newChat}
          onDisconnect={() => { setSession(null); setDestination(null); setSidebarOpen(false) }}
          connected={connected}
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          version={railVersion}
        />
      ) : null}
      {client && destination?.id.startsWith('room:') ? (
        <Room key={chatKey} client={client} session={session} destination={destination} onMenu={() => setSidebarOpen(true)} />
      ) : client ? (
        <Chat key={chatKey} client={client} session={session} destination={destination}
          onNew={newChat}
          onMenu={() => setSidebarOpen(true)}
          onRunFinished={() => setRailVersion(version => version + 1)} />
      ) : null}
    </div>
  )
}
