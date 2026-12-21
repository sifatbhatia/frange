/** Presentation only: never render a tool's output as HTML or fetch its links. */
export interface ToolLine { text: string; detail?: string }

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function parse(value: string) {
  if (value.length > 262144 || !/^\s*\{/.test(value)) return {}
  try { return record(JSON.parse(value)) } catch { return {} }
}

const read = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const clip = (value: string, size = 240) => value.length <= size ? value :
  value.slice(0, size).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '\u2026'
const excerpt = (value: string) => clip(clip(value, 800).replace(/^\s*#{1,6} +/gm, '').replace(/\s+/g, ' ').trim())
const titles = new Map([['web_search', 'Web search'], ['todo_list', 'Tasks'], ['skill_view', 'Read skill']])
const states = new Map([['completed', 'Done'], ['in_progress', 'In progress'], ['pending', 'Pending'],
  ['cancelled', 'Cancelled'], ['canceled', 'Cancelled']])

export function toolTitle(name: string) {
  const key = name.replace(/^hermes_/, '')
  return titles.get(key) ?? (key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ') || 'Tool')
}

export function toolLines(name: string, args = '', result = ''): ToolLine[] {
  const key = name.replace(/^hermes_/, '')
  const input = parse(args)
  const output = parse(result)
  const rows: ToolLine[] = []
  const error = read(output.error)
  if (output.success === false || error) return [{ text: clip(error || 'Tool reported a failure'), detail: clip(args) }]
  if (key === 'web_search') {
    const query = read(input.query)
    if (query) rows.push({ text: clip(query, 400) })
    const hits = record(output.data).web
    if (Array.isArray(hits)) {
      for (const value of hits.slice(0, 4)) {
        const hit = record(value)
        const title = read(hit.title)
        const host = /^https?:\/\/([a-z0-9.-]+)(?::\d+)?(?:[/?#]|$)/i.exec(read(hit.url))?.[1] ?? ''
        if (title || host) rows.push({ text: clip(title || host, 140),
          detail: [title && host, excerpt(read(hit.description))].filter(Boolean).join('  \u00b7  ') })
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
  if (!rows.length && args.trim() && args.trim() !== '{}') {
    rows.push({ text: clip([input.command, input.path, input.file_path, input.query].map(read).find(Boolean) || args) })
  }
  if (result.trim()) rows.push({ text: clip(result) })
  return rows
}
