/**
 * What was said in a coding-agent thread, kept by the bridge so the thread reopens with its history. Hermes keeps its
 * own sessions server-side; ACP agents only offer to replay theirs, so the bridge writes the rows the apps already
 * know how to show (user, assistant with tool calls, tool results, reasoning) to one small file per thread.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Json } from './acp.js'

const SAFE_ID = /^[A-Za-z0-9-]{8,64}$/

export class AcpTranscripts {
  constructor(private readonly dir: string) {}

  private file(threadId: string): string | null {
    return SAFE_ID.test(threadId) ? join(this.dir, `${threadId}.json`) : null
  }

  read(threadId: string): Json[] {
    const file = this.file(threadId)
    if (!file || !existsSync(file)) return []
    try { return JSON.parse(readFileSync(file, 'utf8')) as Json[] } catch { return [] }
  }

  append(threadId: string, rows: Json[]) {
    const file = this.file(threadId)
    if (!file || rows.length === 0) return
    mkdirSync(this.dir, { recursive: true })
    writeFileSync(file, JSON.stringify([...this.read(threadId), ...rows]))
  }

  remove(threadId: string) {
    const file = this.file(threadId)
    if (file && existsSync(file)) rmSync(file)
  }
}
