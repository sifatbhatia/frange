import { Children, type ReactNode, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { buildDocument } from '../../mobile/src/lib/card-document.js'
import type { Session } from './api.js'
import { BrowserFrame, type BrowserPayload } from './BrowserFrame.js'
import { activityContent } from '../../lynx/src/ui/store.js'
import { comparison, type Comparison } from '../../lynx/src/ui/scale.js'
import { parseSmartLinks } from '../../lynx/src/ui/smartLinks.js'
import type { FilePosition } from '../../lynx/src/data/index.js'
import { Icon } from './Controls.js'

export function Copy({ text }: { text: string }) {
  const [status, setStatus] = useState('Copy')
  useEffect(() => {
    if (status === 'Copy') return
    const timer = setTimeout(() => setStatus('Copy'), 1800)
    return () => clearTimeout(timer)
  }, [status])
  return <button className="copy-btn" onClick={async () => {
    try { await navigator.clipboard.writeText(text); setStatus('Copied') }
    catch { setStatus('Select to copy') }
  }} aria-label={status} title={status}><Icon name={status === 'Copied' ? 'check' : 'copy'} size={13} /><span>{status}</span></button>
}

// Only the host constructs authenticated URLs. A card never receives a session,
// and asset markup can't choose an origin, headers or a redirect destination.
function useAsset(session: Session, path: string) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    let previous = ''
    setUrl('')
    setFailed(false)
    const read = async () => {
      try {
        const res = await fetch(`${session.baseUrl.replace(/\/$/, '')}${path}`, {
          signal: abort.signal, redirect: 'error', cache: 'no-store',
          headers: { Authorization: `Bearer ${session.token}` },
        })
        if (!res.ok) throw new Error()
        const blob = await res.blob()
        if (abort.signal.aborted) return
        if (blob.size) {
          const next = URL.createObjectURL(blob)
          if (previous) URL.revokeObjectURL(previous)
          previous = next
          setUrl(next)
          setFailed(false)
        }
      } catch {
        if (!abort.signal.aborted) setFailed(true)
      }
    }
    void read()
    return () => { abort.abort(); if (previous) URL.revokeObjectURL(previous) }
  }, [session, path, attempt])
  return { url, failed, retry: () => retry(n => n + 1) }
}

function Asset({ session, id, params, label }: { session: Session; id: string; params: URLSearchParams; label: string }) {
  const { url, failed, retry } = useAsset(session, `/api/media/${encodeURIComponent(id)}`)
  const name = params.get('n') || label || 'Attachment'
  const mime = params.get('t') ?? ''
  if (failed) return <button className="asset" onClick={retry}>Retry {name}</button>
  if (!url) return <span className="asset">Loading {name}…</span>
  return <span className="asset">
    {mime.startsWith('image/') && <img src={url} alt={name} />}
    {mime.startsWith('audio/') && <audio controls src={url} />}
    {mime.startsWith('video/') && <video controls src={url} />}
    <a download={name} href={url}>Save {name}</a>
  </span>
}

function media(session: Session, source: string, label: string) {
  const match = /^frange-media:([\w-]+)(?:\?(.*))?$/.exec(source)
  return match ? <Asset key={source} session={session} id={match[1]} label={label} params={new URLSearchParams(match[2])} /> : label
}

export type OpenFile = (file: FilePosition) => void

export function smartFileText(children: ReactNode, openFile?: OpenFile): ReactNode {
  if (!openFile) return children
  return Children.map(children, child => typeof child === 'string'
    ? parseSmartLinks(child).map((part, i) => part.kind === 'file'
      ? <button key={i} type="button" className="smart-file-link" onClick={() => openFile(part)}>{part.text}</button>
      : part.text)
    : child)
}

function Code({ language, value, openFile }: { language: string; value: string; openFile?: OpenFile }) {
  const [expanded, setExpanded] = useState(false)
  const long = value.split('\n').length > 30
  return <div className="code-block">
    <div><span>{language || 'Code'}</span><Copy text={value} /></div>
    <pre><code>{smartFileText(long && !expanded ? value.split('\n', 30).join('\n') : value, openFile)}</code></pre>
    {long && <button onClick={() => setExpanded(!expanded)}>{expanded ? 'Collapse' : 'Show all lines'}</button>}
  </div>
}

function markdownFile(href: string): FilePosition | undefined {
  let decoded: string
  try { decoded = decodeURIComponent(href) } catch { return }
  const input = decoded.includes(' ') && !decoded.startsWith('file://') ? '"' + decoded + '"' : decoded
  const parts = parseSmartLinks(input)
  const file = parts.find(part => part.kind === 'file')
  if (file?.kind === 'file' && parts.every(part => part === file || part.text === '"')) {
    return file
  }
}

export const Prose = memo(function Prose({ text, session, openFile }: { text: string; session: Session; openFile?: OpenFile }) {
  const components = useMemo<Components>(() => ({
    a: ({ href, children }) => {
      if (href?.startsWith('frange-media:')) return media(session, href, String(children))
      if (href && /^(?:https?:|mailto:)/i.test(href)) {
        return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
      }
      if (href && openFile) {
        const file = markdownFile(href)
        if (file) return <button type="button" className="smart-file-link" onClick={() => openFile(file)}>{children}</button>
      }
      return <>{children}</>
    },
    p: ({ children }) => <p>{smartFileText(children, openFile)}</p>,
    li: ({ children }) => <li>{smartFileText(children, openFile)}</li>,
    em: ({ children }) => <em>{smartFileText(children, openFile)}</em>,
    strong: ({ children }) => <strong>{smartFileText(children, openFile)}</strong>,
    code: ({ children }) => <code>{smartFileText(children, openFile)}</code>,
    img: ({ src, alt }) => typeof src === 'string' ? media(session, src, alt || 'Image') : alt,
    table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
    pre: ({ node, children }) => {
      const code = node?.children[0]
      if (code?.type !== 'element' || code.tagName !== 'code') return <pre>{children}</pre>
      const language = String(code.properties.className || '').replace(/^language-/, '')
      const value = code.children.map(part => part.type === 'text' ? part.value : '').join('').replace(/\n$/, '')
      return <Code language={language} value={value} openFile={openFile} />
    },
  }), [session, openFile])
  return <div className="prose"><Markdown components={components} remarkPlugins={[remarkGfm]}
    urlTransform={(url, attribute) => /^(?:https?:\/\/|mailto:|frange-media:)/i.test(url) ||
      (attribute === 'href' && openFile && markdownFile(url)) ? url : ''}>{text}</Markdown></div>
})

interface Payload extends BrowserPayload {
  status?: string; initialHeight?: number; html?: string; error?: string
}

function Card({ payload, onSuggest }: { payload: Payload; onSuggest: (text: string) => void }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(Math.min(1600, Math.max(60, Number(payload.initialHeight) || 180)))
  const [error, setError] = useState(false)
  const [action, setAction] = useState<{ prompt?: string; link?: string }>({})
  const html = useMemo(() => buildDocument(payload), [payload])
  useLayoutEffect(() => {
    setError(false)
    setAction({})
    setHeight(Math.min(1600, Math.max(60, Number(payload.initialHeight) || 180)))
    function receive(event: MessageEvent) {
      if (event.source !== ref.current?.contentWindow || event.origin !== 'null') return
      const msg = event.data
      if (msg?.type === 'cardError') setError(true)
      if (msg?.type === 'resize' && Number.isFinite(msg.height)) setHeight(Math.min(1600, Math.max(60, msg.height)))
      // Require a separate user action outside the untrusted frame. Never
      // submit an agent's suggestion or navigate the host from postMessage.
      if (msg?.type === 'sendPrompt' && typeof msg.text === 'string' && msg.text.trim()) setAction({ prompt: msg.text.slice(0, 8000) })
      if (msg?.type === 'openLink' && typeof msg.url === 'string' && /^https:\/\//i.test(msg.url)) setAction({ link: msg.url })
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [html, payload.initialHeight])
  return <div className="generated">
    <iframe title="Interactive reply" ref={ref} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={html} height={height} />
    {error && <p className="notice">This card ran into a script error, so it may be incomplete.</p>}
    {action.prompt && <button onClick={() => { onSuggest(action.prompt!); setAction({}) }}>Add to draft: {action.prompt}</button>}
    {action.link && <a href={action.link} target="_blank" rel="noopener noreferrer">Open {action.link}</a>}
  </div>
}

function ScaleCard({ control }: { control: Comparison }) {
  const [value, setValue] = useState(control.read)
  return <section className="comparison">
    <label>
      <span>{control.label}</span><output>{value}</output>
      <input type="range" aria-label={control.label} min={control.min} max={control.max} step={control.step} value={value}
        onChange={event => { control.choose(event.currentTarget.valueAsNumber); setValue(control.read()) }} />
    </label>
    {control.rows.map((row, i) => <div key={i}>
      <span>{row.label}</span><strong>{(row.rate * value).toFixed(2)} {control.unit}</strong>
    </div>)}
    {control.building && <small role="status">Comparing...</small>}
  </section>
}

export function Activity({ text, browser, session, threadId, live, onSuggest }: {
  text: string; browser: boolean; session: Session; threadId: string; live: boolean; onSuggest: (text: string) => void
}) {
  const payload = useMemo<Payload | null>(() => activityContent(text), [text])
  if (!payload) return <p className="notice">Unreadable activity.</p>
  if (browser) return <BrowserFrame key={payload.sessionId} session={session} payload={payload} live={live} />
  const control = comparison(session, threadId, payload)
  if (control) return <ScaleCard key={control.key} control={control} />
  if (payload.status === 'building') return <div className="work-status"><i className="blocks" />Building card…</div>
  if (payload.status === 'error' || typeof payload.html !== 'string') return <p className="notice">This card could not be displayed.</p>
  return <Card payload={payload} onSuggest={onSuggest} />
}
