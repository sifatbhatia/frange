import { describe, expect, it } from 'vitest'
import { decodeEscapedOnce, redactRawJson, toolLines, toolTitle } from './toolPresentation.js'
import { parseSmartLinks } from './smartLinks.js'

describe('toolPresentation (Phase 1)', () => {
  it('formats image generation cleanly without conflating aspect_ratio and prompt', () => {
    const args = JSON.stringify({
      aspect_ratio: 'landscape',
      prompt: 'WIDE HORIZONTAL LANDSCAPE comic panel, 3:2 aspect ratio, full-bleed\\nSecond paragraph with café',
      references: ['ref1.png', 'ref2.png'],
    })
    const res = JSON.stringify({ image_path: 'C:\\Users\\sifat\\Pictures\\out.png' })
    expect(toolTitle('hermes_image_generate')).toBe('Generate image')
    const lines = toolLines('hermes_image_generate', args, res)
    expect(lines[0]).toMatchObject({ label: 'Aspect ratio', text: 'Landscape' })
    expect(lines[1]).toMatchObject({ label: 'Prompt', copyable: true, kind: 'prompt' })
    expect(lines[1].fullText).toContain('Second paragraph with café')
    expect(lines[2]).toMatchObject({ label: 'References', text: '2 images' })
    expect(lines[3]).toMatchObject({ label: 'Result', kind: 'media', fileRef: { path: 'C:\\Users\\sifat\\Pictures\\out.png' } })
  })

  it('handles partial JSON streaming deltas without flashing raw syntax', () => {
    const partial = '{"aspect_ratio":"landscape","prompt":"WIDE HORIZONTAL'
    const lines = toolLines('image_generate', partial, '')
    expect(lines[0]).toMatchObject({ label: 'Aspect ratio', text: 'Landscape' })
    expect(lines.some(l => l.text.includes('{"aspect_ratio"'))).toBe(false)
  })

  it('decodes escaped newlines once and redacts secret keys in raw JSON', () => {
    expect(decodeEscapedOnce('line1\\nline2')).toBe('line1\nline2')
    const redacted = redactRawJson(JSON.stringify({ api_key: 'sk-1234', model: 'gpt-5' }))
    expect(redacted).toContain('[REDACTED]')
    expect(redacted).not.toContain('sk-1234')
  })

  it('formats file and terminal tools with clickable paths and exit status', () => {
    const fileLines = toolLines('read_file', JSON.stringify({ path: 'src/App.tsx', start_line: 10, end_line: 25 }), '')
    expect(fileLines[0]).toMatchObject({ label: 'File', text: 'src/App.tsx:10-25', fileRef: { path: 'src/App.tsx', line: 10, endLine: 25 } })

    const shellLines = toolLines('terminal', JSON.stringify({ command: 'npm test', workdir: '/repo' }), JSON.stringify({ exit_code: 0 }))
    expect(shellLines[0]).toMatchObject({ label: 'Command', text: 'npm test' })
    expect(shellLines[1]).toMatchObject({ label: 'Directory', text: '/repo' })
    expect(shellLines[2]).toMatchObject({ label: 'Exit status', text: '0' })
  })
})

describe('smartLinks (Phase 1)', () => {
  it('parses Windows paths, quoted paths, relative lines, anchors, and HTTPS while rejecting ratios/timestamps', () => {
    const text = 'Check src/App.tsx:1526:8, ChatModel.swift#L821-L874, "C:\\Program Files\\App\\my notes.txt", and https://example.com/docs. Ratio 3:2 at 17:12:13.'
    const segs = parseSmartLinks(text)
    const files = segs.filter(s => s.kind === 'file')
    const urls = segs.filter(s => s.kind === 'url')
    expect(files).toEqual([
      { kind: 'file', text: 'src/App.tsx:1526:8', path: 'src/App.tsx', line: 1526, column: 8 },
      { kind: 'file', text: 'ChatModel.swift#L821-L874', path: 'ChatModel.swift', line: 821, endLine: 874 },
      { kind: 'file', text: 'C:\\Program Files\\App\\my notes.txt', path: 'C:\\Program Files\\App\\my notes.txt' },
    ])
    expect(urls).toEqual([{ kind: 'url', text: 'https://example.com/docs', url: 'https://example.com/docs' }])
    // Preserve exact displayed text round-trip
    expect(segs.map(s => s.text).join('')).toBe(text)
  })
})

it('keeps a line suffix outside a quoted Windows path', () => {
  const text = String.raw`See "C:\My Project Notes\scene script.ts":2:7.`
  const segments = parseSmartLinks(text)
  expect(segments).toContainEqual({
    kind: 'file', text: String.raw`"C:\My Project Notes\scene script.ts":2:7`, path: String.raw`C:\My Project Notes\scene script.ts`, line: 2, endLine: undefined, column: 7,
  })
  expect(segments.map(segment => segment.text).join('')).toBe(text)
})

it('presents a streamed vision request and decoded Markdown without clipping the source', () => {
  const image_url = 'C:/My Project/try-b.jpg'
  const question = 'Compare the cats. '.repeat(40)
  const analysis = '## Image overview\n\nCafé ' + 'description '.repeat(40)
  const lines = toolLines('hermes_vision_analyze', JSON.stringify({ image_url, question }), JSON.stringify({ success: true, analysis }))
  expect(lines[0]).toMatchObject({ text: 'try-b.jpg', fileRef: { path: image_url } })
  expect(lines[1]).toMatchObject({ fullText: question, copyable: true })
  expect(lines[2]).toMatchObject({ text: analysis, kind: 'markdown' })
  expect(JSON.stringify(toolLines('other', '{}', '{"nested":{"token":"hide-me"}}'))).not.toContain('hide-me')
})
