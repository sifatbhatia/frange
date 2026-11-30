/**
 * Streaming parser for ```` ```ui-spec ```` blocks in the assistant text stream.
 *
 * A hermes skill teaches the agent to emit these blocks with the OpenIntelligentUI
 * field ordering (initialHeight, placeholderMessages, css, html, jsFunctions,
 * jsExpressions). The parser strips them from visible text and re-emits them as
 * `open-generative-ui` activity content matching the shape CopilotKit/OpenIntelligentUI
 * renderers consume.
 *
 * Chunk boundaries are arbitrary: a fence opener may split across chunks, so the
 * parser holds back a tail of up to FENCE_LEN chars until it can decide.
 */

export interface UiSpecContent {
  status: 'ready' | 'error'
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
const CLOSE_FENCE = '```'
/** Longest prefix of OPEN_FENCE we may need to hold at a chunk boundary. */
const HOLD_LEN = OPEN_FENCE.length

export class UiSpecParser {
  private outside = ''
  private inside = false
  private blockBuf = ''
  private activityCount = 0

  feed(chunk: string): UiPiece[] {
    const pieces: UiPiece[] = []
    this.outside += chunk

    for (;;) {
      if (!this.inside) {
        const openAt = this.outside.indexOf(OPEN_FENCE)
        if (openAt === -1) {
          // No opener in sight — but a trailing partial opener must be held back.
          const hold = holdbackIndex(this.outside, OPEN_FENCE)
          const emitLen = this.outside.length - hold
          if (emitLen > 0) {
            pieces.push({ kind: 'text', text: this.outside.slice(0, emitLen) })
            this.outside = this.outside.slice(emitLen)
          }
          break
        }
        // Emit everything before the opener as text, enter the block.
        if (openAt > 0) pieces.push({ kind: 'text', text: this.outside.slice(0, openAt) })
        this.outside = this.outside.slice(openAt + OPEN_FENCE.length)
        this.inside = true
        this.blockBuf = ''
      }

      if (this.inside) {
        this.blockBuf += this.outside
        this.outside = ''
        const closeAt = this.blockBuf.indexOf(CLOSE_FENCE)
        if (closeAt === -1) break
        const body = this.blockBuf.slice(0, closeAt)
        this.blockBuf = this.blockBuf.slice(closeAt + CLOSE_FENCE.length)
        // Anything after the closer is outside text again — requeue it.
        this.outside = this.blockBuf + this.outside
        this.blockBuf = ''
        this.inside = false
        this.activityCount += 1
        pieces.push({ kind: 'activity', index: this.activityCount, content: parseSpec(body) })
      }
    }

    return pieces
  }

  /** Turn end: anything still held renders as plain text (an unterminated block). */
  flush(): UiPiece[] {
    const pieces: UiPiece[] = []
    if (this.inside) {
      const text = OPEN_FENCE + this.blockBuf
      if (text.trim()) pieces.push({ kind: 'text', text })
    } else if (this.outside) {
      pieces.push({ kind: 'text', text: this.outside })
    }
    this.outside = ''
    this.inside = false
    this.blockBuf = ''
    return pieces
  }
}

/** How many chars at the end of `buf` could be the start of an opener (must be held back). */
function holdbackIndex(buf: string, fence: string): number {
  const max = Math.min(buf.length, fence.length - 1)
  for (let len = max; len > 0; len--) {
    if (buf.endsWith(fence.slice(0, len))) return len
  }
  return 0
}

function parseSpec(body: string): UiSpecContent {
  const trimmed = body.trim()
  try {
    const spec = JSON.parse(trimmed)
    if (typeof spec !== 'object' || spec === null) throw new Error('spec is not an object')
    return {
      status: 'ready',
      initialHeight: typeof spec.initialHeight === 'number' ? spec.initialHeight : undefined,
      placeholderMessages: Array.isArray(spec.placeholderMessages) ? spec.placeholderMessages.filter((m: unknown) => typeof m === 'string') : undefined,
      css: typeof spec.css === 'string' ? spec.css : undefined,
      html: typeof spec.html === 'string' ? spec.html : undefined,
      jsFunctions: spec.jsFunctions && typeof spec.jsFunctions === 'object' ? spec.jsFunctions : undefined,
      jsExpressions: spec.jsExpressions && typeof spec.jsExpressions === 'object' ? spec.jsExpressions : undefined,
    }
  } catch (e) {
    return { status: 'error', error: `ui-spec parse failed: ${(e as Error).message}` }
  }
}
