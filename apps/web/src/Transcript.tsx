import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { transcriptRows } from './api.js'
import type { Segment } from '../../lynx/src/ui/store.js'
import { PromptCard } from './PromptCard.js'
import type { BridgeClient, Session } from './api.js'
import { Icon, Lockup } from './Controls.js'
import { Activity, Copy, Prose, smartFileText, type OpenFile } from './RichContent.js'
import { waves } from '../../lynx/src/brand/companion.js'
import { redactRawJson, toolLines, toolTitle } from '../../lynx/src/ui/toolPresentation.js'
import { parseSmartLinks } from '../../lynx/src/ui/smartLinks.js'

type Tool = Extract<Segment, { kind: 'tool' }>

interface FilePreviewState {
  loading: boolean
  error?: string
  name?: string
  displayPath?: string
  kind?: string
  content?: string
  mediaUrl?: string
  line?: number | null
  endLine?: number | null
}

function InAppFileDrawer({ preview, onClose }: { preview: FilePreviewState; onClose: () => void }) {
  const lines = useMemo(() => (preview.content ? preview.content.split('\n') : []), [preview.content])
  const highlight = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { highlight.current?.scrollIntoView({ block: 'center' }) }, [preview])
  return <aside className="file-drawer" role="dialog" aria-label={preview.name ?? 'File preview'}
    style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: 'min(620px, 92vw)', background: 'var(--bg, #111)',
      borderLeft: '1px solid var(--border, #333)', zIndex: 90, display: 'flex', flexDirection: 'column', padding: 16 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>{preview.name ?? 'File'}</div>
        {preview.displayPath && <div style={{ fontSize: 12, opacity: 0.7, overflow: 'hidden', textOverflow: 'ellipsis' }}>{preview.displayPath}</div>}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        {preview.content && <Copy text={preview.content} />}
        <button type="button" onClick={onClose}>Close</button>
      </div>
    </div>
    <div style={{ flex: 1, overflow: 'auto', fontFamily: 'monospace', fontSize: 12.5, lineHeight: 1.5 }}>
      {preview.loading && <div>Loading file…</div>}
      {preview.error && <div className="error">{preview.error}</div>}
      {!preview.loading && !preview.error && preview.kind === 'image' && preview.mediaUrl &&
        <img src={preview.mediaUrl} alt={preview.name ?? 'Image preview'} style={{ maxWidth: '100%', borderRadius: 8 }} />}
      {!preview.loading && !preview.error && preview.kind === 'code' && lines.map((text, idx) => {
        const ln = idx + 1
        const hi = Boolean(preview.line && ln >= preview.line && ln <= (preview.endLine ?? preview.line))
        return <div key={ln} ref={ln === preview.line ? highlight : undefined} style={{ display: 'flex', gap: 10, padding: '0 6px', background: hi ? 'rgba(255, 204, 0, 0.16)' : undefined }}>
          <span style={{ opacity: 0.45, userSelect: 'none', minWidth: 36, textAlign: 'right' }}>{ln}</span>
          <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{text || ' '}</span>
        </div>
      })}
      {!preview.loading && !preview.error && preview.kind === 'binary' &&
        <div>Binary file preview is not supported in-app.</div>}
    </div>
  </aside>
}

function ToolDetails({ entry, client, session, sessionId, onOpenFile }: {
  entry: Tool; client: BridgeClient; session: Session; sessionId: string; onOpenFile?: (path: string, line?: number, endLine?: number) => void
}) {
  const [result, setResult] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [raw, setRaw] = useState(false)
  const [expandedLines, setExpandedLines] = useState<Record<number, boolean>>({})
  useEffect(() => {
    if (!entry.pending || !sessionId) return
    let current = true
    setFailed(false)
    void client.toolResult(sessionId, entry.id).then(data => {
      if (current) setResult(data.content ?? '')
    }).catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [client, entry.id, entry.pending, sessionId, retry])
  const output = entry.pending ? result : entry.result
  const lines = useMemo(() => toolLines(entry.name, entry.args, output), [entry.name, entry.args, output])
  const stateLabel = entry.status === 'running' ? 'Running' : failed || lines.some(line => line.kind === 'error') ? 'Failed' : 'Done'
  return <div className="work-item">
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
      <span className="tool-name">{toolTitle(entry.name)}</span>
      <span className="tool-state" style={{ fontSize: 11, opacity: 0.7 }}>{stateLabel}</span>
    </div>
    {lines.map((line, i) => {
      const expanded = Boolean(expandedLines[i])
      const shownText = expanded && line.fullText ? line.fullText : line.text
      const canExpand = Boolean(line.fullText && line.fullText.length > line.text.length)
      return <div key={i} className="tool-line">
        {line.label && <span className="tool-label" style={{ fontWeight: 600, marginRight: 6 }}>{line.label}</span>}
        {line.kind === 'markdown' ? <Prose text={shownText} session={session}
          openFile={file => onOpenFile?.(file.path, file.line, file.endLine)} /> : line.fileRef && onOpenFile ? (
          <button type="button" className="smart-file-link" onClick={() => onOpenFile(line.fileRef!.path, line.fileRef!.line, line.fileRef!.endLine)}
            style={{ background: 'none', border: 'none', padding: 0, color: 'var(--accent, #6ea8fe)', textDecoration: 'underline', cursor: 'pointer', textAlign: 'left' }}>
            {shownText}
          </button>
        ) : <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{shownText}</div>}
        {line.detail && <div className="tool-detail">{line.detail}</div>}
        {(canExpand || line.copyable) && <div style={{ display: 'flex', gap: 8, marginTop: 4, fontSize: 12 }}>
          {canExpand && <button type="button" onClick={() => setExpandedLines(prev => ({ ...prev, [i]: !prev[i] }))}>
            {expanded ? 'Show less' : `Show full ${line.label?.toLowerCase() ?? 'text'}`}
          </button>}
          {line.copyable && <Copy text={line.fullText ?? line.text} />}
        </div>}
      </div>
    })}
    {failed ? <button onClick={() => setRetry(n => n + 1)}>Retry output</button> :
      !output && <div>{entry.pending && output === undefined ? 'Loading output…' : entry.status === 'running' ? 'Running…' : 'No output'}</div>}
    <button className="tool-raw" aria-expanded={raw} onClick={() => setRaw(!raw)}>{raw ? 'Hide' : 'Show'} raw details</button>
    {raw && <div><span>{entry.name}</span>{entry.args && <pre>{redactRawJson(entry.args)}</pre>}{output && <pre>{redactRawJson(output)}</pre>}</div>}
  </div>
}

function ReasoningWithLinks({ text, onOpenFile }: { text: string; onOpenFile?: (path: string, line?: number, endLine?: number) => void }) {
  const segs = useMemo(() => parseSmartLinks(text), [text])
  return <>{segs.map((seg, idx) => {
    if (seg.kind === 'file' && onOpenFile) {
      return <button key={idx} type="button" className="smart-file-link"
        onClick={() => onOpenFile(seg.path, seg.line, seg.endLine)}
        style={{ background: 'none', border: 'none', padding: 0, color: 'var(--accent, #6ea8fe)', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>
        {seg.text}
      </button>
    }
    if (seg.kind === 'url') {
      return <a key={idx} href={seg.url} target="_blank" rel="noopener noreferrer">{seg.text}</a>
    }
    return <span key={idx}>{seg.text}</span>
  })}</>
}

function toolSummary(entries: Segment[]): string {
  const tools = entries.filter(entry => entry.kind === 'tool')
  const running = tools.some(entry => entry.kind === 'tool' && entry.status === 'running')
  if (!tools.length) return 'Reasoning'
  const names = [...new Set(tools.map(entry => entry.kind === 'tool' ? toolTitle(entry.name) : ''))]
  return `${running ? 'Working' : 'Worked'} — ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`
}

function Work({ entries, client, session, sessionId, onOpenFile }: {
  entries: Segment[]; client: BridgeClient; session: Session; sessionId: string; onOpenFile?: (path: string, line?: number, endLine?: number) => void
}) {
  const [opened, setOpened] = useState(false)
  return <details className="work" onToggle={event => { if (event.currentTarget.open) setOpened(true) }}>
    <summary>{toolSummary(entries)}<Icon name="next" size={13} /></summary>
    {opened && entries.map(entry => entry.kind === 'tool'
      ? <ToolDetails entry={entry} client={client} session={session} sessionId={sessionId} onOpenFile={onOpenFile} key={entry.id} />
      : <div className="work-item reasoning" key={entry.id}><ReasoningWithLinks text={entry.text} onOpenFile={onOpenFile} /></div>)}
  </details>
}

export const Message = memo(function Message({ row, speaker, session, room, openFile }: {
  row: Extract<Segment, { kind: 'message' }>; speaker: string; session: Session; room?: boolean; openFile?: OpenFile
}) {
  const user = row.role === 'user'
  return <div className={`msg ${user ? 'user' : 'assistant'}`} role="group" aria-label={user ? 'You' : speaker}>
    {room && !user && <div className="msg-label"><span>{speaker}</span></div>}
    {user ? <><Icon name="next" size={14} className="user-mark" /><span>{smartFileText(row.text, openFile)}</span></> : <Prose text={row.text} session={session} openFile={openFile} />}
    {row.media && <Prose text={row.media} session={session} />}
    {row.reactions?.length ? <div>{row.reactions.join(' ')}</div> : null}
    {row.streaming && <span className="typing" aria-label="streaming" />}
    {row.text && <Copy text={row.text} />}
  </div>
})

interface TranscriptProps {
  segments: Segment[]
  client: BridgeClient
  threadId: string
  sessionId: string
  session: Session
  speaker: string
  running: boolean
  live: boolean
  onSuggest: (text: string) => void
  onPromptAnswered: (id: string) => void
}

function Greeting() {
  const [wave, setWave] = useState(0)
  return <div className="empty-chat">
    <Lockup />
    <time>{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</time>
    <button className="wave" aria-label="Wave to Interfrange" title="Say hi"
      onClick={() => setWave(i => i + 1)}>
      <span key={wave} className={wave ? 'wave-reply' : undefined}>{waves[wave % waves.length]}</span>
    </button>
  </div>
}

export function Transcript(props: TranscriptProps) {
  if (!props.segments.length && !props.running) {
    return <Greeting />
  }
  return <Conversation {...props} />
}

function Conversation({ segments, client, session, sessionId, speaker, live, threadId, onPromptAnswered, onSuggest }: TranscriptProps) {
  const rows = useMemo(() => transcriptRows(segments), [segments])
  const [first, setFirst] = useState(() => Math.max(0, rows.length - 60))
  const start = Math.min(first, Math.max(0, rows.length - 60))
  const list = useRef<HTMLDivElement>(null)
  const anchor = useRef<{ row: Element; y: number } | null>(null)
  const [filePreview, setFilePreview] = useState<FilePreviewState | null>(null)
  const previewRequest = useRef<AbortController>(null)
  const closeFile = useCallback(() => {
    previewRequest.current?.abort()
    setFilePreview(null)
  }, [])
  useEffect(() => {
    closeFile()
    return () => previewRequest.current?.abort()
  }, [client, threadId, closeFile])
  const openPosition = useCallback<OpenFile>(file => {
    previewRequest.current?.abort()
    const request = new AbortController()
    previewRequest.current = request
    const { path, line, endLine } = file
    setFilePreview({ loading: true, name: path.split(/[\\\\/]/).pop() ?? path, displayPath: path, line, endLine })
    void client.readFile(threadId, file, request.signal).then(data => {
      if (!request.signal.aborted) setFilePreview({
        loading: false, name: data.name, displayPath: data.displayPath, content: data.content,
        kind: data.content !== undefined ? 'code' : 'binary', line, endLine,
      })
    }).catch(error => {
      if (!request.signal.aborted) setFilePreview({ loading: false, name: path,
        error: error?.status === 403 ? 'This conversation does not have access to the file.' : 'The host could not open this file.' })
    })
  }, [client, threadId])
  const openFile = useCallback((path: string, line?: number, endLine?: number) => {
    openPosition({ path, line, endLine })
  }, [openPosition])
  function earlier() {
    const row = list.current?.children[1]
    if (row) anchor.current = { row, y: row.getBoundingClientRect().top }
    setFirst(Math.max(0, start - 60))
  }
  useLayoutEffect(() => {
    const el = list.current?.parentElement
    const saved = anchor.current
    if (saved && el) el.scrollTop += saved.row.getBoundingClientRect().top - saved.y
    anchor.current = null
  }, [first])
  return (
    <div className="transcript" ref={list}>
      {filePreview && <InAppFileDrawer preview={filePreview} onClose={closeFile} />}
      {start > 0 && <button className="earlier" onClick={earlier}>Load earlier messages ({start})</button>}
      {rows.slice(start).map(row => {
        if (row.kind === 'work') {
          return <Work entries={row.entries} client={client} session={session} sessionId={sessionId} onOpenFile={openFile} key={row.id} />
        }
        if (row.kind === 'tool') {
          if (row.prompt) {
            if (!live || row.status !== 'running') return null
            const kind = row.name === 'hermes_prompt_approval' ? 'approval' : 'clarify'
            return (
              <PromptCard key={row.id} client={client} threadId={threadId} kind={kind}
                args={row.prompt} onAnswered={() => onPromptAnswered(row.id)} />
            )
          }
          return (
            <details className="work" key={row.id}>
              <summary>{toolTitle(row.name)}{row.status === 'running' ? ' — running…' : ''}</summary>
              <ToolDetails entry={row} client={client} session={session} sessionId={sessionId} onOpenFile={openFile} />
            </details>
          )
        }
        if (row.role === 'card' || row.role === 'browser') {
          return <Activity key={row.id} text={row.text} browser={row.role === 'browser'} session={session} threadId={threadId} live={live} onSuggest={onSuggest} />
        }
        if (row.role === 'notice') {
          return <p className="notice" key={row.id}>{row.text}{row.detail ? ` — ${row.detail}` : ''}</p>
        }
        if (row.role === 'reasoning') {
          return <p className="msg reasoning" key={row.id}><ReasoningWithLinks text={row.text} onOpenFile={openFile} /></p>
        }
        return <Message key={row.id} row={row} session={session} speaker={speaker} openFile={openPosition} />
      })}
    </div>
  )
}
