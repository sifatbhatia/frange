/**
 * Attachments: anything the user can paste, drop, pick or photograph becomes an
 * `Attachment` (base64 in memory) and travels to the bridge as an AG-UI content part.
 * Images become `image` parts (vision); every other file type becomes a `document` part,
 * which Hermes materializes in the session workspace for its file tools.
 */
import { Platform } from 'react-native'

export interface Attachment {
  id: string
  name: string
  mimeType: string
  size: number
  base64: string
  kind: 'image' | 'file'
}

/** Hermes rejects uploads over 25 MB decoded; stay clear of the edge. */
export const MAX_ATTACH_BYTES = 20 * 1024 * 1024

const VISION_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/bmp'])

let counter = 0
const uid = () => `att-${Date.now().toString(36)}-${++counter}`

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function make(name: string, mimeType: string, size: number, base64: string): Attachment {
  const type = mimeType || 'application/octet-stream'
  return { id: uid(), name, mimeType: type, size, base64, kind: VISION_TYPES.has(type.toLowerCase()) ? 'image' : 'file' }
}

export class AttachmentError extends Error {}

function assertSize(name: string, size: number) {
  if (size > MAX_ATTACH_BYTES) throw new AttachmentError(`${name} is ${formatSize(size)} — the limit is ${formatSize(MAX_ATTACH_BYTES)}.`)
  if (size === 0) throw new AttachmentError(`${name} is empty.`)
}

/** Browser File → Attachment (paste, drop, file input). */
export async function fromWebFile(file: File): Promise<Attachment> {
  const name = file.name || (file.type.startsWith('image/') ? `pasted.${file.type.split('/')[1] || 'png'}` : 'pasted-file')
  assertSize(name, file.size)
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new AttachmentError(`Could not read ${name}.`))
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.readAsDataURL(file)
  })
  return make(name, file.type, file.size, base64)
}

/** Pick any file type with the system document picker. */
export async function pickFiles(): Promise<Attachment[]> {
  const DocumentPicker = await import('expo-document-picker')
  const result = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: true, copyToCacheDirectory: true })
  if (result.canceled) return []
  const out: Attachment[] = []
  for (const asset of result.assets) {
    if (Platform.OS === 'web' && asset.file) {
      out.push(await fromWebFile(asset.file))
      continue
    }
    const { File } = await import('expo-file-system')
    const file = new File(asset.uri)
    const size = asset.size ?? file.size ?? 0
    assertSize(asset.name, size)
    out.push(make(asset.name, asset.mimeType ?? file.type ?? '', size, await file.base64()))
  }
  return out
}

/** Pick photos from the library (native) or the file chooser (web). */
export async function pickPhotos(): Promise<Attachment[]> {
  const ImagePicker = await import('expo-image-picker')
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, base64: true, quality: 0.9 })
  return assetsToAttachments(result)
}

export async function takePhoto(): Promise<Attachment[]> {
  const ImagePicker = await import('expo-image-picker')
  const perm = await ImagePicker.requestCameraPermissionsAsync()
  if (!perm.granted) throw new AttachmentError('Camera access is off. Enable it in Settings to take photos.')
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], base64: true, quality: 0.9 })
  return assetsToAttachments(result)
}

function assetsToAttachments(result: import('expo-image-picker').ImagePickerResult): Attachment[] {
  if (result.canceled) return []
  return result.assets.map((a, i) => {
    const name = a.fileName ?? `photo-${Date.now()}-${i + 1}.${(a.mimeType ?? 'image/jpeg').split('/')[1] ?? 'jpg'}`
    const base64 = a.base64 ?? ''
    const size = Math.floor((base64.length * 3) / 4)
    assertSize(name, size)
    return make(name, a.mimeType ?? 'image/jpeg', size, base64)
  })
}

/**
 * AG-UI user-message content: the typed text plus one part per attachment. Each part references
 * a file already uploaded to the bridge (`upload:<id>`), so the message itself stays small.
 */
export function toContent(text: string, attachments: Attachment[], uploadIds: string[]): string | Record<string, unknown>[] {
  if (!attachments.length) return text
  return [
    { type: 'text', text },
    ...attachments.map((a, i) => ({
      type: a.kind === 'image' ? 'image' : 'document',
      source: { type: 'url', value: `upload:${uploadIds[i]}`, mimeType: a.mimeType },
      metadata: { filename: a.name, size: a.size },
    })),
  ]
}

/** Files carried by a paste or drop event (web). */
export function filesFromTransfer(data: DataTransfer | null | undefined): File[] {
  if (!data) return []
  const files = Array.from(data.files ?? [])
  if (files.length) return files
  return Array.from(data.items ?? []).filter(i => i.kind === 'file').map(i => i.getAsFile()).filter((f): f is File => !!f)
}

/**
 * Past user messages carry their attachments as workspace references in the text
 * (`@file:…`, `[User attached image: …]`). Split them back out so history shows chips.
 */
export function splitAttachmentRefs(text: string): { body: string; names: string[] } {
  const names: string[] = []
  const nameOf = (p: string) => p.trim().replace(/\s+\(\d+ tokens?\)$/, '').split(/[\\/]/).pop() ?? p
  // Hermes appends the staged files' contents under a marker; fold that block into chips.
  const marker = text.search(/\n*---\s*Attached Context\s*---/)
  const head = marker >= 0 ? text.slice(0, marker) : text
  if (marker >= 0) {
    for (const m of text.slice(marker).matchAll(/@file:(.+?)(?:\s+[(—]|$)/gm)) names.push(nameOf(m[1]))
  }
  const kept: string[] = []
  for (const line of head.split('\n')) {
    const file = line.match(/^@file:(.+)$/)
    const img = line.match(/^\[User attached image: ([^\]]+)\]/)
    if (file) names.push(nameOf(file[1]))
    else if (img) names.push(img[1])
    else kept.push(line)
  }
  return { body: kept.join('\n').trim(), names: [...new Set(names)] }
}
