import { useState } from '@lynx-js/react'
import type { BridgeClient } from '../data/index.js'
import type { Segment } from './store.js'
import { useTheme } from './theme.js'

function pretty(value: string) {
  if (!/^\s*[\[{]/.test(value)) return value
  try { return JSON.stringify(JSON.parse(value), null, 2) } catch { return value }
}

function Code({ value }: { value: string }) {
  const { colors } = useTheme()
  const [limit, setLimit] = useState(2000)
  return <view style={{ backgroundColor: colors.raised, borderRadius: '10px', padding: '12px', marginTop: '6px' }}>
    <text style={{ fontFamily: 'monospace', fontSize: '12px', lineHeight: '18px', color: colors.text }}>{value.slice(0, limit)}</text>
    {value.length > limit ? <text style={{ color: colors.blue, lineHeight: '42px' }} bindtap={() => setLimit(limit + 5000)}>Show more</text> : null}
  </view>
}

export function FormattedText({ value, muted = false }: { value: string; muted?: boolean }) {
  const { colors } = useTheme()
  const base = { fontSize: muted ? '14px' : '15px', lineHeight: '22px', color: muted ? colors.dim : colors.text }
  return <view>{value.split('```').map((part, i) => {
    if (i % 2) return <Code key={i} value={part.replace(/^[\w+-]*\r?\n/, '').trimEnd()} />
    return part.trim().split(/\n\n+|\n(?=#{1,4} |[*-] )/).map((block, j) => {
      if (!block) return null
      const heading = /^#{1,4} /.test(block)
      const text = block.replace(/^#{1,4} /, '').replace(/^[-*] /, '•  ')
      return <text key={`${i}:${j}`} style={{ ...base, marginTop: i || j ? '7px' : '0px',
        ...(heading ? { color: colors.bright, fontWeight: '600' as const, fontSize: '16px' } : {}) }}>
        {text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((word, k) => {
          if (k % 2 === 0) return word
          return word.startsWith('`')
            ? <text key={k} style={{ color: colors.blue, fontFamily: 'monospace', fontSize: '13px' }}>{word.slice(1, -1)}</text>
            : <text key={k} style={{ color: colors.bright, fontWeight: '600' }}>{word.slice(2, -2)}</text>
        })}
      </text>
    })
  })}</view>
}

export function Notice({ summary, detail, fusion }: { summary: string; detail?: string; fusion?: boolean }) {
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  return <view style={{ paddingLeft: '12px', borderLeftWidth: '2px', borderLeftColor: colors.edge }}>
    <text style={{ color: colors.dim, fontSize: '13px', lineHeight: '22px', paddingTop: '9px', paddingBottom: '9px' }}
      bindtap={() => setOpen(!open)}>{`${fusion ? '' : 'System  ·  '}${summary}${detail ? open ? '  −' : '  +' : ''}`}</text>
    {open && detail ? <Code value={pretty(detail)} /> : null}
  </view>
}

interface ToolProps {
  tool: Extract<Segment, { kind: 'tool' }>
  client: BridgeClient
  session: string
  running: boolean
}

export function ToolRow({ tool, client, session, running }: ToolProps) {
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  const [output, setOutput] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const toggle = async () => {
    setOpen(!open)
    if (open || !tool.pending || output !== null || loading) return
    setLoading(true)
    setError(false)
    try {
      const response = await client.toolResult(session, tool.id)
      if (typeof response.content !== 'string') throw new Error('Missing result')
      setOutput(response.content)
    } catch { setError(true) } finally { setLoading(false) }
  }
  const result = output ?? tool.result
  const title = tool.name.replace(/^hermes_/, '').replace(/_/g, ' ')
  const status = tool.status === 'complete' ? 'Finished' : running && tool.status === 'running' ? 'Running' : 'Interrupted'
  const caption = { color: colors.dim, fontFamily: 'monospace', fontSize: '11px', lineHeight: '22px' }
  return <view style={{ width: '100%' }}>
    <view bindtap={() => void toggle()} style={{ width: '100%', display: 'flex', flexDirection: 'row', gap: '10px', alignItems: 'center', minHeight: '44px' }}>
      <text style={{ color: colors.blue, fontSize: '16px' }}>{open ? '−' : '+'}</text>
      <text text-maxline="1" style={{ color: colors.text, fontSize: '14px', flexGrow: 1, flexShrink: 1, flexBasis: '0px', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{title.charAt(0).toUpperCase() + title.slice(1)}</text>
      <text style={caption}>{status}</text>
    </view>
    {open ? <>
      {tool.args && tool.args !== '{}' ? <view><text style={caption}>INPUT</text><Code value={pretty(tool.args)} /></view> : null}
      {result ? <view><text style={caption}>OUTPUT</text><Code value={pretty(result)} /></view> :
        <text style={caption}>{loading ? 'Loading output…' : error ? 'Output unavailable. Reopen to retry.' : status === 'Running' ? 'Waiting for output…' : 'No output'}</text>}
    </> : null}
  </view>
}
