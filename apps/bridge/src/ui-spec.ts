/**
 * Streaming parser for ```` ```ui-spec ```` blocks in assistant text.
 *
 * Blocks are stripped from visible text and re-emitted as `open-generative-ui`
 * activity content. While a block streams the parser emits `building` snapshots
 * (same index, so clients update one placeholder); the closing fence emits the
 * parsed spec as `ready` (or `error` when malformed). Chunk boundaries are
 * arbitrary: a fence opener may split across chunks, so the parser holds back a
 * tail of up to the fence length until it can decide.
 */

import { isHermesWidgetPayload, renderStoredWidgetById, renderWidgetCard } from './widget-card.js'

export interface UiSpecContent {
  status: 'building' | 'ready' | 'error'
  initialHeight?: number
  placeholderMessages?: string[]
  css?: string
  html?: string
  jsFunctions?: Record<string, string>
  jsExpressions?: Record<string, string>
  /** Present when status is 'error'. */
  error?: string
}

export type UiPiece =
  | { kind: 'text'; text: string }
  | { kind: 'activity'; index: number; content: UiSpecContent }

const OPEN_FENCE = '```ui-spec'
const OPEN_WIDGET_FENCE = '```widget'
const WIDGET_DIRECTIVE_PREFIX = '::widget'
const CLOSE_FENCE = '```'
const MAX_BODY = 400_000

export interface UiSpecParserOptions {
  /** Resolves the most recently created widget id (`w_...`) when the model emits bare `::widget`. */
  fallbackWidgetId?: () => string | null
  /** Optional override for `<hermesRoot>/widgets` (used by tests). */
  widgetsDir?: string
}

/**
 * The parser is line-oriented because a mention of the format mid-sentence
 * ("I can answer with a ```ui-spec block") must stay plain text: an opening fence
 * only counts at the start of a line, and the block only becomes a card once the
 * body's first non-whitespace character is `{`. States: outside, pending (opening
 * line consumed, waiting for the first body character), card.
 */
export class UiSpecParser {
  private outside = ''
  /** True when the start of `outside` is also the start of a line in the stream. */
  private sol = true
  private state: 'outside' | 'pending' | 'card' = 'outside'
  private openingLine = ''
  private blockBuf = ''
  private activityCount = 0
  private hintKey = ''

  constructor(private readonly opts: UiSpecParserOptions = {}) {}

  feed(chunk: string): UiPiece[] {
    const pieces: UiPiece[] = []
    this.outside += chunk

    for (;;) {
      if (this.state === 'outside') {
        const open = findOpeningOrWidgetLine(this.outside, this.sol)
        if (!open) {
          // No complete opening line — hold back only a trailing partial one.
          const emitLen = this.outside.length - holdbackLen(this.outside, this.sol)
          if (emitLen > 0) {
            pieces.push({ kind: 'text', text: this.outside.slice(0, emitLen) })
            this.sol = this.outside[emitLen - 1] === '\n'
            this.outside = this.outside.slice(emitLen)
          }
          break
        }
        if (open.kind === 'widget-directive') {
          const widgetId = open.widgetId ?? this.opts.fallbackWidgetId?.() ?? null
          const rendered = widgetId ? renderStoredWidgetById(widgetId, this.opts.widgetsDir) : null
          if (open.start > 0) {
            pieces.push({ kind: 'text', text: this.outside.slice(0, open.start) })
          }
          if (rendered) {
            this.activityCount += 1
            pieces.push({ kind: 'activity', index: this.activityCount, content: rendered })
          } else {
            pieces.push({ kind: 'text', text: this.outside.slice(open.start, open.end) })
          }
          this.outside = this.outside.slice(open.end)
          this.sol = true
          continue
        }
        if (open.start > 0) {
          pieces.push({ kind: 'text', text: this.outside.slice(0, open.start) })
          this.sol = this.outside[open.start - 1] === '\n'
        }
        this.openingLine = this.outside.slice(open.start, open.end)
        this.outside = this.outside.slice(open.end)
        this.sol = true // the opening line ended with a line break
        this.state = 'pending'
        this.blockBuf = ''
        this.hintKey = ''
      }

      if (this.state === 'pending') {
        this.blockBuf += this.outside
        this.outside = ''
        const first = this.blockBuf.search(/\S/)
        if (first === -1) break // only whitespace so far
        if (this.blockBuf[first] === '{') {
          this.activityCount += 1
          pieces.push({ kind: 'activity', index: this.activityCount, content: { status: 'building' } })
          this.state = 'card'
        } else {
          // Not a card: the fence mention and everything held is plain text, and
          // the same fence is never re-detected because it leaves as text here.
          const text = this.openingLine + this.blockBuf
          pieces.push({ kind: 'text', text })
          this.blockBuf = ''
          this.state = 'outside'
          this.sol = text.endsWith('\n')
          break
        }
      }

      if (this.state === 'card') {
        this.blockBuf += this.outside
        this.outside = ''
        const closeAt = findCloseFence(this.blockBuf)
        if (closeAt === -1) {
          // Hints the partial buffer already reveals drive the placeholder while the rest streams.
          const hints = readHints(this.blockBuf)
          const key = `${hints.initialHeight ?? ''}|${hints.messagesKey}`
          if (key !== this.hintKey && key !== '|') {
            this.hintKey = key
            const content: UiSpecContent = { status: 'building' }
            if (hints.initialHeight != null) content.initialHeight = hints.initialHeight
            if (hints.placeholderMessages) content.placeholderMessages = hints.placeholderMessages
            pieces.push({ kind: 'activity', index: this.activityCount, content })
          }
          break
        }
        const body = this.blockBuf.slice(0, closeAt)
        // Anything after the closer is outside text again — requeue it.
        this.outside = this.blockBuf.slice(closeAt + CLOSE_FENCE.length) + this.outside
        this.blockBuf = ''
        this.state = 'outside'
        this.sol = false // mid-line unless a line break follows, unknown here
        pieces.push({ kind: 'activity', index: this.activityCount, content: parseSpec(body) })
      }
    }

    return pieces
  }

  /** Turn end: a cut-off card is an error piece; anything else is the plain text it always was. */
  flush(): UiPiece[] {
    const pieces: UiPiece[] = []
    if (this.state === 'card') {
      pieces.push({ kind: 'activity', index: this.activityCount, content: { status: 'error', error: 'This card was cut off before it finished.' } })
    } else if (this.state === 'pending') {
      const text = this.openingLine + this.blockBuf + this.outside
      if (text) pieces.push({ kind: 'text', text })
    } else if (this.outside) {
      // Handle a trailing `::widget...` line with no final newline.
      const trailing = matchWidgetDirectiveLine(this.outside, this.sol)
      if (trailing) {
        const widgetId = trailing.widgetId ?? this.opts.fallbackWidgetId?.() ?? null
        const rendered = widgetId ? renderStoredWidgetById(widgetId, this.opts.widgetsDir) : null
        if (rendered) {
          this.activityCount += 1
          pieces.push({ kind: 'activity', index: this.activityCount, content: rendered })
        } else {
          pieces.push({ kind: 'text', text: this.outside })
        }
      } else {
        pieces.push({ kind: 'text', text: this.outside })
      }
    }
    this.outside = ''
    this.state = 'outside'
    this.blockBuf = ''
    this.openingLine = ''
    return pieces
  }
}

type LineMatch =
  | { kind: 'fence'; start: number; end: number }
  | { kind: 'widget-directive'; start: number; end: number; widgetId: string | null }

function matchWidgetDirectiveLine(line: string, isSol: boolean): { widgetId: string | null } | null {
  if (!isSol) return null
  const m = /^ {0,3}::widget(?:\{([^}]*)\})?[ \t]*\r?$/.exec(line)
  if (!m) return null
  const attrs = m[1] ?? ''
  const idMatch = /\bid\s*=\s*"(w_[A-Za-z0-9]{6,40})"/.exec(attrs)
  return { widgetId: idMatch ? idMatch[1] : null }
}

/**
 * The first complete opening fence (` ```ui-spec ` or ` ```widget `) or `::widget` directive line
 * in `buf`. `solAtStart` tells whether offset 0 is a line start in the stream.
 */
function findOpeningOrWidgetLine(buf: string, solAtStart: boolean): LineMatch | null {
  let pos = 0
  for (;;) {
    const isSol = pos === 0 ? solAtStart : true
    const nl = buf.indexOf('\n', pos)
    if (nl === -1) return null
    const line = buf.slice(pos, nl)
    if (isSol && /^ {0,3}```(?:ui-spec|widget)[ \t]*\r?$/.test(line)) {
      return { kind: 'fence', start: pos, end: nl + 1 }
    }
    const wd = matchWidgetDirectiveLine(line, isSol)
    if (wd) {
      return { kind: 'widget-directive', start: pos, end: nl + 1, widgetId: wd.widgetId }
    }
    pos = nl + 1
    if (pos >= buf.length) return null
  }
}

/**
 * How much of `buf`'s tail could still become an opening line: the last line is
 * nothing but up to 3 spaces plus a prefix of the fence (or the full fence plus
 * trailing spaces/tabs/CR, waiting for its line break). Everything else is safe to emit.
 */
function holdbackLen(buf: string, solAtStart: boolean): number {
  const nl = buf.lastIndexOf('\n')
  const lineStart = nl === -1 ? 0 : nl + 1
  if (lineStart > 0 || solAtStart) {
    const tail = buf.slice(lineStart)
    if (tail && couldBeOpeningLine(tail)) return tail.length
  }
  return 0
}

function couldBeOpeningLine(tail: string): boolean {
  const indent = tail.match(/^ */)?.[0].length ?? 0
  if (indent > 3) return false
  const rest = tail.slice(indent)
  if (rest === '') return true // just spaces so far
  if ((OPEN_FENCE.startsWith(rest) || OPEN_WIDGET_FENCE.startsWith(rest) || WIDGET_DIRECTIVE_PREFIX.startsWith(rest)) && !rest.includes(' ')) return true
  if (rest.startsWith(OPEN_FENCE) && /^```ui-spec[ \t]*\r?$/.test(rest)) return true
  if (rest.startsWith(OPEN_WIDGET_FENCE) && /^```widget[ \t]*\r?$/.test(rest)) return true
  if (rest.startsWith(WIDGET_DIRECTIVE_PREFIX) && !rest.includes('\n')) return true
  return false
}

/**
 * The first closing fence in `buf`: "```" at the start of a line (up to 3 spaces of
 * indent) or preceded on its line by `}` plus optional whitespace. A mid-content
 * "```" (inside an html string) does not close the block.
 */
function findCloseFence(buf: string): number {
  let i = buf.indexOf(CLOSE_FENCE)
  while (i !== -1) {
    const lineStart = buf.lastIndexOf('\n', i - 1) + 1
    const prefix = buf.slice(lineStart, i)
    if (/^ {0,3}$/.test(prefix) || /}\s*$/.test(prefix)) return i
    i = buf.indexOf(CLOSE_FENCE, i + 1)
  }
  return -1
}

/** initialHeight / placeholderMessages legible in a partial JSON body. */
function readHints(buf: string): { initialHeight?: number; placeholderMessages?: string[]; messagesKey: string } {
  const out: { initialHeight?: number; placeholderMessages?: string[]; messagesKey: string } = { messagesKey: '' }
  const h = /"initialHeight"\s*:\s*(\d+(?:\.\d+)?)\s*[,}]/.exec(buf)
  if (h) out.initialHeight = Number(h[1])
  const m = /"placeholderMessages"\s*:\s*(\[[^\]]*\])/.exec(buf)
  if (m) {
    try {
      const arr = JSON.parse(m[1])
      if (Array.isArray(arr)) {
        const msgs = arr.filter((x): x is string => typeof x === 'string')
        if (msgs.length) out.placeholderMessages = msgs
        out.messagesKey = m[1]
      }
    } catch { /* partial or invalid array — no hint yet */ }
  }
  return out
}

/** Remove trailing commas before } or ] — only outside JSON strings. */
function stripTrailingCommas(s: string): string {
  let out = ''
  let inStr = false
  let esc = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      out += c
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; out += c; continue }
    if (c === ',') {
      let j = i + 1
      while (j < s.length && /\s/.test(s[j])) j++
      if (s[j] === '}' || s[j] === ']') continue // drop the comma
    }
    out += c
  }
  return out
}

export function parseSpec(body: string): UiSpecContent {
  if (body.length > MAX_BODY) return { status: 'error', error: 'This card is too large to show.' }
  const trimmed = body.trim()
  let spec: unknown
  try {
    spec = JSON.parse(trimmed)
  } catch {
    // Repair once: prose around the JSON and trailing commas are common model slips.
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start !== -1 && end > start) {
      try {
        spec = JSON.parse(stripTrailingCommas(trimmed.slice(start, end + 1)))
      } catch { /* falls through to the malformed error */ }
    }
  }
  if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) {
    return { status: 'error', error: "The card's data was malformed, so it can't be shown." }
  }
  const raw = spec as Record<string, unknown>

  const stringsOnly = (v: unknown): Record<string, string> | undefined => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
    const out: Record<string, string> = {}
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (typeof val === 'string') out[k] = val
    }
    return Object.keys(out).length ? out : undefined
  }

  let initialHeight: number | undefined
  if (typeof raw.initialHeight === 'number' && Number.isFinite(raw.initialHeight)) {
    initialHeight = Math.min(1600, Math.max(60, raw.initialHeight))
  }

  let placeholderMessages: string[] | undefined
  if (Array.isArray(raw.placeholderMessages)) {
    const msgs = raw.placeholderMessages.filter((m): m is string => typeof m === 'string').slice(0, 5).map(m => m.slice(0, 120))
    if (msgs.length) placeholderMessages = msgs
  }

  const css = typeof raw.css === 'string' && raw.css.trim() ? raw.css : undefined
  const html = typeof raw.html === 'string' && raw.html.trim() ? raw.html : undefined
  if (!html && !css) {
    // If the model emitted a Hermes widget JSON payload inside ```widget or ```ui-spec, render it cleanly.
    if (isHermesWidgetPayload(raw)) return renderWidgetCard(raw)
    return { status: 'error', error: 'The card had nothing to show.' }
  }

  return {
    status: 'ready',
    initialHeight,
    placeholderMessages,
    css,
    html,
    jsFunctions: stringsOnly(raw.jsFunctions),
    jsExpressions: stringsOnly(raw.jsExpressions),
  }
}

/** Stored assistant text → pieces; `building` snapshots never persist, so they drop out. */
export function splitStoredText(text: string, opts?: UiSpecParserOptions): UiPiece[] {
  const parser = new UiSpecParser(opts)
  const pieces = [...parser.feed(text), ...parser.flush()]
  return pieces.filter(p => !(p.kind === 'activity' && p.content.status === 'building'))
}

interface RowLike {
  id?: unknown
  role?: unknown
  content?: unknown
  toolCalls?: unknown
  ts?: unknown
  [key: string]: unknown
}

/**
 * Expand stored transcript rows for rendering: an assistant row whose content holds a
 * ui-spec block (and carries no tool calls) becomes text rows plus activity rows, in
 * order. Everything else passes through untouched.
 */
export function expandStoredRows<T extends RowLike>(rows: T[]): T[] {
  const out: T[] = []
  for (const row of rows) {
    if (row.role !== 'assistant' || typeof row.content !== 'string' || row.toolCalls) {
      out.push(row)
      continue
    }
    const hasCardSyntax =
      row.content.includes(OPEN_FENCE) ||
      row.content.includes(OPEN_WIDGET_FENCE) ||
      row.content.includes(WIDGET_DIRECTIVE_PREFIX)
    if (!hasCardSyntax) {
      out.push(row)
      continue
    }
    let plain = ''
    let n = 0
    const flushText = () => {
      if (!plain.trim()) { n += 1; return }
      out.push({ ...row, id: n === 0 ? row.id : `${row.id}-p${n}`, content: plain.trim(), toolCalls: undefined } as unknown as T)
      plain = ''
      n += 1
    }
    for (const piece of splitStoredText(row.content)) {
      if (piece.kind === 'text') plain += piece.text
      else {
        flushText()
        out.push({
          id: `${row.id}-ui${piece.index}`,
          role: 'activity',
          activityType: 'open-generative-ui',
          activityContent: piece.content,
          ts: row.ts,
        } as unknown as T)
      }
    }
    flushText()
  }
  return out
}
