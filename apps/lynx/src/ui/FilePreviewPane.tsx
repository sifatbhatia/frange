import { useEffect, useMemo, useState } from '@lynx-js/react'
import { Input } from '@lynx-js/lynx-ui'
import { canCopyText, copyText, type BridgeClient, type FilePosition, type FilePreview } from '../data/index.js'
import { RichContent } from './RichContent.js'
import { useTheme } from './theme.js'

type Result = { preview: FilePreview } | { error: string }

export function FilePreviewPane({ client, thread, file, close }: {
  client: BridgeClient
  thread: string
  file: FilePosition
  close: () => void
}) {
  const { colors } = useTheme()
  const [result, setResult] = useState<Result | null>(null)
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState<number | null>(null)
  const [miss, setMiss] = useState(false)
  useEffect(() => {
    const read = new AbortController()
    setResult(null)
    setCursor(null)
    void client.readFile(thread, file, read.signal).then(preview => {
      if (!read.signal.aborted) setResult({ preview })
    }, (failure: unknown) => {
      if (read.signal.aborted) return
      const status = (failure as { status?: number } | null)?.status
      setResult({ error: status === 403 ? 'The host did not grant this chat access to that file.'
        : status === 404 ? 'This file is unavailable on the host.'
        : 'Could not open the file on the host.' })
    })
    return () => read.abort()
  }, [client, thread, file])

  const preview = result && 'preview' in result ? result.preview : null
  const lines = useMemo(() => preview?.content?.split(/\\r\\n|\\r|\\n/) ?? [], [preview])
  const target = Math.max(0, Math.min(lines.length - 1, (file.line ?? 1) - 1))
  const center = cursor ?? target
  const first = Math.max(0, center - 8)
  const last = Math.min(lines.length, first + 180)
  const button = { color: colors.blue, fontSize: '14px', lineHeight: '42px' }

  function find() {
    if (!query || !lines.length) return
    const term = query.toLocaleLowerCase()
    const start = cursor === null ? target : cursor + 1
    for (let offset = 0; offset < lines.length; offset++) {
      const i = (start + offset) % lines.length
      if (!lines[i].toLocaleLowerCase().includes(term)) continue
      setCursor(i)
      setMiss(false)
      return
    }
    setMiss(true)
  }

  const media = preview?.fileRef && preview.mimeType?.startsWith('image/')
    ? 'frange-media:' + preview.fileRef + '?n=' + encodeURIComponent(preview.name) +
      '&t=' + encodeURIComponent(preview.mimeType) + '&s=' + (preview.size ?? 0)
    : undefined

  return <view flatten={false} style={{ position: 'absolute', top: '0px', right: '0px', bottom: '0px', left: '0px',
    padding: '18px', zIndex: 50, backgroundColor: colors.bg, display: 'flex', flexDirection: 'column' }}>
    <view style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '12px', flexShrink: 0 }}>
      <text style={{ color: colors.bright, fontWeight: '600', fontSize: '17px', flexGrow: 1, flexShrink: 1 }}
        text-maxline="2">{preview?.name || 'File preview'}</text>
      <text style={button} bindtap={close} accessibility-element={true} accessibility-label="Close file preview">Close</text>
    </view>
    <text style={{ color: colors.dim, fontSize: '12px', lineHeight: '18px', flexShrink: 0 }}
      text-maxline="2">{preview?.displayPath ?? file.path}</text>
    {!result ? <text style={{ color: colors.dim, paddingTop: '16px' }}>Opening file…</text> : null}
    {result && 'error' in result ? <text style={{ color: colors.text, paddingTop: '16px' }}>{result.error}</text> : null}
    {preview?.content !== undefined ? <>
      <view style={{ display: 'flex', flexDirection: 'row', flexShrink: 0, gap: '12px', alignItems: 'center' }}>
        <Input placeholder="Find in file" onInput={value => { setQuery(value); setMiss(false) }}
          style={{ flexGrow: 1, flexShrink: 1, width: '0px', color: colors.text, height: '40px', fontSize: '14px' }} />
        <text style={button} bindtap={find}>Next</text>
        {canCopyText() ? <text style={button} bindtap={() => copyText(preview.content ?? '')}>Copy</text> : null}
      </view>
      {miss ? <text style={{ color: colors.dim }}>No matches in the preview.</text> : null}
      {preview.truncated || (file.line ?? 1) > lines.length
        ? <text style={{ color: colors.dim }}>{(file.line ?? 1) > lines.length ? 'The requested line is outside the preview.' : 'The host returned a truncated preview.'}</text> : null}
      <scroll-view scroll-orientation="vertical" key={first} style={{ flexGrow: 1, flexShrink: 1, marginTop: '10px' }}>
        {first > 0 ? <text style={button} bindtap={() => setCursor(Math.max(0, center - 150))}>Earlier lines</text> : null}
        {lines.slice(first, last).map((line, index) => {
          const n = first + index + 1
          const selected = cursor !== null ? n === cursor + 1 : file.line !== undefined && n >= file.line && n <= (file.endLine ?? file.line)
          return <text key={n} style={{ color: selected ? colors.bright : colors.text, fontSize: '13px',
            fontFamily: 'monospace', lineHeight: '20px', backgroundColor: selected ? colors.raised : colors.bg }}>
            {String(n).padStart(String(last).length)}  {line}
          </text>
        })}
        {last < lines.length ? <text style={button} bindtap={() => setCursor(last)}>Later lines</text> : null}
      </scroll-view>
    </> : media ? <RichContent variant="media" payload={media} /> : preview
      ? <text style={{ color: colors.dim, paddingTop: '16px' }}>This file type has no preview on this device.</text> : null}
  </view>
}
