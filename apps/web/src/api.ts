// The bridge layer is shared verbatim with the native shells — no server-side proxy of any kind.
export { createBridgeClient, verifyPairing, friendlyError } from '../../lynx/src/data/index.js'
export { manualPairing, parsePairingLink } from '../../lynx/src/data/pairing.js'
export { historyToSegments, transcriptRows } from '../../lynx/src/ui/store.js'
export { watchConversation } from '../../lynx/src/ui/reopen.js'
export { queueSteer, interruptAndWait } from '../../lynx/src/ui/steer.js'
export type { BridgeClient, BridgeConfig, OpenedThread, SessionRow, SubagentRow, PendingPrompt, Catalog } from '../../lynx/src/data/index.js'

/** The pairing lives only here — memory, never storage, never a URL, never a log line. */
export interface Session {
  baseUrl: string
  token: string
}

// A LAN preview may expose getRandomValues but not the secure-context
// randomUUID helper. Keep the same UUID shape on either origin.
export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  return Array.from(bytes, (b, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0')).join('')
}

export { readFusionRoute, readFusionConfirmation, fusionCaption, fusionDetail } from '../../lynx/src/model/fusion-route.js'
export type { FusionTurn, FusionConfirmation } from '../../lynx/src/model/fusion-route.js'
export type { UploadRef, FusionPair } from '../../lynx/src/data/index.js'

/** Upload one browser File through the bridge. Reads locally with FileReader, posts the
 *  authenticated base64 JSON, and requires a nonempty id before anything is trusted. */
export async function uploadFile(session: Session, file: File, signal?: AbortSignal): Promise<import('../../lynx/src/data/index.js').UploadRef> {
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result ?? '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : '')
    }
    reader.onerror = () => reject(new Error('The file could not be read.'))
    reader.readAsDataURL(file)
  })
  if (!base64) throw new Error('The file could not be read.')
  let response: Response
  try {
    response = await fetch(`${session.baseUrl.replace(/\/$/, '')}/api/uploads`, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, mimeType: file.type || 'application/octet-stream', base64 }),
    })
  } catch {
    throw new Error('The upload could not reach your PC.')
  }
  if (!response.ok) throw new Error('The bridge refused the upload.')
  let payload: unknown
  try { payload = await response.json() } catch { throw new Error('The bridge answered the upload malformed.') }
  const id = payload && typeof payload === 'object' && typeof (payload as { id?: unknown }).id === 'string'
    ? (payload as { id: string }).id.trim() : ''
  if (!id) throw new Error('The bridge did not return an upload id.')
  return { id, name: file.name, mime: file.type || 'application/octet-stream', size: file.size }
}
