/** Present tool results as text, without treating literal backslashes as escapes. */
export function formatToolOutput(input: unknown, limit = 100_000): string {
  let value: unknown = input
  let truncatedByTool = false
  for (let depth = 0; depth < 4; depth++) {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (!trimmed || !['{', '[', '"'].includes(trimmed[0]!)) break
      try { value = JSON.parse(trimmed); continue } catch { break }
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const record = value as Record<string, unknown>
      truncatedByTool ||= record.truncated === true
      const field = ['content', 'output', 'stdout', 'matches_text', 'result', 'message', 'detail', 'error']
        .find(key => typeof record[key] === 'string' && !!String(record[key]).trim())
      if (field) { value = record[field]; continue }
    }
    break
  }
  let text: string
  if (typeof value === 'string') text = value
  else if (value == null) text = ''
  else { try { text = JSON.stringify(value, null, 2) } catch { text = String(value) } }
  if (truncatedByTool) text += '\n\n[Output truncated by the tool.]'
  if (text.length > limit) text = text.slice(0, limit) + '\n\n[Output truncated.]'
  return text
}
