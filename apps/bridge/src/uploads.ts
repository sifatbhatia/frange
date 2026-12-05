/**
 * Out-of-band attachment staging. Files arrive over a plain HTTP upload and are referenced from the
 * chat message by id, so a large file never rides the AG-UI stream (whose frames the runtime echoes
 * back in full) and is held on disk only until the turn that carries it has staged it into Hermes.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, statSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface UploadMeta {
  name: string
  mimeType: string
  size: number
}

const TTL_MS = 60 * 60 * 1000

export class UploadStore {
  private readonly dir = join(tmpdir(), 'hermes-companion-uploads')
  private readonly meta = new Map<string, UploadMeta & { at: number }>()

  constructor() {
    // The folder is shared by every bridge on this PC (test bridges, a second instance):
    // never empty it on start, or one bridge deletes another's pending uploads. Old files
    // age out through the sweep instead.
    mkdirSync(this.dir, { recursive: true })
    this.sweep()
    setInterval(() => this.sweep(), 10 * 60 * 1000).unref()
  }

  async put(bytes: Buffer, meta: Omit<UploadMeta, 'size'>): Promise<string> {
    const id = randomUUID()
    mkdirSync(this.dir, { recursive: true })
    await writeFile(join(this.dir, id), bytes)
    this.meta.set(id, { ...meta, size: bytes.length, at: Date.now() })
    return id
  }

  /** Read and forget an upload (one turn consumes it). */
  async take(id: string): Promise<{ bytes: Buffer; meta: UploadMeta } | null> {
    const meta = this.meta.get(id)
    if (!meta || !/^[0-9a-f-]{36}$/.test(id)) return null
    this.meta.delete(id)
    const file = join(this.dir, id)
    try {
      return { bytes: await readFile(file), meta }
    } catch {
      return null
    } finally {
      unlink(file).catch(() => {})
    }
  }

  private sweep() {
    const cutoff = Date.now() - TTL_MS
    for (const [id, m] of this.meta) if (m.at < cutoff) { this.meta.delete(id); unlink(join(this.dir, id)).catch(() => {}) }
    // A timer must never take the bridge down: the folder can vanish under us (temp cleanup).
    let files: string[] = []
    try { files = readdirSync(this.dir) } catch { return }
    for (const f of files) {
      try { if (statSync(join(this.dir, f)).mtimeMs < cutoff) unlink(join(this.dir, f)).catch(() => {}) } catch { /* raced */ }
    }
  }
}
