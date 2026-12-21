import { useEffect, useRef, useState } from 'react'
import type { BridgeClient, SubagentRow } from './api.js'
import type { TurnMetrics } from './chat-state.js'
import { readScoped, scopedKey, writeScoped } from './storage.js'
import { Icon } from './Controls.js'

const remote = import.meta.env.MODE === 'remote'

function isActive(row: SubagentRow): boolean {
  return row.status === 'running' || row.status === 'queued'
}

function elapsed(startedAt: number | null | undefined): string {
  if (!startedAt) return ''
  const seconds = Math.max(0, Math.floor(Date.now() / 1000 - startedAt))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
}

function SubagentTail({ client, threadId, id }: { client: BridgeClient; threadId: string; id: string }) {
  const [tail, setTail] = useState<{ available: boolean; text: string; truncated: boolean } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void client.subagentTail(threadId, id)
      .then(result => { if (live) setTail(result) })
      .catch(failure => { if (live) setError(failure instanceof Error ? failure.message : String(failure)) })
    return () => { live = false }
  }, [client, threadId, id])
  if (error) return <div className="sub-tail">{error}</div>
  if (!tail) return <div className="sub-tail">Loading output…</div>
  if (!tail.available) return <div className="sub-tail">Output unavailable for this agent.</div>
  if (!tail.text) return <div className="sub-tail">No output yet.</div>
  return (
    <div className="sub-tail">
      {tail.text}
      {tail.truncated ? '\n— latest output only, earlier output truncated' : ''}
    </div>
  )
}

/** Inspector: live subagents, real turn metrics when the gateway provides them, per-chat notes. */
export function ActivityRail({ client, threadId, baseUrl, destination, metrics, onClose }: {
  client: BridgeClient
  threadId: string
  baseUrl: string
  destination: string
  metrics: TurnMetrics | null
  onClose: () => void
}) {
  const [rows, setRows] = useState<SubagentRow[]>([])
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const notesKey = scopedKey(baseUrl, 'notes', destination)
  const [notes, setNotes] = useState(() => readScoped(notesKey))
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const poll = async () => {
      try {
        const roster = await client.subagents(threadId)
        if (stopped || !mounted.current) return
        setRows(roster)
        setError('')
      } catch (failure) {
        if (!stopped && mounted.current) setError(failure instanceof Error ? failure.message : String(failure))
      } finally {
        if (!stopped) timer = setTimeout(() => void poll(), 3000)
      }
    }
    if (threadId && !remote) void poll()
    return () => { stopped = true; mounted.current = false; if (timer) clearTimeout(timer) }
  }, [client, threadId])

  useEffect(() => {
    setNotes(readScoped(notesKey))
  }, [notesKey])

  const editNotes = (value: string) => {
    setNotes(value)
    writeScoped(notesKey, value)
  }

  const exportNotes = () => {
    const blob = new Blob([notes], { type: 'text/markdown' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${destination.replace(/[^a-z0-9-]+/gi, '_')}-notes.md`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const sorted = [...rows].sort((a, b) => Number(isActive(b)) - Number(isActive(a)))
  const metricEntries: [string, string][] = []
  if (metrics) {
    if (metrics.inputTokens !== undefined) metricEntries.push(['Input tokens', String(metrics.inputTokens)])
    if (metrics.outputTokens !== undefined) metricEntries.push(['Output tokens', String(metrics.outputTokens)])
    if (metrics.cacheReadTokens !== undefined) metricEntries.push(['Cache read', String(metrics.cacheReadTokens)])
    if (metrics.cacheHitPct !== undefined) metricEntries.push(['Cache hit', `${metrics.cacheHitPct}%`])
    if (metrics.durationMs !== undefined) metricEntries.push(['Duration', `${(metrics.durationMs / 1000).toFixed(1)}s`])
  }

  return (
    <aside className="activity" aria-label="Activity">
      <header><strong>Activity</strong><button className="icon-btn activity-close" aria-label="Close activity" onClick={onClose}><Icon name="close" /></button></header>
      <section>
        <h2>Subagents</h2>
        {error ? <p className="sub-detail">{error}</p> : null}
        {!error && !sorted.length ? <p className="sub-detail">
          {remote ? 'Use your private connection to view delegated tasks.' : 'No delegated tasks'}
        </p> : null}
        {sorted.map(row => (
          <div className="sub-row" key={row.subagent_id}>
            <button style={{ width: '100%', textAlign: 'left', padding: 0 }}
              onClick={() => setExpanded(expanded === row.subagent_id ? null : row.subagent_id)}>
              <p className="sub-goal">{row.goal || row.subagent_id}</p>
              <span className="sub-detail">
                {[row.status, isActive(row) ? elapsed(row.started_at) : '', row.last_tool, row.model].filter(Boolean).join(' · ')}
              </span>
            </button>
            {expanded === row.subagent_id ? <SubagentTail client={client} threadId={threadId} id={row.subagent_id} /> : null}
          </div>
        ))}
      </section>
      {metricEntries.length ? (
        <section>
          <h2>Last turn</h2>
          <div className="metrics">
            {metricEntries.map(([label, value]) => (
              <div className="metric" key={label}>
                <div className="m-value">{value}</div>
                <div className="m-label">{label}</div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
      <section className="notes">
        <h2>Notes</h2>
        <textarea value={notes} onChange={event => editNotes(event.target.value)}
          placeholder="Notes for this conversation — they stay in this tab." aria-label="Notes" />
        <div className="notes-actions">
          <span className="hint">This tab only</span>
          {notes ? <button className="export-btn" onClick={exportNotes}>Export .md</button> : null}
        </div>
      </section>
    </aside>
  )
}
