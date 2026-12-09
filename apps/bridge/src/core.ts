/**
 * BridgeCore: the shared state every cloned agent run needs — the gateway connection,
 * the thread registry, and the server-request router for human-in-the-loop.
 *
 * Server→client requests (approval, clarify, sudo, secret…) arrive on the single
 * gateway connection outside the event stream. Runs register interest by session_id;
 * the user answers through the control API, which resolves the pending request here.
 */
import { join } from 'node:path'
import { AcpHost, AgentCatalog } from './agents.js'
import { AcpTranscripts } from './transcripts.js'
import { HermesGateway } from './hermes.js'
import { SessionRegistry } from './sessions.js'
import { ThreadService } from './threads.js'
import { UploadStore } from './uploads.js'
import { ToolResults } from './tool-results.js'
import { FullRows } from './full-rows.js'
import { TerminalHost } from './terminal.js'
import { SwrCache } from './swr-cache.js'

export interface PendingServerRequest {
  /** Bridge-local id the control API references. */
  id: string
  method: string
  sessionId: string
  params: Record<string, unknown>
  respond: (result: Record<string, unknown>) => void
  createdAt: number
}

type RequestListener = (req: PendingServerRequest) => void

export class BridgeCore {
  readonly gateway: HermesGateway
  readonly registry: SessionRegistry
  readonly threads: ThreadService
  readonly uploads = new UploadStore()
  readonly toolResults: ToolResults
  /** Coding-agent CLIs (OpenCode, Devin, Claude Code...) driven over ACP, beside Hermes. */
  readonly agents: AgentCatalog
  readonly acp: AcpHost
  readonly terminals: TerminalHost
  readonly transcripts: AcpTranscripts
  readonly readCache = new SwrCache()
  /** Open server requests by bridge id. */
  readonly pendingRequests = new Map<string, PendingServerRequest>()
  private listeners = new Set<RequestListener>()
  private seq = 0

  constructor(dataDir: string, gateway?: HermesGateway) {
    this.gateway = gateway ?? new HermesGateway()
    this.registry = new SessionRegistry(dataDir)
    this.toolResults = new ToolResults(join(dataDir, 'tool-results'))
    this.agents = new AgentCatalog(dataDir)
    this.acp = new AcpHost(this.agents)
    this.terminals = new TerminalHost(this.agents, this.registry)
    this.transcripts = new AcpTranscripts(join(dataDir, 'acp'))
    this.threads = new ThreadService(this.gateway, this.registry, profile => this.gatewayFor(profile), this.toolResults,
      new FullRows(join(dataDir, 'full-rows.json')),
      profile => (!profile || profile === 'default') ? this.gateway : this.profileGateways.get(profile))
    this.gateway.onServerRequest(req => this.handleServerRequest(req))
  }

  start() {
    this.gateway.start()
  }

  private readonly profileGateways = new Map<string, HermesGateway>()

  /** True when a profile already has a live gateway connection (so polling it will not cold-attach a new WS). */
  isProfileConnected(profile?: string): boolean {
    if (!profile || profile === 'default') return true
    return this.profileGateways.has(profile)
  }

  /**
   * Hermes serves each profile through its own attach (its own ticket and identity), so a bot other than the
   * default needs its own connection. Created on first use and kept for the life of the bridge.
   */
  gatewayFor(profile?: string): HermesGateway {
    if (!profile || profile === 'default') return this.gateway
    let gateway = this.profileGateways.get(profile)
    if (!gateway) {
      gateway = new HermesGateway(profile)
      gateway.onServerRequest(req => this.handleServerRequest(req))
      gateway.start()
      this.profileGateways.set(profile, gateway)
    }
    return gateway
  }

  private handleServerRequest(req: { method: string; params: Record<string, unknown>; respond: (result: Record<string, unknown>) => void }) {
    const sessionId = typeof req.params?.session_id === 'string' ? req.params.session_id : ''
    const id = `srq-${Date.now()}-${++this.seq}`
    const pending: PendingServerRequest = {
      id,
      method: req.method,
      sessionId,
      params: req.params,
      respond: req.respond,
      createdAt: Date.now(),
    }
    this.pendingRequests.set(id, pending)
    for (const l of this.listeners) {
      try { l(pending) } catch (e) { console.error('[request listener error]', e) }
    }
  }

  onServerRequest(l: RequestListener): () => void {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  /** Answer a pending server request (control API). Returns false when unknown. */
  answerRequest(id: string, result: Record<string, unknown>): boolean {
    const pending = this.pendingRequests.get(id)
    if (!pending) return false
    this.pendingRequests.delete(id)
    pending.respond(result)
    return true
  }

  /** Requests still open for a session (reconnect hydration). */
  openForSession(sessionId: string): PendingServerRequest[] {
    return [...this.pendingRequests.values()].filter(r => r.sessionId === sessionId)
  }

  /** Drop requests a cancel event settled (best-effort match by method/session). */
  settleForSession(sessionId: string, method?: string) {
    for (const [id, req] of this.pendingRequests) {
      if (req.sessionId === sessionId && (!method || req.method === method)) {
        this.pendingRequests.delete(id)
      }
    }
  }
}
