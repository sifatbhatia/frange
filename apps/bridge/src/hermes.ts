/**
 * The bridge's single gateway connection. One WebSocket multiplexes every session
 * (events carry session_id); tickets are single-use so the vendored client re-attaches
 * on every reconnect through `attachGateway`.
 */
import { GatewayClient } from '@hermes-companion/gateway/client'
import type { GatewayEvent } from '@hermes-companion/gateway'
import { attachGateway } from './attach.js'

export type EventHandler = (ev: GatewayEvent) => void
export type ServerRequestHandler = (req: {
  method: string
  params: Record<string, unknown>
  respond: (result: Record<string, unknown>) => void
}) => void

export class HermesGateway {
  readonly client: GatewayClient
  private eventHandlers = new Set<EventHandler>()
  private requestHandlers = new Set<ServerRequestHandler>()
  ready = false

  constructor(readonly profile?: string) {
    this.client = new GatewayClient({
      connect: () => attachGateway(profile),
      source: 'gui',
      client: { name: 'hermes-companion-bridge', version: '0.1.0' },
      onLifecycle: line => console.log('[gateway]', line),
    })
    this.client.on('event', (ev: GatewayEvent) => {
      if (ev.type === 'gateway.ready') this.ready = true
      for (const h of this.eventHandlers) {
        try { h(ev) } catch (e) { console.error('[event handler error]', e) }
      }
    })
    // A dropped transport means the next RPC cannot reach the gateway: /health must
    // stop reporting gateway:true until the reconnect ladder earns a fresh ready.
    this.client.on('exit', () => {
      this.ready = false
    })
    this.client.on('request', (req: any) => {
      for (const h of this.requestHandlers) {
        try { h(req) } catch (e) { console.error('[request handler error]', e) }
      }
    })
  }

  start() {
    this.client.start()
    this.client.drain()
  }

  onEvent(h: EventHandler): () => void {
    this.eventHandlers.add(h)
    return () => this.eventHandlers.delete(h)
  }

  onServerRequest(h: ServerRequestHandler): () => void {
    this.requestHandlers.add(h)
    return () => this.requestHandlers.delete(h)
  }

  async rpc<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
    return this.client.request<T>(method, params, timeoutMs)
  }
}
