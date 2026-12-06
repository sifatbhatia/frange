import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/** Bounded local cache because the gateway omits tool output when resuming. */
export class ToolResults {
  constructor(private readonly dir: string) {}

  private file(sessionId: string): string {
    return join(this.dir, `${createHash('sha256').update(sessionId).digest('hex')}.json`)
  }

  private read(sessionId: string): Record<string, string> {
    try {
      const file = this.file(sessionId)
      if (!existsSync(file)) return {}
      const value = JSON.parse(readFileSync(file, 'utf8'))
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
    } catch { return {} }
  }

  get(sessionId: string, toolId: string): string | undefined {
    const value = this.read(sessionId)[toolId]
    return typeof value === 'string' ? value : undefined
  }

  /** Every cached output of a session in one read (a thread open asks for up to a hundred). */
  all(sessionId: string): Record<string, string> {
    return this.read(sessionId)
  }

  remove(sessionId: string): void {
    try { rmSync(this.file(sessionId), { force: true }) } catch { /* Cache cleanup is best effort. */ }
  }

  put(sessionId: string, toolId: string, content: string): void {
    if (!sessionId || !toolId || !content) return
    try {
      mkdirSync(this.dir, { recursive: true })
      const entries = Object.entries(this.read(sessionId)).filter(([key]) => key !== toolId)
      entries.push([toolId, content.length > 20_000 ? content.slice(0, 20_000) + '\n\n[Output truncated.]' : content])
      writeFileSync(this.file(sessionId), JSON.stringify(Object.fromEntries(entries.slice(-100))), { mode: 0o600 })
    } catch { /* A cache failure must not interrupt the running agent. */ }
  }
}
