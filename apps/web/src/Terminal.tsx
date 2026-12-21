import { useEffect, useRef, useState } from 'react'
import { Terminal as Console } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { parseSSEFrames } from '../../lynx/src/data/index.js'
import type { Session } from './api.js'

interface Props {
  threadId: string
  session: Session
  freebuff: boolean
}

// Use the bridge's authenticated stream directly. Embedding the native terminal
// page would put the pairing token in the browser's location/history.
export default function Terminal({ threadId, session, freebuff }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState('Opening terminal…')
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [line, setLine] = useState('')
  const write = useRef<(text: string) => void>(undefined)
  const stop = useRef<() => void>(undefined)
  const startMode = useRef<'connect' | 'fresh' | 'resume'>('connect')
  function retry(mode: typeof startMode.current) {
    startMode.current = mode
    setAttempt(n => n + 1)
  }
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
    let after = 0
    let stopping = false
    async function readStream() {
      const response = await fetch(`${base}stream?threadId=${encodeURIComponent(threadId)}&after=${after}`, {
        headers: { ...headers, Accept: 'text/event-stream' }, cache: 'no-store', redirect: 'error', signal: cancel.signal,
      })
      if (!response.ok || !response.body) throw Object.assign(new Error(), { status: response.status })
      if (cancel.signal.aborted || stopping) return
      write.current = data => enqueue('input', { data })
      setReady(true)
      setStatus('')
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      try {
        while (!cancel.signal.aborted) {
          const { value, done } = await reader.read()
          if (cancel.signal.aborted) return
          const parsed = parseSSEFrames(buffer + (value ?? ''), done)
          buffer = parsed.remainder
          for (const frame of parsed.frames) {
            if (frame.event === 'exit') { setStatus('Terminal ended.'); return }
            if (frame.event !== 'chunk') continue
            const chunk = JSON.parse(frame.data)
            if (!Number.isSafeInteger(chunk.seq) || chunk.seq <= after || typeof chunk.data !== 'string') continue
            term.write(chunk.data)
            after = chunk.seq
          }
          if (done) throw new Error()
        }
      } finally {
        void reader.cancel().catch(() => {})
      }
    }

    async function connect() {
      setStatus('Opening terminal…')
      setFailed(false)
      try {
        const mode = startMode.current
        startMode.current = 'connect'
        if (mode === 'connect') await post('start')
        else await post('restart', { resume: mode === 'resume' })
        if (cancel.signal.aborted) return
        fit.fit()
        const size = ({ cols, rows }: { cols: number; rows: number }) => enqueue('resize', { cols, rows })
        size(term)
        term.onResize(size)
        resize.observe(element)
        stop.current = async () => {
          if (!write.current) return
          stopping = true
          write.current = undefined
          setReady(false)
          try {
            await post('stop')
            if (cancel.signal.aborted) return
            cancel.abort()
            resize.disconnect()
            setStatus('Terminal stopped.')
            setFailed(true)
          } catch {
            if (!cancel.signal.aborted) {
              setStatus('Stop not confirmed. Reconnect to check the terminal.')
              setFailed(true)
            }
          }
        }
        term.onData(data => write.current?.(data))
        // A lost stream isn't a lost process. Retry only the read and retain
        // xterm's screen and parser state; never repeat input or a restart.
        let failures = 0
        while (!cancel.signal.aborted && !stopping) {
          const previous = after
          try {
            await readStream()
            return
          } catch (failure) {
            if (cancel.signal.aborted || stopping) return
            if (after > previous) failures = 0
            const status = (failure as { status?: number }).status
            if ((status && status < 500) || failures >= 3) throw failure
            write.current = undefined
            setReady(false)
            setStatus('Reconnecting to terminal…')
            await new Promise(resolve => setTimeout(resolve, 500 * 2 ** failures++))
          }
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
    return () => { cancel.abort(); write.current = undefined; stop.current = undefined; resize.disconnect(); term.dispose() }
  }, [attempt, session, threadId])

  return <section className="agent-terminal" aria-label="Agent terminal">
    {status && <div role="status">{status} {failed && <>
      <button onClick={() => retry('connect')}>Reconnect</button>
      <button onClick={() => retry('resume')}>Restart</button>
      <button onClick={() => retry('fresh')}>Start fresh</button>
    </>}</div>}
    <div ref={host} className="terminal-screen" />
    <form onSubmit={e => {
      e.preventDefault()
      if (!write.current) return
      write.current(line + '\r')
      setLine('')
    }}>
      <input ref={input} value={line} aria-label="Message for terminal agent" autoComplete="off" autoCapitalize="off" spellCheck={false}
        placeholder="Type for the agent" onChange={e => setLine(e.target.value)} />
      <button disabled={!ready}>Enter</button>
    </form>
    <div className="terminal-keys" role="group" aria-label="Terminal keys">
      {freebuff && <button disabled={!ready || !!line} title="Prepare /model, then press Enter at an empty prompt"
        onClick={() => { setLine('/model'); input.current?.focus() }}>/model</button>}
      <button disabled={!ready} aria-label="Up" onClick={() => write.current?.('\x1b[A')}>&uarr;</button>
      <button disabled={!ready} aria-label="Down" onClick={() => write.current?.('\x1b[B')}>&darr;</button>
      <button disabled={!ready} onClick={() => write.current?.('\t')}>Tab</button>
      <button disabled={!ready} onClick={() => write.current?.('\x1b')}>Esc</button>
      <button disabled={!ready} onClick={() => stop.current?.()}>Stop</button>
    </div>
  </section>
}
