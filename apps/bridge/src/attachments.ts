/**
 * Turn AG-UI user-message content parts into hermes attachments.
 *
 * Mirrors the official desktop client: images queue as vision input for the next
 * prompt (`image.attach_bytes`); everything else — PDFs, archives, code, audio — is
 * materialized into the session workspace with `file.attach`, which returns an
 * `@file:` reference the prompt carries so the agent's file tools can open it.
 */
import type { HermesGateway } from './hermes.js'
import type { UploadStore } from './uploads.js'

interface PartSource {
  type?: string
  value?: string
  mimeType?: string
  url?: string
}

interface ContentPart {
  type?: string
  text?: string
  source?: PartSource
  metadata?: Record<string, unknown>
}

export interface StagedPrompt {
  text: string
  /** Files that could not be staged, surfaced to the agent so it can say so honestly. */
  failed: string[]
}

const ATTACH_TIMEOUT_MS = 180_000

/** The only formats `image.attach_bytes` accepts (hermes session_images.py). */
const IMAGE_EXTS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

function imageExt(mime: string | undefined, name: string): string | null {
  const fromMime = IMAGE_EXTS[(mime ?? '').toLowerCase().split(';')[0].trim()]
  if (fromMime) return fromMime
  const suffix = name.split('.').pop()?.toLowerCase() ?? ''
  if (!['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(suffix)) return null
  return suffix === 'jpeg' ? 'jpg' : suffix
}

/** Rewrites the suffix to match the image type the gateway will see. */
function withExt(name: string, ext: string): string {
  const base = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name
  return `${base}.${ext}`
}

function nameOf(part: ContentPart, index: number): string {
  const meta = part.metadata ?? {}
  const given = (meta.filename ?? meta.name) as unknown
  if (typeof given === 'string' && given.trim()) return given.trim().replace(/[\\/]/g, '_')
  const ext = (part.source?.mimeType ?? '').split('/')[1]?.split(/[;+]/)[0] || 'bin'
  return `attachment-${index + 1}.${ext}`
}

export async function stagePrompt(
  gateway: HermesGateway,
  sessionId: string,
  content: unknown,
  uploads: UploadStore,
): Promise<StagedPrompt> {
  if (typeof content === 'string') return { text: content, failed: [] }
  if (!Array.isArray(content)) return { text: '', failed: [] }

  const typed = content.map(p => (typeof p === 'string' ? ({ type: 'text', text: p } as ContentPart) : (p as ContentPart)))
  const text = typed.filter(p => p?.type === 'text').map(p => p.text ?? '').join('')
  const refs: string[] = []
  const failed: string[] = []

  for (const [i, part] of typed.entries()) {
    if (!part || part.type === 'text') continue
    let name = nameOf(part, i)
    let src = part.source
    // Uploaded out-of-band (POST /api/uploads); the message only carries `upload:<id>`.
    if (src?.type === 'url' && typeof src.value === 'string' && src.value.startsWith('upload:')) {
      const taken = await uploads.take(src.value.slice(7))
      if (taken) {
        name = (part.metadata?.filename as string | undefined) || taken.meta.name || name
        src = { type: 'data', value: taken.bytes.toString('base64'), mimeType: taken.meta.mimeType }
      }
    }
    if (src?.type !== 'data' || !src.value) {
      failed.push(name)
      continue
    }
    const attachAsFile = async () => {
      const res = await gateway.rpc<{ ref_text?: string }>(
        'file.attach',
        { session_id: sessionId, data_url: `data:${src.mimeType || 'application/octet-stream'};base64,${src.value}`, name },
        ATTACH_TIMEOUT_MS,
      )
      if (res?.ref_text) refs.push(res.ref_text)
      else failed.push(name)
    }
    try {
      const ext = part.type === 'image' ? imageExt(src.mimeType, name) : null
      if (part.type === 'image' && ext) {
        name = withExt(name, ext)
        try {
          const res = await gateway.rpc<{ text?: string; path?: string }>(
            'image.attach_bytes',
            { session_id: sessionId, content_base64: src.value, filename: name, ext },
            ATTACH_TIMEOUT_MS,
          )
          // The queued image reaches vision-capable models natively; the marker + path lets a
          // text-only model hand the file to a vision tool instead of claiming nothing arrived.
          refs.push([res?.text ?? `[User attached image: ${name}]`, res?.path ? `(saved at ${res.path})` : ''].filter(Boolean).join(' '))
        } catch (e) {
          console.warn(`[attach] ${name} image.attach_bytes failed, trying file.attach:`, (e as Error).message)
          await attachAsFile()
        }
      } else {
        await attachAsFile()
      }
    } catch (e) {
      console.warn(`[attach] ${name} failed:`, (e as Error).message)
      failed.push(name)
    }
  }

  const parts = [text.trim(), ...refs]
  if (failed.length) parts.push(`(These attachments could not be delivered to you: ${failed.join(', ')}.)`)
  return { text: parts.filter(Boolean).join('\n\n'), failed }
}
