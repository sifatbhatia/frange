import { useEffect, useState } from '@lynx-js/react'
import { dark, useTheme } from './theme.js'
import type { BridgeClient, SubagentRow } from '../data/index.js'
import { elapsedLabel, isActive, startPolling } from './agent-poll.js'

function AgentTail({ client, threadId, id, active }: { client: BridgeClient; threadId: string; id: string; active: boolean }) {
  const { colors } = useTheme()
  const s = tailStyles(colors)
  const [tail, setTail] = useState<{ available: boolean; text: string; truncated: boolean } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!active) return
    let live = true
    let round = 0
    const stop = startPolling(async () => {
      const request = ++round
      try {
        const result = await client.subagentTail(threadId, id)
        if (!live || request !== round) return
        setTail(result)
        setError('')
      } catch (failure) {
        if (live && request === round) setError(failure instanceof Error ? failure.message : String(failure))
      }
    })
    return () => { live = false; stop() }
  }, [client, threadId, id, active])

  if (!active) return null
  return (
    <view style={s.detail}>
      {error ? <text style={s.note}>{error}</text> : null}
      {!error && tail ? tail.available
        ? tail.text
          ? <>
            <text style={s.tail}>{tail.text}</text>
            {tail.truncated ? <text style={s.note}>Showing the latest output only — earlier output is truncated.</text> : null}
          </>
          : <text style={s.note}>No output yet.</text>
        : <text style={s.note}>Output unavailable for this agent.</text> : null}
      {!error && !tail ? <text style={s.note}>Loading output…</text> : null}
    </view>
  )
}

export function AgentActivity({ threadId, client }: { threadId: string; client: BridgeClient }) {
  const { colors } = useTheme()
  const s = styles(colors)
  const [rows, setRows] = useState<SubagentRow[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [retrying, setRetrying] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    let round = 0
    const stop = startPolling(async () => {
      const request = ++round
      try {
        const roster = await client.subagents(threadId)
        if (!live || request !== round) return
        setRows(roster)
        setError('')
      } catch (failure) {
        if (live && request === round) setError(failure instanceof Error ? failure.message : String(failure))
      } finally {
        if (live) setLoaded(true)
      }
    })
    return () => { live = false; stop() }
  }, [client, threadId, retrying])

  const sorted = [...rows].sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || (b.started_at ?? 0) - (a.started_at ?? 0))
  const now = Math.floor(Date.now() / 1000)

  return (
    <view>
      <text style={s.heading}>In this conversation</text>
      {error ? <view bindtap={() => setRetrying(count => count + 1)} style={s.row} accessibility-element={true} accessibility-label={`${error}, Retry`}>
        <text style={s.note} text-maxline="2">{error}</text>
        <text style={s.retry}>Retry</text>
      </view> : null}
      {!error && loaded && !sorted.length ? <view style={s.row}><text style={s.note}>No delegated tasks</text></view> : null}
      {sorted.map(row => {
        const open = expanded === row.subagent_id
        const active = isActive(row)
        const elapsed = active && row.started_at ? elapsedLabel(now - row.started_at) : ''
        const detail = [row.status, elapsed, row.last_tool, row.model].filter(Boolean).join(' · ')
        return (
          <view key={row.subagent_id} style={s.row} bindtap={() => setExpanded(open ? null : row.subagent_id)}
            accessibility-element={true} accessibility-label={[row.goal || row.subagent_id, detail].filter(Boolean).join(', ')}>
            <text style={s.title} text-maxline="1">{row.goal || row.subagent_id}</text>
            {detail ? <text style={s.note} text-maxline="1">{detail}</text> : null}
            {open ? <AgentTail key={row.subagent_id} client={client} threadId={threadId} id={row.subagent_id} active={active} /> : null}
          </view>
        )
      })}
    </view>
  )
}

const styles = (colors: typeof dark) => ({
  heading: { fontSize: '14px', color: colors.blue, marginTop: '24px', marginBottom: '6px' },
  row: { display: 'flex', flexDirection: 'column', gap: '5px', paddingTop: '15px', paddingBottom: '15px', borderBottomWidth: '1px', borderBottomColor: colors.border },
  title: { fontSize: '16px', lineHeight: '22px', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: colors.bright },
  note: { fontSize: '13px', lineHeight: '18px', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: colors.dim },
  retry: { fontSize: '13px', lineHeight: '18px', color: colors.blue },
} as const)

const tailStyles = (colors: typeof dark) => ({
  detail: { display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '4px' },
  note: { fontSize: '13px', lineHeight: '18px', color: colors.dim },
  tail: { fontSize: '13px', lineHeight: '18px', color: colors.bright },
} as const)
