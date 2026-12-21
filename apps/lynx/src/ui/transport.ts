import { createBridgeClient } from '../data/index.js'

export interface TransportConfig {
  baseUrl: string
  token: string
}

export type StreamEvent = { type: string; [key: string]: unknown }
export type StreamHandler = (event: StreamEvent) => void
export type StreamResult = { ok: true; close: () => void } | { ok: false; error: string }

export function createTransport(config: TransportConfig) {
  const client = createBridgeClient(config)
  return {
    health: () => client.health(),
    sessions: () => client.sessions(50),
    openThread: (sessionId: string) => client.openThread(sessionId),
    setModel: (threadId: string, model: string, provider?: string, reasoning?: string) =>
      client.setModel(threadId, model, provider, reasoning),
    openStream(_handler: StreamHandler): StreamResult {
      const close = client.openEvents({ onEvent: (event) => _handler({ type: event.type, data: event.data }) })
      return { ok: true, close }
    },
  }
}
