import { useState } from '@lynx-js/react'
import { canCopyText, copyText, type BridgeClient, type FilePosition } from '../data/index.js'
import type { Segment } from './store.js'
import { parseSmartLinks } from './smartLinks.js'
import { useTheme } from './theme.js'
import { redactRawJson, toolLines, toolTitle } from './toolPresentation.js'

function pretty(value: string) {
  if (!/^\s*[\[{]/.test(value)) return value
  try { return JSON.stringify(JSON.parse(value), null, 2) } catch { return value }
}

function Code({ value, openFile }: { value: string; openFile?: OpenFile }) {
  const { colors } = useTheme()
  const [limit, setLimit] = useState(2000)
  return <view style={{ backgroundColor: colors.raised, borderRadius: '10px', padding: '12px', marginTop: '6px' }}>
    <text style={{ fontFamily: 'monospace', fontSize: '12px', lineHeight: '18px', color: colors.text }}><PathText value={value.slice(0, limit)} openFile={openFile} /></text>
    {value.length > limit ? <text style={{ color: colors.blue, lineHeight: '42px' }} bindtap={() => setLimit(limit + 5000)}>Show more</text> : null}
  </view>
}

type OpenFile = (file: FilePosition) => void

export function PathText({ value, openFile }: { value: string; openFile?: OpenFile }) {
  const { colors } = useTheme()
  if (!openFile) return value
  return parseSmartLinks(value).map((part, i) => part.kind === 'file'
    ? <text key={i} style={{ color: colors.blue, textDecoration: 'underline' }} bindtap={() => openFile(part)}>{part.text}</text>
    : part.text)
}

export function FormattedText({ value, muted = false, openFile }: { value: string; muted?: boolean; openFile?: OpenFile }) {
  const { colors } = useTheme()
  const base = { fontSize: muted ? '14px' : '15px', lineHeight: '22px', color: muted ? colors.dim : colors.text }
  return <view>{value.split('```').map((part, i) => {
    if (i % 2) return <Code key={i} openFile={openFile} value={part.replace(/^[\w+-]*\r?\n/, '').trimEnd()} />
    return part.trim().split(/\n\n+|\n(?=#{1,4} |[*-] )/).map((block, j) => {
      if (!block) return null
      const heading = /^#{1,4} /.test(block)
      const text = block.replace(/^#{1,4} /, '').replace(/^[-*] /, '•  ')
      return <text key={`${i}:${j}`} style={{ ...base, marginTop: i || j ? '7px' : '0px',
        ...(heading ? { color: colors.bright, fontWeight: '600' as const, fontSize: '16px' } : {}) }}>
        {text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((word, k) => {
          if (k % 2 === 0) return <PathText key={k} value={word} openFile={openFile} />
          return word.startsWith('`')
            ? <text key={k} style={{ color: colors.blue, fontFamily: 'monospace', fontSize: '13px' }}><PathText value={word.slice(1, -1)} openFile={openFile} /></text>
            : <text key={k} style={{ color: colors.bright, fontWeight: '600' }}><PathText value={word.slice(2, -2)} openFile={openFile} /></text>
        })}
      </text>
    })
  })}</view>
}

export function Notice({ summary, detail, fusion, openFile }: { summary: string; detail?: string; fusion?: boolean; openFile?: OpenFile }) {
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  return <view style={{ paddingLeft: '12px', borderLeftWidth: '2px', borderLeftColor: colors.edge }}>
    <text style={{ color: colors.dim, fontSize: '13px', lineHeight: '22px', paddingTop: '9px', paddingBottom: '9px' }}
      bindtap={() => setOpen(!open)}>{`${fusion ? '' : 'System  ·  '}${summary}${detail ? open ? '  −' : '  +' : ''}`}</text>
    {open && detail ? <Code value={pretty(detail)} openFile={openFile} /> : null}
  </view>
}

interface ToolProps {
  tool: Extract<Segment, { kind: 'tool' }>
  client: BridgeClient
  session: string
  running: boolean
  openFile?: OpenFile
}

export function ToolRow({ tool, client, session, running, openFile }: ToolProps) {
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  const [raw, setRaw] = useState(false)
  const [expandedRows, setExpandedRows] = useState<Record<number, boolean>>({})
  const [output, setOutput] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const toggle = async () => {
    setOpen(!open)
    if (open) setRaw(false)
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
  const lines = open ? toolLines(tool.name, tool.args, result) : []
  const status = lines.some(row => row.kind === 'error') ? 'Failed' : tool.status === 'complete' ? 'Finished' : running && tool.status === 'running' ? 'Running' : 'Interrupted'
  const caption = { color: colors.dim, fontSize: '13px', lineHeight: '20px' }
  return <view style={{ width: '100%' }}>
    <view bindtap={() => void toggle()} style={{ width: '100%', display: 'flex', flexDirection: 'row', gap: '10px', alignItems: 'center', minHeight: '44px' }}>
      <text style={{ color: colors.blue, fontSize: '16px' }}>{open ? '−' : '+'}</text>
      <text text-maxline="1" style={{ color: colors.bright, fontSize: '14px', fontWeight: '600', flexGrow: 1, flexShrink: 1, flexBasis: '0px', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{toolTitle(tool.name)}</text>
      <text style={caption}>{status}</text>
    </view>
    {open ? <view style={{ paddingLeft: '20px' }}>
      {lines.map((row, i) => {
        const isExpanded = Boolean(expandedRows[i])
        const canExpand = Boolean(row.fullText && row.fullText.length > row.text.length)
        const shownText = isExpanded && row.fullText ? row.fullText : row.text
        return <view key={i} style={{ marginBottom: '9px' }}>
          {row.label ? <text style={{ color: colors.dim, fontSize: '12px', fontWeight: '600', lineHeight: '18px' }}>{row.label}</text> : null}
          {row.kind === 'markdown' ? <FormattedText value={shownText} openFile={openFile} /> : row.fileRef && openFile
            ? <text style={{ ...caption, color: colors.blue, textDecoration: 'underline' }} bindtap={() => openFile(row.fileRef!)}>{shownText}</text>
            : <text style={{ color: colors.text, fontSize: '14px', fontWeight: '500', lineHeight: '21px' }}>
              <PathText value={shownText} openFile={openFile} />
            </text>}
          {row.detail ? <text style={caption}><PathText value={row.detail} openFile={openFile} /></text> : null}
          {row.copyable && canCopyText()
            ? <text style={{ ...caption, color: colors.blue }} bindtap={() => copyText(row.fullText ?? row.text)}>Copy {row.label?.toLowerCase() ?? 'text'}</text>
            : null}
          {canExpand ? <text style={{ color: colors.blue, fontSize: '13px', lineHeight: '34px' }}
            bindtap={() => setExpandedRows(prev => ({ ...prev, [i]: !prev[i] }))}>{isExpanded ? 'Show less' : `Show full ${row.label?.toLowerCase() ?? 'text'}`}</text> : null}
        </view>
      })}
      {!result ? <text style={caption}>{loading ? 'Loading output…' : error ? 'Output unavailable. Reopen to retry.' : status === 'Running' ? 'Waiting for output…' : 'No output'}</text> : null}
      <text style={{ color: colors.blue, fontSize: '13px', lineHeight: '44px' }} bindtap={() => setRaw(!raw)}>{raw ? 'Hide raw details' : 'Show raw details'}</text>
      {raw ? <view><text style={caption}>{tool.name}</text>
        {tool.args ? <Code value={redactRawJson(tool.args)} /> : null}
        {result ? <Code value={redactRawJson(result)} /> : null}
      </view> : null}
    </view> : null}
  </view>
}
