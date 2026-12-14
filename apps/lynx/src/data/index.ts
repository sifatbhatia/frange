export interface BridgeConfig {
  baseUrl: string
  token: string
}

export type StreamState = {
  state: 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed'
  detail?: string
}

export interface BridgeError extends Error {
  kind: 'unauthorized' | 'unreachable' | 'bad-status' | 'invalid-response'
  status?: number
}

export interface EventHandlers {
  onEvent?: (event: { type: string; data: unknown }) => void
  onState?: (state: StreamState) => void
  onError?: (error: BridgeError) => void
}

export interface BridgeClient {
  health(): Promise<unknown>
  sessions(limit?: number): Promise<unknown>
  openThread(sessionId: string, opts?: { lazyTools?: boolean; statusOnly?: boolean }): Promise<unknown>
  models(threadId: string): Promise<unknown>
  setModel(threadId: string, model: string, provider?: string, reasoning?: string): Promise<unknown>
  steer(threadId: string, text: string): Promise<unknown>
  interrupt(threadId: string): Promise<unknown>
  answerPrompt(threadId: string, kind: string, promptId: string, value: unknown, generation?: number): Promise<unknown>
  openEvents(handlers: EventHandlers): () => void
  /** One turn: POST the prompt and stream its AG-UI events back. Resolves when the run ends. */
  run(threadId: string, text: string, runId: string, handlers?: EventHandlers): Promise<void>
}

type SSEFrame = { event: string; data: string }

export function parseSSEFrames(input: string, flush = false): { frames: SSEFrame[]; remainder: string } {
  const frames: SSEFrame[] = []
  let text = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  let split: number
  while ((split = text.indexOf('\n\n')) >= 0) {
    const block = text.slice(0, split)
    text = text.slice(split + 2)
    const fields = block.split('\n')
    let event = 'message'
    const data: string[] = []
    for (const line of fields) {
      if (!line || line.startsWith(':')) continue
      const colon = line.indexOf(':')
      const field = colon < 0 ? line : line.slice(0, colon)
      let value = colon < 0 ? '' : line.slice(colon + 1)
      if (value.startsWith(' ')) value = value.slice(1)
      if (field === 'event') event = value
      else if (field === 'data') data.push(value)
    }
    if (data.length) frames.push({ event, data: data.join('\n') })
  }
  if (flush && text.trim()) {
    const parsed = parseSSEFrames(`${text}\n\n`)
    frames.push(...parsed.frames)
    text = ''
  }
  return { frames, remainder: text }
}

export const reconnectDelay = (attempt: number): number => [1000, 2000, 4000, 8000, 8000, 8000][Math.min(Math.max(attempt, 0), 5)]

export function friendlyError(error: unknown, status?: number): BridgeError {
  if (status === 401 || status === 403) return Object.assign(new Error('The bridge rejected the token. Check your connection settings.'), { kind: 'unauthorized' as const, status })
  if (status !== undefined) return Object.assign(new Error(`The bridge returned an error (${status}). Please try again.`), { kind: 'bad-status' as const, status })
  const message = error instanceof Error ? error.message : String(error)
  return Object.assign(new Error(`Could not reach the bridge. Check that it is running and reachable. ${message}`), { kind: 'unreachable' as const })
}

const storageKey = 'interfrange.bridge.token'
const baseUrlKey = 'interfrange.bridge.url'
let memoryToken: string | null = null
function lynxStorage(): { getStorageSync?: unknown; setStorageSync?: unknown; removeStorageSync?: unknown } | undefined {
  return (globalThis as typeof globalThis & { lynx?: { getStorageSync?: unknown; setStorageSync?: unknown; removeStorageSync?: unknown } }).lynx
}
interface FrangeHostModule {
  getItem?: (key: string) => string | null
  setItem?: (key: string, value: string) => void
  removeItem?: (key: string) => void
}
function frangeHost(): FrangeHostModule | undefined {
  // `NativeModules` is a free variable in the Lynx background scope, not a property of
  // globalThis — reading it through globalThis found nothing and the pairing was never saved.
  try {
    const modules = typeof NativeModules !== 'undefined' ? (NativeModules as unknown as { FrangeHost?: FrangeHostModule }) : undefined
    return modules?.FrangeHost
  } catch {
    return undefined
  }
}
export function scanPairingCodeNative(callback: (text: string | null) => void): boolean {
  try {
    const host = frangeHost() as (FrangeHostModule & { scanPairingCode?: (cb: (text: string | null) => void) => void }) | undefined
    if (typeof host?.scanPairingCode !== 'function') return false
    host.scanPairingCode(callback)
    return true
  } catch {
    return false
  }
}

function readStored(key: string): string | null {
  try {
    const host = frangeHost()
    if (typeof host?.getItem === 'function') {
      const value = host.getItem(key)
      if (typeof value === 'string' && value) return value
    }
  } catch { /* the native module is optional; fall through to lynx storage */ }
  const api = lynxStorage()
  try {
    if (typeof api?.getStorageSync === 'function') {
      const value = (api.getStorageSync as (key: string) => unknown)(key)
      if (typeof value === 'string' && value) return value
    }
  } catch { /* storage can be unavailable in preview/test runtimes */ }
  return null
}
function writeStored(key: string, value: string): void {
  try {
    const host = frangeHost()
    if (typeof host?.setItem === 'function') {
      host.setItem(key, value)
      return
    }
  } catch { /* fall through to lynx storage */ }
  const api = lynxStorage()
  try {
    if (typeof api?.setStorageSync === 'function') (api.setStorageSync as (key: string, value: string) => void)(key, value)
    else console.warn(`Lynx storage unavailable; ${key} is held in memory only.`)
  } catch {
    console.warn(`Lynx storage failed; ${key} is held in memory only.`)
  }
}
function removeStored(key: string): void {
  try {
    const host = frangeHost()
    if (typeof host?.removeItem === 'function') {
      host.removeItem(key)
      return
    }
  } catch { /* fall through to lynx storage */ }
  const api = lynxStorage()
  try {
    if (typeof api?.removeStorageSync === 'function') (api.removeStorageSync as (key: string) => void)(key)
  } catch { /* a failed removal leaves the old value behind; callers treat it as unset */ }
}

export const tokenStore = {
  load(): string | null {
    const stored = readStored(storageKey)
    if (stored) memoryToken = stored
    return memoryToken
  },
  save(token: string): void {
    memoryToken = token
    writeStored(storageKey, token)
  },
  clear(): void {
    memoryToken = null
    removeStored(storageKey)
  },
}

const lastThreadKey = 'frange.lastThread'

/** The active conversation, so a cold start resumes where the user left off. */
export const threadStore = {
  load(): string | null {
    return readStored(lastThreadKey)
  },
  save(threadId: string): void {
    writeStored(lastThreadKey, threadId)
  },
  /** A new id for a fresh conversation, persisted immediately. */
  fresh(): string {
    const id = `frange-${Date.now()}`
    writeStored(lastThreadKey, id)
    return id
  },
}

/** The whole connection, so the connect screen can survive an app restart. */
export const configStore = {
  load(): BridgeConfig | null {
    const token = tokenStore.load()
    const baseUrl = readStored(baseUrlKey)
    return token && baseUrl ? { baseUrl, token } : null
  },
  save(config: BridgeConfig): void {
    tokenStore.save(config.token)
    writeStored(baseUrlKey, config.baseUrl)
  },
  clear(): void {
    tokenStore.clear()
    removeStored(baseUrlKey)
  },
}

export function createBridgeClient(config: BridgeConfig): BridgeClient {
  const base = config.baseUrl.replace(/\/+$/, '')
  async function request(path: string, method = 'GET', body?: unknown, auth = true): Promise<unknown> {
    let response: Response
    try {
      response = await fetch(`${base}${path}`, {
        method,
        headers: { ...(auth ? { Authorization: `Bearer ${config.token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    } catch (error) { throw friendlyError(error) }
    if (!response.ok) throw friendlyError(undefined, response.status)
    try { return await response.json() } catch (error) { throw Object.assign(friendlyError(error), { kind: 'invalid-response' as const, message: 'The bridge returned an unreadable response.' }) }
  }
  return {
    health: () => request('/health', 'GET', undefined, false),
    sessions: (limit = 50) => request(`/api/sessions?limit=${encodeURIComponent(String(limit))}`),
    openThread: (sessionId, opts = {}) => request('/api/threads/open', 'POST', { sessionId, ...opts }),
    models: threadId => request(`/api/threads/model?threadId=${encodeURIComponent(threadId)}`),
    setModel: (threadId, model, provider, reasoning) => request('/api/threads/model', 'POST', { threadId, model, ...(provider === undefined ? {} : { provider }), ...(reasoning === undefined ? {} : { reasoning }) }),
    steer: (threadId, text) => request('/api/threads/steer', 'POST', { threadId, text }),
    interrupt: threadId => request('/api/threads/interrupt', 'POST', { threadId }),
    answerPrompt: (threadId, kind, promptId, value, generation) => request('/api/prompts/respond', 'POST', { threadId, kind, promptId, value, ...(generation === undefined ? {} : { generation }) }),
    openEvents(handlers) {
      let closed = false
      let timer: ReturnType<typeof setTimeout> | undefined
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
      let source: any
      let attempt = 0
      const state = (value: StreamState) => handlers.onState?.(value)
      const emit = (frame: SSEFrame) => {
        let data: unknown = frame.data
        try { data = JSON.parse(frame.data) } catch { /* event stream may carry plain text */ }
        handlers.onEvent?.({ type: frame.event, data })
      }
      const retry = (error?: unknown) => {
        if (closed) return
        handlers.onError?.(friendlyError(error))
        state({ state: 'reconnecting', detail: `Retrying in ${reconnectDelay(attempt) / 1000}s` })
        timer = setTimeout(() => { attempt++; connect() }, reconnectDelay(attempt))
      }
      const connect = async () => {
        if (closed) return
        state({ state: attempt ? 'reconnecting' : 'connecting' })
        try {
          const response = await fetch(`${base}/api/frange/events`, { headers: { Authorization: `Bearer ${config.token}`, Accept: 'text/event-stream' } })
          if (!response.ok) throw friendlyError(undefined, response.status)
          const body = response.body as ReadableStream<Uint8Array> | null
          if (!body || typeof body.getReader !== 'function') {
            // EventSource cannot attach Authorization. Never put the token in a URL; this fallback is only useful if the host permits unauthenticated SSE.
            const ctor = (globalThis as typeof globalThis & { EventSource?: new (url: string) => typeof source; lynx?: { EventSource?: new (url: string) => typeof source } }).lynx?.EventSource ??
              (globalThis as typeof globalThis & { EventSource?: new (url: string) => typeof source }).EventSource
            if (!ctor) throw new Error('Streaming response reader unavailable and EventSource is not provided.')
            state({ state: 'connecting', detail: 'Falling back to EventSource; it cannot send the required Authorization header.' })
            const eventSource = new ctor(`${base}/api/frange/events`)
            source = eventSource
            eventSource.onmessage = (e: { data: string; type?: string }) => emit({ event: e.type || 'message', data: e.data })
            eventSource.onerror = () => { eventSource.close(); source = undefined; retry(new Error('EventSource connection failed.')) }
            eventSource.addEventListener?.('open', () => state({ state: 'open' }))
            return
          }
          reader = body.getReader()
          state({ state: 'open' })
          let pending = ''
          while (!closed) {
            const result = await reader.read()
            if (result.done) break
            const codec = (globalThis as typeof globalThis & { TextCodecHelper?: { decode(value: ArrayBuffer): string } }).TextCodecHelper
            const bytes = new Uint8Array(result.value)
            pending += codec ? codec.decode(bytes.buffer as ArrayBuffer) : String.fromCharCode(...bytes)
            const parsed = parseSSEFrames(pending)
            pending = parsed.remainder
            parsed.frames.forEach(emit)
          }
          if (!closed) retry(new Error('Event stream ended.'))
        } catch (error) {
          if (!closed) { handlers.onError?.(error && typeof error === 'object' && 'kind' in error ? error as BridgeError : friendlyError(error)); retry() }
        }
      }
      void connect()
      return () => { closed = true; if (timer !== undefined) clearTimeout(timer); void reader?.cancel(); source?.close(); state({ state: 'closed' }) }
    },

    async run(threadId, text, runId, handlers = {}) {
      const emit = (frame: SSEFrame) => {
        let data: unknown = frame.data
        try { data = JSON.parse(frame.data) } catch { /* keep raw text */ }
        handlers.onEvent?.({ type: frame.event, data })
      }
      const decode = (value: ArrayBuffer) => {
        const codec = (globalThis as typeof globalThis & { TextCodecHelper?: { decode(value: ArrayBuffer): string } }).TextCodecHelper
        return codec ? codec.decode(value) : String.fromCharCode(...new Uint8Array(value))
      }
      let response: Response
      try {
        response = await fetch(`${base}/copilotkit/agent/hermes/run`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify({ threadId, runId, messages: [{ id: `${runId}-u`, role: 'user', content: text }] }),
        })
      } catch (error) { throw friendlyError(error) }
      if (!response.ok) throw friendlyError(undefined, response.status)

      handlers.onState?.({ state: 'open' })
      const body = response.body as ReadableStream<Uint8Array> | null
      if (!body || typeof body.getReader !== 'function') {
        // No streaming in this host: the run still completes, so parse the finished body. The reply
        // arrives at once instead of live — degraded, not broken.
        handlers.onState?.({ state: 'connecting', detail: 'Host has no streaming body; showing the reply when it completes.' })
        const whole = (await response.text()) ?? ''
        parseSSEFrames(whole, true).frames.forEach(emit)
        handlers.onState?.({ state: 'closed' })
        return
      }
      const reader = body.getReader()
      let pending = ''
      try {
        while (true) {
          const result = await reader.read()
          if (result.done) break
          if (!result.value) continue
          const bytes = new Uint8Array(result.value)
          pending += decode(bytes.buffer as ArrayBuffer) ?? ''
          const parsed = parseSSEFrames(pending)
          pending = parsed.remainder
          parsed.frames.forEach(emit)
        }
        parseSSEFrames(pending, true).frames.forEach(emit)
      } finally {
        void reader.cancel()
        handlers.onState?.({ state: 'closed' })
      }
    },
  }
}
