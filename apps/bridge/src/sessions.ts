/**
 * threadId ↔ hermes session mapping, persisted so bridge restarts keep continuity.
 * A thread is created on the app's first run for an unknown threadId.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface ThreadRecord {
  threadId: string
  sessionId: string
  createdAt: number
  title?: string
  /** The Hermes profile (a bot) this thread belongs to; absent for the default profile. */
  profile?: string
  /** The agent has been told which surface it is on. */
  told?: boolean
  /** Set for a coding-agent thread (an ACP agent such as OpenCode or Devin) instead of a Hermes session. */
  agent?: string
  /** The folder that agent works in. */
  cwd?: string
  /** The agent's own session id, used to resume it after a restart. */
  acpSessionId?: string
  /** The model the user picked on this agent thread (a config-option value, not a display name). */
  model?: string
  updatedAt?: number
}

export class SessionRegistry {
  private threads = new Map<string, ThreadRecord>()
  private readonly file: string

  constructor(dataDir: string) {
    this.file = join(dataDir, 'threads.json')
    if (existsSync(this.file)) {
      try {
        for (const rec of JSON.parse(readFileSync(this.file, 'utf8')) as ThreadRecord[]) {
          this.threads.set(rec.threadId, rec)
        }
      } catch { /* corrupt file — start fresh */ }
    }
  }

  get(threadId: string): ThreadRecord | undefined {
    return this.threads.get(threadId)
  }

  bySession(sessionId: string): ThreadRecord | undefined {
    for (const rec of this.threads.values()) if (rec.sessionId === sessionId) return rec
    return undefined
  }

  put(rec: ThreadRecord) {
    this.threads.set(rec.threadId, rec)
    this.flush()
  }

  remove(threadId: string) {
    this.threads.delete(threadId)
    this.flush()
  }

  list(): ThreadRecord[] {
    return [...this.threads.values()].sort((a, b) => b.createdAt - a.createdAt)
  }

  private flush() {
    writeFileSync(this.file, JSON.stringify([...this.threads.values()], null, 2))
  }
}
