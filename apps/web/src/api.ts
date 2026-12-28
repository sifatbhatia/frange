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

/**
 * Record a locally downscaled short clip in browsers that can capture the
 * source's audio tracks and encode video. Keep originals for every other case.
 */
async function prepareBrowserVideo(file: File, signal: AbortSignal): Promise<File> {
  const video = document.createElement('video') as HTMLVideoElement & { captureStream?: () => MediaStream }
  if (file.size < 2 * 1024 * 1024 || !video.captureStream || typeof MediaRecorder === 'undefined') return file
  const type = ['video/mp4;codecs=avc1.42001f,mp4a.40.2', 'video/webm;codecs=vp9,opus']
    .find(mime => MediaRecorder.isTypeSupported(mime))
  if (!type) return file
  const url = URL.createObjectURL(file)
  const timer = new AbortController()
  const timeout = window.setTimeout(() => timer.abort(), 24_000)
  const cancel = () => timer.abort()
  signal.addEventListener('abort', cancel, { once: true })
  let captured: MediaStream | undefined
  let scaled: MediaStream | undefined
  let recorder: MediaRecorder | undefined
  let animation = 0
  try {
    signal.throwIfAborted()
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    await new Promise<void>((resolve, reject) => {
      timer.signal.addEventListener('abort', () => reject(timer.signal.reason), { once: true })
      video.addEventListener('loadeddata', () => resolve(), { once: true })
      video.addEventListener('error', () => reject(new Error('Video could not be decoded.')), { once: true })
      video.src = url
    })
    const { videoWidth: width, videoHeight: height, duration } = video
    const portrait = width < height
    const scale = Math.min((portrait ? 1080 : 1920) / width, (portrait ? 1920 : 1080) / height)
    if (!Number.isFinite(duration) || duration <= 0 || duration > 18 || scale >= 1 ||
        file.size * 8 / duration < 5_000_000) return file
    // The browser does not reliably expose encoded color and frame-rate metadata.
    // Use only the decoder's supported MP4 input and keep nonstandard sources through Original.
    const canvas = document.createElement('canvas')
    if (!canvas.captureStream) return file
    canvas.width = Math.floor(width * scale / 2) * 2
    canvas.height = Math.floor(height * scale / 2) * 2
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) return file
    captured = video.captureStream()
    scaled = canvas.captureStream(60)
    for (const audio of captured.getAudioTracks()) scaled.addTrack(audio)
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    const encode = new MediaRecorder(scaled, {
      mimeType: type, videoBitsPerSecond: Math.min(14_000_000, Math.round(file.size * 4.8 / duration)),
      audioBitsPerSecond: 192_000,
    })
    recorder = encode
    const chunks: Blob[] = []
    const encoded = new Promise<Blob>((resolve, reject) => {
      timer.signal.addEventListener('abort', () => reject(timer.signal.reason), { once: true })
      encode.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      encode.onerror = () => reject(new Error('Browser video encoding failed.'))
      encode.onstop = () => resolve(new Blob(chunks, { type: encode.mimeType.split(';')[0] }))
      video.onended = () => { if (encode.state !== 'inactive') encode.stop() }
    })
    function draw() {
      if (video.ended || timer.signal.aborted || !context) return
      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      animation = requestAnimationFrame(draw)
    }
    encode.start()
    void video.play().then(draw, () => timer.abort())
    const output = await encoded
    signal.throwIfAborted()
    if (!output.size || output.size >= file.size * 0.8) return file
    const extension = output.type === 'video/mp4' ? 'mp4' : 'webm'
    return new File([output], file.name.replace(/\\.[^.]+$/, '') + '.' + extension, { type: output.type })
  } catch {
    signal.throwIfAborted()
    return file
  } finally {
    window.clearTimeout(timeout)
    signal.removeEventListener('abort', cancel)
    cancelAnimationFrame(animation)
    if (recorder?.state === 'recording') recorder.stop()
    video.pause()
    captured?.getTracks().forEach(track => track.stop())
    scaled?.getTracks().forEach(track => track.stop())
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}

/** Keep original bytes for unsupported media and retain only a materially smaller JPEG. */
export async function prepareBrowserAttachment(file: File, sendOriginal: boolean, signal: AbortSignal): Promise<File> {
  if (sendOriginal) return file
  if (file.type === 'video/mp4') return prepareBrowserVideo(file, signal)
  if (file.type !== 'image/jpeg' || file.size < 2 * 1024 * 1024 ||
      typeof createImageBitmap !== 'function') return file
  try {
    const image = await createImageBitmap(file)
    try {
      signal.throwIfAborted()
      const scale = Math.min(1, 2048 / Math.max(image.width, image.height))
      if (scale === 1) return file
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      const context = canvas.getContext('2d', { alpha: false })
      if (!context) return file
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const output = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9))
      signal.throwIfAborted()
      return output && output.type === 'image/jpeg' && output.size < file.size * 0.8
        ? new File([output], file.name, { type: output.type, lastModified: file.lastModified })
        : file
    } finally { image.close() }
  } catch {
    signal.throwIfAborted()
    return file
  }
}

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
