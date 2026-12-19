// Pure slash-command helpers: completion application and the commands the
// app itself handles locally instead of forwarding to the bridge.

/**
 * Fill a completion into the draft. `from` is the bridge's replace offset in
 * Unicode code points; when missing or out of range the last whitespace-bound
 * token is replaced instead. The result never doubles the leading slash and
 * ends with exactly one trailing space.
 */
export function applyCompletion(draft: string, text: string, from?: number | null): string {
  const points = Array.from(draft)
  let start = typeof from === 'number' && Number.isInteger(from) && from >= 0 && from <= points.length ? from : -1
  if (start < 0) {
    start = 0
    for (let i = points.length - 1; i >= 0; i--) {
      if (/\s/.test(points[i])) {
        start = i + 1
        break
      }
    }
  }
  const prefix = points.slice(0, start).join('')
  let insert = text
  if (prefix.endsWith('/') && insert.startsWith('/')) insert = insert.slice(1)
  let result = `${prefix}${insert}`
  // A completed command keeps its leading slash even when the completion text omits it.
  if (draft.startsWith('/') && !result.startsWith('/')) result = `/${result}`
  return result.replace(/\s*$/, '') + ' '
}

/** Case- and slash-insensitive identity of a command token, for deduping local and remote rows. */
export function slashKey(text: string): string {
  return text.trim().replace(/^\//, '').toLowerCase()
}

/** Commands the app performs itself, matched only when the whole draft is the bare command. */
export function localSlash(text: string): 'new' | 'clear' | 'model' | null {
  const trimmed = text.trim()
  if (trimmed === '/new') return 'new'
  if (trimmed === '/clear') return 'clear'
  if (trimmed === '/model') return 'model'
  return null
}

/** A slash command worth forwarding to the bridge. The trailing whitespace-or-end
requirement is what keeps a path like /usr/bin from ever counting as a command. */
export function slashCommand(text: string): string | null {
  const trimmed = text.trim()
  return /^\/[\w-]+(?:\s|$)/.test(trimmed) ? trimmed : null
}
