/**
 * Rows Hermes's paged transcript truncates (a reply that carries a multi-megabyte inline image) cannot be shown
 * from it. The bridge keeps their full text and reasoning, keyed by session and row id, so only the first open
 * after such a row appears pays for a full resume. The text is stored media-rewritten (an inline image becomes a
 * small frange-media link); the reasoning as Hermes sent it. One JSON file in the data dir, mode 0600: as
 * sensitive as the transcript itself, deleted with the thread.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface FullRow {
  text: string | null
  reasoning: string | null
}

export class FullRows {
  private rows: Record<string, FullRow> | null = null

  constructor(private readonly file: string) {}

  private load(): Record<string, FullRow> {
    if (!this.rows) {
      try {
        this.rows = existsSync(this.file) ? (JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, FullRow>) : {}
      } catch {
        this.rows = {}
      }
    }
    return this.rows
  }

  private save() {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(this.load()), { mode: 0o600 })
  }

  get(sessionId: string, rowId: number): FullRow | undefined {
    return this.load()[`${sessionId}:${rowId}`]
  }

  put(sessionId: string, entries: Array<[number, FullRow]>) {
    if (!entries.length) return
    const rows = this.load()
    for (const [rowId, row] of entries) rows[`${sessionId}:${rowId}`] = row
    this.save()
  }

  remove(sessionId: string) {
    const rows = this.load()
    const prefix = `${sessionId}:`
    const keys = Object.keys(rows).filter(key => key.startsWith(prefix))
    if (!keys.length) return
    for (const key of keys) delete rows[key]
    this.save()
  }
}
