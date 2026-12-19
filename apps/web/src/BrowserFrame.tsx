import { useEffect, useRef, useState } from 'react'
import type { Session } from './api.js'

export interface BrowserPayload {
  sessionId?: string
  active?: boolean
  interactive?: boolean
  title?: string
  snapshotUrl?: string
}

interface Props {
  session: Session
  payload: BrowserPayload
  live: boolean
}

// Never pass an agent-supplied URL to an authenticated fetch. Older steps use
// a registered media id, newer ones have a per-browser snapshot endpoint.
function savedPath(base: string, path?: string) {
  if (typeof path !== 'string') return ''
  const endpoint = path.split('?')[0]
  return endpoint === `${base}/snapshot` || /^\/api\/media\/[\w-]+$/.test(endpoint) ? path : ''
}

export function BrowserFrame({ session, payload, live }: Props) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [closed, setClosed] = useState(false)
  const [inputError, setInputError] = useState('')
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<AbortController | null>(null)
  const id = payload.sessionId || 'latest'
  const base = `/api/browser/live/${encodeURIComponent(id)}`
  const saved = savedPath(base, payload.snapshotUrl)
  const active = live && payload.active === true && !closed
  const refresh = active && expanded
  const control = active && payload.interactive !== false && id !== 'latest'
  const caption = typeof payload.title === 'string' ? payload.title : 'Browser'
  const valid = typeof id === 'string' && id !== '.' && id !== '..'

  useEffect(() => {
    if (!valid) return
    const abort = new AbortController()
    let seq = -1
    let timer: ReturnType<typeof setTimeout>
    const read = async () => {
      if (active && document.hidden) { timer = setTimeout(read, 1000); return }
      const options: RequestInit = {
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(12000)]),
        headers: { Authorization: `Bearer ${session.token}` }, cache: 'no-store', redirect: 'error',
      }
      const frame = `${base}/frame`
      const query = `?after=${seq}&wait=1500${refresh ? '&refresh=1' : ''}`
      let delay = 150
      try {
        const path = active ? frame + query : saved || frame
        let response = await fetch(session.baseUrl + path, options)
        if (!active && saved && !response.ok) response = await fetch(session.baseUrl + frame, options)
        if (response.status === 410 && active) { setClosed(true); return }
        if (response.status !== 304 && response.status !== 204) {
          if (!response.ok) throw new Error()
          const blob = await response.blob()
          if (!blob.size) throw new Error()
          const next = response.headers.get('X-Browser-Seq')
          if (next !== null && Number.isSafeInteger(Number(next))) seq = Number(next)
          if (!abort.signal.aborted) setUrl(URL.createObjectURL(blob))
        }
        if (!abort.signal.aborted) setError(false)
      } catch {
        if (!abort.signal.aborted) setError(true)
        delay = 2500
      }
      if (active && !abort.signal.aborted) timer = setTimeout(read, delay)
    }
    void read()
    return () => { abort.abort(); clearTimeout(timer) }
  }, [valid, session, base, saved, active, refresh, retry])
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  useEffect(() => {
    if (expanded && !dialog.current?.open) dialog.current?.showModal()
    return () => { input.current?.abort(); input.current = null }
  }, [expanded, control])

  async function act(body: object) {
    if (!control || !expanded || input.current) return
    const request = new AbortController()
    input.current = request
    setBusy(true)
    setInputError('')
    try {
      const result = await fetch(`${session.baseUrl}${base}/input`, {
        method: 'POST', redirect: 'error', body: JSON.stringify(body),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
        headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
      })
      if (result.status === 410) setClosed(true)
      if (!result.ok || request.signal.aborted) throw new Error()
      return true
    } catch {
      if (!request.signal.aborted) setInputError('Could not confirm this action. Check the browser before retrying.')
    } finally {
      if (input.current === request) input.current = null
      setBusy(false)
    }
  }

  if (!valid) return <p className="notice">Browser view unavailable.</p>
  return <figure className="browser-frame">
    <figcaption>
      <span>{caption} · {active ? 'Live' : 'Snapshot'}</span>
      <button disabled={!url} onClick={() => setExpanded(true)}>{control ? 'Take over' : 'Expand'}</button>
    </figcaption>
    {url && <img src={url} alt="Browser view" />}
    {error && <button onClick={() => setRetry(n => n + 1)}>Retry browser view</button>}
    {!url && !error && <div className="work-status">Loading browser view…</div>}
    {expanded && <dialog ref={dialog} className="browser-dialog" aria-label="Browser view" onClose={() => setExpanded(false)}>
      <header>
        {control && <>
          <button disabled={busy} onClick={() => void act({ type: 'back' })}>Back</button>
          <button disabled={busy} onClick={() => void act({ type: 'reload' })}>Reload</button>
        </>}
        <span>{control ? caption : 'Read-only snapshot'}</span>
        <button autoFocus onClick={() => dialog.current?.close()}>Done</button>
      </header>
      <div className="browser-stage">
        <img src={url} alt="Expanded browser" draggable={false} onClick={event => {
          const box = event.currentTarget.getBoundingClientRect()
          void act({ type: 'click', button: 'left', nx: (event.clientX - box.left) / box.width, ny: (event.clientY - box.top) / box.height })
        }} />
      </div>
      {inputError && <p role="alert" className="error-text">{inputError}</p>}
      {control && <form onSubmit={async event => {
        event.preventDefault()
        if (text && await act({ type: 'type', text })) setText('')
      }}>
        <input aria-label="Text for browser" placeholder="Type into focused field" value={text} disabled={busy} onChange={e => setText(e.target.value)} />
        <button disabled={busy || !text}>Type</button>
        <button type="button" disabled={busy} onClick={() => void act({ type: 'key', key: 'Enter' })}>Enter</button>
        {[-420, 420].map(deltaY => <button key={deltaY} type="button" aria-label={deltaY < 0 ? 'Scroll up' : 'Scroll down'}
          disabled={busy} onClick={() => void act({ type: 'wheel', nx: .5, ny: .5, deltaY })}>{deltaY < 0 ? '↑' : '↓'}</button>)}
      </form>}
    </dialog>}
  </figure>
}
