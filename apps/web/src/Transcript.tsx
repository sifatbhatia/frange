import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { transcriptRows } from './api.js'
import type { Segment } from '../../lynx/src/ui/store.js'
import { PromptCard } from './PromptCard.js'
import type { BridgeClient, Session } from './api.js'
import lockup from '../../../brand/lockup-horizontal.svg'
import { Activity, Copy, Prose } from './RichContent.js'
import { activityContent } from '../../lynx/src/ui/store.js'

type Tool = Extract<Segment, { kind: 'tool' }>

function ToolDetails({ entry, client, sessionId }: { entry: Tool; client: BridgeClient; sessionId: string }) {
  const [result, setResult] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!entry.pending || !sessionId) return
    let current = true
    setFailed(false)
    void client.toolResult(sessionId, entry.id).then(data => {
      if (current) setResult(data.content ?? '')
    }).catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [client, entry.id, entry.pending, sessionId, retry])
  return <div className="work-item">
    <span className="tool-name">{entry.name}</span>
    {entry.args && <pre>{entry.args}</pre>}
    {failed ? <button onClick={() => setRetry(n => n + 1)}>Retry output</button> :
      <pre>{result ?? (entry.pending ? 'Loading output…' : entry.result || (entry.status === 'running' ? 'Running…' : ''))}</pre>}
  </div>
}

function toolSummary(entries: Segment[]): string {
  const tools = entries.filter(entry => entry.kind === 'tool')
  const running = tools.some(entry => entry.kind === 'tool' && entry.status === 'running')
  if (!tools.length) return 'Reasoning'
  const names = [...new Set(tools.map(entry => entry.kind === 'tool' ? entry.name : ''))]
  return `${running ? 'Working' : 'Worked'} — ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`
}

function Work({ entries, client, sessionId }: { entries: Segment[]; client: BridgeClient; sessionId: string }) {
  const [opened, setOpened] = useState(false)
  return <details className="work" onToggle={event => { if (event.currentTarget.open) setOpened(true) }}>
    <summary>{toolSummary(entries)}</summary>
    {opened && entries.map(entry => entry.kind === 'tool'
      ? <ToolDetails entry={entry} client={client} sessionId={sessionId} key={entry.id} />
      : <div className="work-item reasoning" key={entry.id}>{entry.text}</div>)}
  </details>
}

export const Message = memo(function Message({ row, speaker, session }: {
  row: Extract<Segment, { kind: 'message' }>; speaker: string; session: Session
}) {
  const user = row.role === 'user'
  return <div className={`msg ${user ? 'user' : 'assistant'}`}>
    <div className="msg-label">
      <span>{user ? 'You' : speaker}</span>
      <Copy text={row.text} />
    </div>
    {user ? row.text : <Prose text={row.text} session={session} />}
    {row.media && <Prose text={row.media} session={session} />}
    {row.reactions?.length ? <div>{row.reactions.join(' ')}</div> : null}
    {row.streaming && <span className="typing" aria-label="streaming" />}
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
  reasoning: boolean
  workLabel?: string
  live: boolean
  onSuggest: (text: string) => void
  onPromptAnswered: (id: string) => void
}

export function Transcript(props: TranscriptProps) {
  if (!props.segments.length && !props.running) {
    return (
      <div className="empty-chat">
        <img src={lockup} alt="Interfrange" />
        <time>{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</time>
      </div>
    )
  }
  return <Conversation {...props} />
}

function Conversation({ segments, client, session, sessionId, speaker, live, threadId, running, reasoning, workLabel, onPromptAnswered, onSuggest }: TranscriptProps) {
  const rows = useMemo(() => transcriptRows(segments), [segments])
  const [first, setFirst] = useState(() => Math.max(0, rows.length - 60))
  const start = Math.min(first, Math.max(0, rows.length - 60))
  const list = useRef<HTMLDivElement>(null)
  const anchor = useRef<{ row: Element; y: number } | null>(null)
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
  const last = segments.at(-1)
  const writing = segments.some(item => item.kind === 'message' && item.streaming)
  const activeTool = last?.kind === 'tool' && last.status === 'running'
  const building = useMemo(() => last?.kind === 'message' && last.role === 'card' &&
    activityContent(last.text)?.status === 'building', [last])
  return (
    <div className="transcript" ref={list}>
      {start > 0 && <button className="earlier" onClick={earlier}>Load earlier messages ({start})</button>}
      {rows.slice(start).map(row => {
        if (row.kind === 'work') {
          return <Work entries={row.entries} client={client} sessionId={sessionId} key={row.id} />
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
              <summary>{row.name}{row.status === 'running' ? ' — running…' : ''}</summary>
              {row.result ? <div className="work-item">{row.result.slice(0, 600)}</div> : null}
            </details>
          )
        }
        if (row.role === 'card' || row.role === 'browser') {
          return <Activity key={row.id} text={row.text} browser={row.role === 'browser'} session={session} live={live} onSuggest={onSuggest} />
        }
        if (row.role === 'notice') {
          return <p className="notice" key={row.id}>{row.text}{row.detail ? ` — ${row.detail}` : ''}</p>
        }
        if (row.role === 'reasoning') {
          return <p className="msg reasoning" key={row.id}>{row.text}</p>
        }
        return <Message key={row.id} row={row} session={session} speaker={speaker} />
      })}
      {running && !writing && !activeTool && !building && <div role="status" className="work-status">
        <i className="blocks" />{workLabel || (reasoning ? 'Thinking…' : 'Working…')}
      </div>}
    </div>
  )
}
