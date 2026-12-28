/** Presentation only: never render a tool's output as HTML or fetch its links. */
export interface ToolLine {
  label?: string
  text: string
  detail?: string
  fullText?: string
  copyable?: boolean
  kind?: 'field' | 'markdown' | 'question' | 'prompt' | 'code' | 'diff' | 'file' | 'link' | 'references' | 'media' | 'error'
  fileRef?: { path: string; line?: number; endLine?: number }
  url?: string
  items?: string[]
}

export type ToolCardState = 'preparing' | 'running' | 'awaiting_approval' | 'succeeded' | 'failed' | 'cancelled'

const SECRET_KEY_RE = /(token|secret|password|passwd|api[_-]?key|authorization|cookie|private[_-]?key)/i

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** Parse complete JSON or recover top-level string fields from partial streaming JSON deltas without flashing raw syntax. */
function parse(value: string): { obj: Record<string, unknown>; partial: boolean } {
  if (value.length > 262144 || !/^\s*\{/.test(value)) return { obj: {}, partial: false }
  try {
    return { obj: record(JSON.parse(value)), partial: false }
  } catch {
    const partial: Record<string, unknown> = {}
    const pairRe = /"([A-Za-z0-9_.-]+)"\s*:\s*"((?:[^"\\]|\\.)*)"/g
    let match: RegExpExecArray | null
    while ((match = pairRe.exec(value)) !== null) {
      try {
        partial[match[1]] = JSON.parse(`"${match[2]}"`)
      } catch {
        partial[match[1]] = match[2]
      }
    }
    return { obj: partial, partial: true }
  }
}

/** Decode escaped newlines/tabs once without double-unescaping literal user text. */
export function decodeEscapedOnce(value: string): string {
  if (!value.includes('\\')) return value
  return value.replace(/\\(r\n|n|r|t)/g, (_, esc: string) => (esc === 't' ? '\t' : '\n'))
}

const read = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const readRaw = (value: unknown) => typeof value === 'string' ? value : ''
const clip = (value: string, size = 240) => value.length <= size ? value :
  value.slice(0, size).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '\u2026'
const excerpt = (value: string) => clip(clip(value, 800).replace(/^\s*#{1,6} +/gm, '').replace(/\s+/g, ' ').trim())

const titles = new Map([
  ['web_search', 'Web search'],
  ['web_extract', 'Read web page'],
  ['todo_list', 'Tasks'],
  ['skill_view', 'Read skill'],
  ['vision_analyze', 'Analyze image'],
  ['image_generate', 'Generate image'],
  ['generate_image', 'Generate image'],
  ['create_image', 'Generate image'],
  ['read_file', 'Read file'],
  ['view_file', 'Read file'],
  ['write_file', 'Write file'],
  ['patch', 'Edit file'],
  ['edit_file', 'Edit file'],
  ['terminal', 'Run command'],
  ['run_command', 'Run command'],
  ['search_files', 'Search files'],
  ['grep', 'Search files'],
  ['delegated_agent', 'Delegated agent'],
])

const states = new Map([
  ['completed', 'Done'], ['in_progress', 'In progress'], ['pending', 'Pending'],
  ['cancelled', 'Cancelled'], ['canceled', 'Cancelled'],
])

const aspectLabels = new Map([
  ['landscape', 'Landscape'], ['portrait', 'Portrait'], ['square', 'Square'],
  ['wide', 'Wide'], ['tall', 'Tall'],
])

export function toolTitle(name: string) {
  const key = name.replace(/^hermes_/, '')
  return titles.get(key) ?? (key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ') || 'Tool')
}

export function toolStateLabel(state: ToolCardState): string {
  switch (state) {
    case 'preparing': return 'Preparing'
    case 'running': return 'Running'
    case 'awaiting_approval': return 'Awaiting approval'
    case 'succeeded': return 'Done'
    case 'failed': return 'Failed'
    case 'cancelled': return 'Cancelled'
  }
}

export function redactRawJson(raw: string): string {
  if (!/^\s*[\[{]/.test(raw)) return raw
  let obj: unknown
  try { obj = JSON.parse(raw) } catch { return 'Structured details are unavailable.' }
  const scrub = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(scrub)
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        out[k] = SECRET_KEY_RE.test(k) ? '[REDACTED]' : scrub(val)
      }
      return out
    }
    return v
  }
  return JSON.stringify(scrub(obj), null, 2)
}

function addFields(rows: ToolLine[], fields: Record<string, unknown>, prefix: string) {
  for (const [key, value] of Object.entries(fields).slice(0, 24)) {
    const fullText = SECRET_KEY_RE.test(key) ? '[REDACTED]'
      : typeof value === 'string' ? value : redactRawJson(JSON.stringify(value))
    if (fullText) rows.push({ label: prefix + key.replace(/_/g, ' '), text: clip(fullText), fullText })
  }
}

export function toolLines(name: string, args = '', result = ''): ToolLine[] {
  const key = name.replace(/^hermes_/, '')
  const parsedArgs = parse(args)
  const input = parsedArgs.obj
  const output = parse(result).obj
  const rows: ToolLine[] = []
  const error = read(output.error)
  if (key === 'vision_analyze') {
    const path = read(input.image_url)
    if (/^data:/i.test(path)) rows.push({ label: 'Image', text: 'Embedded image' })
    else if (/^[a-z]+:\/\//i.test(path)) rows.push({ label: 'Image', text: path })
    else if (path) rows.push({ label: 'Image', text: path.split(/[\/]/).pop() || path, fileRef: { path } })
    if (typeof input.question === 'string' && input.question) {
      rows.push({ label: 'Question', kind: 'question', text: clip(input.question), fullText: input.question, copyable: true })
    }
  }
  if (output.success === false || error) {
    rows.push({ label: 'Error', text: clip(error || 'Tool reported a failure'), fullText: error, kind: 'error' })
    return rows
  }
  if (key === 'vision_analyze' && typeof output.analysis === 'string' && output.analysis) {
    rows.push({ label: 'Analysis', kind: 'markdown', text: output.analysis, copyable: true })
    return rows
  }

  // 1. Image generation: keep aspect_ratio distinct from prompt text, never invent dimensions/references.
  if (key === 'image_generate' || key === 'generate_image' || key === 'create_image') {
    const aspect = read(input.aspect_ratio) || read(input.aspectRatio)
    if (aspect) {
      rows.push({
        label: 'Aspect ratio',
        text: aspectLabels.get(aspect.toLowerCase()) ?? aspect,
        kind: 'field',
      })
    }
    const rawPrompt = readRaw(input.prompt)
    if (rawPrompt.trim()) {
      const decoded = decodeEscapedOnce(rawPrompt).trim()
      rows.push({
        label: 'Prompt',
        text: clip(decoded, 220),
        fullText: decoded,
        copyable: true,
        kind: 'prompt',
      })
    }
    const refsRaw = input.references ?? input.reference_images ?? input.images
    if (Array.isArray(refsRaw) && refsRaw.length > 0) {
      const refs = refsRaw.map(r => (typeof r === 'string' ? r.trim() : read(record(r).path) || read(record(r).url))).filter(Boolean)
      if (refs.length) rows.push({ label: 'References', text: `${refs.length} image${refs.length === 1 ? '' : 's'}`, items: refs, kind: 'references' })
    }
    const outPath = read(output.image_path) || read(output.path) || read(output.url)
    if (outPath) {
      rows.push({ label: 'Result', text: outPath, kind: 'media', fileRef: { path: outPath } })
    }
    if (rows.length) return rows
  }

  // 2. File reads / writes / edits
  if (key === 'read_file' || key === 'view_file' || key === 'write_file' || key === 'patch' || key === 'edit_file') {
    const filePath = read(input.path) || read(input.file_path) || read(input.target_file)
    const startLine = typeof input.start_line === 'number' ? input.start_line : (typeof input.offset === 'number' ? input.offset : undefined)
    const endLine = typeof input.end_line === 'number' ? input.end_line : undefined
    if (filePath) {
      const suffix = startLine ? (endLine && endLine !== startLine ? `:${startLine}-${endLine}` : `:${startLine}`) : ''
      rows.push({ label: 'File', text: `${filePath}${suffix}`, kind: 'file', fileRef: { path: filePath, line: startLine, endLine } })
    }
    const diff = read(output.diff) || read(output.inline_diff) || read(input.patch)
    if (diff) rows.push({ label: 'Diff', text: clip(diff, 400), fullText: diff, kind: 'diff' })
    if (rows.length) return rows
  }

  // 3. Shell / terminal commands (only when command/workdir/exit_code parsed cleanly)
  if (key === 'terminal' || key === 'run_command' || key === 'bash' || key === 'powershell') {
    const cmd = read(input.command) || read(input.cmd)
    const cwd = read(input.workdir) || read(input.cwd)
    if (cmd) rows.push({ label: 'Command', text: clip(cmd, 320), fullText: cmd, copyable: true, kind: 'code' })
    if (cwd) rows.push({ label: 'Directory', text: cwd, kind: 'field' })
    if (typeof output.exit_code === 'number') {
      rows.push({ label: 'Exit status', text: String(output.exit_code), kind: 'field' })
    }
    if (rows.length) {
      if (result.trim() && !Object.keys(output).length) rows.push({ label: 'Output', text: clip(result, 320), kind: 'code' })
      return rows
    }
  }

  // 4. Web search
  if (key === 'web_search') {
    const query = read(input.query)
    if (query) rows.push({ text: clip(query, 400) })
    const hits = record(output.data).web
    if (Array.isArray(hits)) {
      for (const value of hits.slice(0, 4)) {
        const hit = record(value)
        const title = read(hit.title)
        const url = read(hit.url)
        const host = /^https?:\/\/([a-z0-9.-]+)(?::\d+)?(?:[/?#]|$)/i.exec(url)?.[1] ?? ''
        if (title || host) rows.push({
          text: clip(title || host, 140),
          detail: [title && host, excerpt(read(hit.description))].filter(Boolean).join('  \u00b7  '),
        })
      }
      if (!hits.length) rows.push({ text: 'No results' })
      if (hits.length > 4) rows.push({ text: `${hits.length - 4} more in raw details` })
      if (rows.length > (query ? 1 : 0)) return rows
    }
  } else if (key === 'todo_list') {
    const todos = (result ? output : input).todos
    if (Array.isArray(todos)) {
      if (!todos.length) return [{ text: 'No tasks' }]
      for (const value of todos.slice(0, 12)) {
        const task = record(value)
        const text = read(task.content)
        const status = read(task.status)
        if (text) rows.push({ text: clip(text), detail: states.get(status) ?? clip(status, 40) })
      }
      if (todos.length > 12) rows.push({ text: `${todos.length - 12} more in raw details` })
      if (rows.length) return rows
    }
  } else if (key === 'skill_view') {
    const skill = read(output.name) || read(input.name)
    const file = read(output.file) || read(input.file_path)
    if (skill || file) rows.push({ text: clip(skill || file), detail: skill ? clip(file) : '' })
    if (read(output.content)) return [...rows, { text: excerpt(read(output.content)) }]
  }

  if (!rows.length && parsedArgs.partial && result.trim() && key === 'terminal') {
    return [{ text: clip(args) }, { text: clip(result) }]
  }
  if (!rows.length && !parsedArgs.partial) {
    if (Object.keys(input).length) addFields(rows, input, '')
    else if (args.trim() && args.trim() !== '{}') rows.push({ label: 'Input', text: clip(args), fullText: args })
  }
  if (result.trim() && !rows.some(r => r.label === 'Output' || r.label === 'Result')) {
    if (Object.keys(output).length) addFields(rows, output, 'Result · ')
    else rows.push({ label: 'Result', text: clip(result), fullText: result })
  }
  return rows
}
