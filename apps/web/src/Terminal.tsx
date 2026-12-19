import { useEffect, useRef, useState } from 'react'
import { Terminal as Console } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { parseSSEFrames } from '../../lynx/src/data/index.js'
import type { Session } from './api.js'

interface Props {
  threadId: string
  session: Session
}

// Use the bridge's authenticated stream directly. Embedding the native terminal
// page would put the pairing token in the browser's location/history.
export default function Terminal({ threadId, session }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState('Opening terminal…')
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [line, setLine] = useState('')
  const write = useRef<(text: string) => void>(undefined)
  useEffect(() => {
    const element = host.current!
    const term = new Console({
      fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: 14, scrollback: 2000,
      theme: { background: '#121110', foreground: '#efebdf', cursor: '#8db8e8' },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(element)
    const cancel = new AbortController()
    const base = `${session.baseUrl}/api/terminal/`
    const headers = { Authorization: `Bearer ${session.token}` }
    const post = async (route: string, args: object = {}) => {
      const response = await fetch(base + route, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, redirect: 'error',
        body: JSON.stringify({ threadId, ...args }), signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(15000)]),
      })
      if (!response.ok) throw new Error()
    }
    let queue = Promise.resolve()
    const enqueue = (route: string, args: object) => {
      queue = queue.then(() => post(route, args)).catch(() => {
        if (!cancel.signal.aborted) setStatus('Terminal input not confirmed. Check the session before retrying.')
      })
    }
    const resize = new ResizeObserver(() => fit.fit())
    async function connect() {
      setStatus('Opening terminal…')
      setFailed(false)
      try {
        await post('start')
        if (cancel.signal.aborted) return
        fit.fit()
        const size = ({ cols, rows }: { cols: number; rows: number }) => enqueue('resize', { cols, rows })
        size(term)
        term.onResize(size)
        resize.observe(element)
        const response = await fetch(`${base}stream?threadId=${encodeURIComponent(threadId)}&after=0`, {
          headers: { ...headers, Accept: 'text/event-stream' }, cache: 'no-store', redirect: 'error', signal: cancel.signal,
        })
        if (!response.ok || !response.body || cancel.signal.aborted) throw new Error()
        write.current = data => enqueue('input', { data })
        setReady(true)
        setStatus('')
        term.onData(data => write.current?.(data))
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
        let buffer = ''
        while (!cancel.signal.aborted) {
          const { value, done } = await reader.read()
          if (cancel.signal.aborted) return
          const parsed = parseSSEFrames(buffer + (value ?? ''), done)
          buffer = parsed.remainder
          for (const frame of parsed.frames) {
            if (frame.event === 'exit') { setStatus('Terminal ended.'); return }
            if (frame.event !== 'chunk') continue
            const chunk = JSON.parse(frame.data)
            if (typeof chunk.data === 'string') term.write(chunk.data)
          }
          if (done) throw new Error()
        }
      } catch {
        if (!cancel.signal.aborted) setStatus('Terminal disconnected.')
      } finally {
        if (!cancel.signal.aborted) {
          cancel.abort()
          resize.disconnect()
          write.current = undefined
          setReady(false)
          setFailed(true)
        }
      }
    }
    void connect()
    return () => { cancel.abort(); write.current = undefined; resize.disconnect(); term.dispose() }
  }, [attempt, session, threadId])

  return <section className="terminal" aria-label="Agent terminal">
    {status && <div role="status">{status} {failed && <button onClick={() => setAttempt(n => n + 1)}>Reconnect</button>}</div>}
    <div ref={host} className="terminal-screen" />
    <form onSubmit={e => {
      e.preventDefault()
      if (!write.current) return
      write.current(line + '\r')
      setLine('')
    }}>
      <input value={line} aria-label="Message for terminal agent" autoComplete="off" autoCapitalize="off" spellCheck={false}
        placeholder="Type for the agent" onChange={e => setLine(e.target.value)} />
      <button disabled={!ready}>Enter</button>
      <button disabled={!ready} type="button" onClick={() => write.current?.('\x1b')}>Esc</button>
    </form>
  </section>
}
