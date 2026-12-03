/**
 * `frange-media:<id>?n=<name>&t=<mime>&s=<bytes>` — what the bridge emits in place
 * of a deliverable `MEDIA:<path>` tag. Fetch goes to `GET /api/media/<id>` with
 * the bearer token; on web the bytes become a blob URL the DOM can use.
 */
import { Platform } from 'react-native'
import type { Pairing } from './pairing'

export interface MediaRef {
  id: string
  name: string
  mime: string
  size: number
  isImage: boolean
  isAudio: boolean
}

const TAG_LINE = /^(!)?\[([^\]]*)\]\((frange-media:[^)\s]+)\)\s*$/

function decode(s: string): string {
  try { return decodeURIComponent(s.replace(/\+/g, ' ')) } catch { return s }
}

export function parseMediaUrl(url: string): MediaRef | null {
  if (!url.startsWith('frange-media:')) return null
  const id = url.slice('frange-media:'.length).split('?')[0]
  if (!id) return null
  const params: Record<string, string> = {}
  const query = url.includes('?') ? url.slice(url.indexOf('?') + 1) : ''
  for (const part of query.split('&')) {
    const eq = part.indexOf('=')
    if (eq > 0) params[part.slice(0, eq)] = decode(part.slice(eq + 1))
  }
  const mime = params.t || 'application/octet-stream'
  const size = params.s !== undefined ? Number.parseInt(params.s, 10) : -1
  return {
    id,
    name: params.n || id,
    mime,
    size: Number.isFinite(size) ? size : -1,
    isImage: mime.startsWith('image/'),
    isAudio: mime.startsWith('audio/'),
  }
}

/** A line that is exactly one `![n](frange-media:…)` / `[n](…)` tag → media block. */
export function mediaTagLine(line: string): { name: string; ref: MediaRef } | null {
  const m = TAG_LINE.exec(line.trim())
  if (!m) return null
  const ref = parseMediaUrl(m[3])
  if (!ref) return null
  return { name: m[2] || ref.name, ref }
}

export function formatBytes(bytes: number): string {
  if (bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

async function fetchMediaBlobUrl(pairing: Pairing, ref: MediaRef): Promise<string> {
  const res = await fetch(`${pairing.baseUrl}/api/media/${encodeURIComponent(ref.id)}`, {
    headers: { authorization: `Bearer ${pairing.token}` },
  })
  if (!res.ok) throw new Error(`media ${res.status}`)
  return URL.createObjectURL(await res.blob())
}

/** Web only. Caller owns the returned URL: revoke it on unmount. */
export function loadMediaBlobUrl(pairing: Pairing, ref: MediaRef): Promise<string> {
  if (Platform.OS !== 'web') return Promise.reject(new Error('media blobs are web-only'))
  return fetchMediaBlobUrl(pairing, ref)
}

/** Inline `frange-media:` link in text: fetch the file and open it in a new tab. */
export async function openMediaLink(pairing: Pairing, url: string): Promise<void> {
  const ref = parseMediaUrl(url)
  if (!ref || Platform.OS !== 'web') return
  try {
    const blobUrl = await fetchMediaBlobUrl(pairing, ref)
    window.open(blobUrl, '_blank', 'noopener')
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000)
  } catch { /* dead link: render quietly */ }
}
