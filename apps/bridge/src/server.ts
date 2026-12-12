/**
 * The bridge HTTP server: the CopilotKit runtime endpoint (AG-UI) plus the
 * control API the app uses for everything that is not an agent run —
 * sessions, cron, skills, memory, config, approvals — and pairing/auth.
 *
 * Auth: one bearer token, generated at first run and written to
 * ~/.hermes-companion/bridge.json (mode 0600). The app pairs by scanning the
 * QR the bridge prints or by entering host:port + token manually.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { CopilotRuntime, InMemoryAgentRunner } from '@copilotkit/runtime/v2'
import { createCopilotNodeListener } from '@copilotkit/runtime/v2/node'
import type { BridgeConfig } from './config.js'
import { BridgeCore } from './core.js'
import { HermesAgent } from './agent.js'
import { inflightRows, openAgentSession } from './acp-run.js'
import { findWebRoot, serveStatic } from './static.js'
import { pairingLinks, printBanner } from './pairing.js'
import { expandStoredRows } from './ui-spec.js'
import { configureMedia, presentMediaImages, serveMedia } from './media.js'
import { proxyBrowserLiveRequest } from './browser-live.js'
import { fusionDefaults, resolveFusionKey } from './fusion-router.js'
import { statusError } from './threads.js'
import {
  disconnectProvider, inventory, providerRow, readCustomProviders, readFallbackProviders,
  removeCustomProvider, saveProviderKey, setDefaultModel, upsertCustomProvider,
  writeCustomProviders, writeFallbackProviders,
} from './providers.js'
import { normalizeMode, refreshRuntime } from './runtime-refresh.js'
import { handleAutomation } from './automation.js'
import { handleRooms, serveRoomAttachmentMedia } from './rooms.js'
import { handleBotsAdmin } from './bots-admin.js'
import { handleHermesV1 } from './hermes-v1.js'
import { terminalHtml, terminalJs } from './terminal-page.js'
import { runtimeRequire } from './runtime-require.js'
import { restartGateway as restartGatewayProcess } from './restart.js'


function tokenMatches(header: string | undefined, token: string): boolean {
  const given = Buffer.from(header ?? '')
  const want = Buffer.from(`Bearer ${token}`)
  return given.length === want.length && timingSafeEqual(given, want)
}

function readBody(req: IncomingMessage, maxBytes = 10 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', c => { data += c; if (data.length > maxBytes) { reject(new Error('body too large')); req.destroy() } })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

function json(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
  res.end(text)
}

export function startServer(config: BridgeConfig, injected?: {
  core?: BridgeCore
  startGateway?: boolean
  restartGateway?: () => Promise<void>
}) {
  configureMedia(config.token, config.dataDir)
  const core = injected?.core ?? new BridgeCore(config.dataDir)
  if (injected?.startGateway !== false) core.start()

  const runtime = new CopilotRuntime({
    agents: { hermes: new HermesAgent(core) as never },
    // Single-user personal bridge behind a bearer token: threads are shared, and the
    // app's thread list comes from the control API (hermes owns sessions server-side).
    threads: { access: 'open' },
    // A new message on a thread whose previous run is still open (waiting on a delegated
    // follow-up, or wedged) replaces that run instead of failing "Thread already running".
    // Aborting only detaches the stream: the Hermes turn itself is never interrupted here.
    runner: new InMemoryAgentRunner({ onConcurrentRun: 'supersede' }),
  } as never)

  // The CopilotKit handler owns everything under /copilotkit (agent runs, info…).
  const copilotListener = createCopilotNodeListener({
    runtime,
    basePath: '/copilotkit',
  } as never)

  // Resolved per request (and cached once found) so rebuilding the web app never needs a restart.
  let cachedRoot: string | null = null
  const getWebRoot = () => (cachedRoot && existsSync(cachedRoot) ? cachedRoot : (cachedRoot = findWebRoot()))
  let restarting = false
  const sessionChangeListeners = new Set<() => void>()

  const server = createServer(async (req, res) => {
    // The web build is served from a different origin — every response carries CORS.
    // Bearer-token auth means cookies/credentials are not in play, so '*' is safe here.
    res.setHeader('access-control-allow-origin', '*')
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
    const path = url.pathname

    // CORS preflight for the web build.
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
        'access-control-allow-headers': 'content-type,authorization',
      })
      res.end()
      return
    }

    // Unauthenticated: health + pairing metadata (never the token).
    if (path === '/health') {
      json(res, 200, { ok: true, gateway: core.gateway.ready, service: 'hermes-companion-bridge', version: '0.1.0' })
      return
    }

    if (req.method === 'GET' && (path === '/terminal' || path.startsWith('/terminal/'))) {
      try {
        const assets: Record<string, { mime:string; body:() => string | Buffer }> = {
          '/terminal': { mime:'text/html; charset=utf-8', body:() => terminalHtml },
          '/terminal/app.js': { mime:'application/javascript', body:() => terminalJs },
          '/terminal/xterm.js': { mime:'application/javascript', body:() => readFileSync(runtimeRequire.resolve('@xterm/xterm')) },
          '/terminal/fit.js': { mime:'application/javascript', body:() => readFileSync(runtimeRequire.resolve('@xterm/addon-fit')) },
          '/terminal/xterm.css': { mime:'text/css', body:() => readFileSync(runtimeRequire.resolve('@xterm/xterm/css/xterm.css')) },
        }
        const asset = assets[path]
        if (!asset) { res.writeHead(404).end(); return }
        res.writeHead(200, { 'content-type':asset.mime, 'cache-control':'no-store', 'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self';" })
        res.end(asset.body())
      } catch { res.writeHead(500).end('Terminal assets unavailable') }
      return
    }

    // The web app itself carries no secrets: serve it before auth.
    const webRoot = getWebRoot()
    if (webRoot && !path.startsWith('/api/') && !path.startsWith('/copilotkit') && serveStatic(webRoot, req, res, path)) return

    // Everything else requires the bearer token.
    if (!tokenMatches(req.headers.authorization, config.token)) {
      json(res, 401, { error: 'unauthorized' })
      return
    }

    // CopilotKit runtime (AG-UI). Multi-route: /copilotkit/info, /copilotkit/agent/hermes/run…
    if (path === '/copilotkit' || path.startsWith('/copilotkit/')) {
      if (req.method === 'POST') core.readCache.invalidate('sessions')
      copilotListener(req, res)
      return
    }

    // ── Control API ──────────────────────────────────────────────────────────

    if (path === '/api/restart' && req.method === 'POST') {
      if (restarting) { json(res, 502, { error: 'Hermes restart is already in progress' }); return }
      restarting = true
      try {
        await (injected?.restartGateway
          ? injected.restartGateway()
          : restartGatewayProcess(core.gateway))
        json(res, 200, { ok: true })
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      } finally {
        restarting = false
      }
      return
    }

    if (path === '/api/threads/rename' && (req.method === 'GET' || req.method === 'POST')) {
      try {
        const body = req.method === 'POST' ? JSON.parse(await readBody(req)) : {}
        const tid = String(body.sessionId ?? url.searchParams.get('sessionId') ?? '').trim()
        if (!tid) { json(res, 400, { error: 'sessionId required' }); return }
        const rec = core.registry.get(tid) ?? core.registry.bySession(tid)
        if (rec?.agent) { json(res, 400, { error: 'Renaming coding-agent threads is not supported.' }); return }
        const sid = rec?.sessionId ?? tid
        const gateway = core.gatewayFor(rec?.profile)
        const snapshot = await gateway.rpc<Record<string, unknown>>('session.resume', { session_id: sid, omit_messages: true })
        const info = snapshot.info as { title?: unknown } | undefined
        if (typeof info?.title !== 'string') { json(res, 409, { error: 'The conversation title could not be verified.' }); return }
        if (info?.title === 'Bot Chat') { json(res, 400, { error: 'Bot Chat cannot be renamed.' }); return }
        if (req.method === 'GET') {
          if (typeof snapshot.revision !== 'number') { json(res, 502, { error: 'Hermes did not provide a conversation revision.' }); return }
          json(res, 200, { sessionId: snapshot.session_id ?? sid, title: info?.title, revision: snapshot.revision, generation: snapshot.execution_generation })
          return
        }
        const title = typeof body.title === 'string' ? body.title.trim() : ''
        if (!title || title.length > 200 || !Number.isInteger(body.revision)) {
          json(res, 400, { error: 'Enter a title of 1 to 200 characters.' }); return
        }
        const result = await gateway.rpc<Record<string, unknown>>('session.mutate', {
          session_id: sid, request_id: randomUUID(), expected_revision: body.revision,
          ...(Number.isInteger(body.generation) ? { expected_generation: body.generation } : {}),
          operation: 'rename', payload: { title },
        })
        core.readCache.invalidate('sessions')
        for (const listener of sessionChangeListeners) listener()
        if (typeof result.title !== 'string') { json(res, 502, { error: 'Hermes accepted the change but did not return its title. Refresh the conversation list.' }); return }
        json(res, 200, result)
      } catch (e) {
        const message = (e as Error).message
        json(res, /revision_conflict|stale_generation|unknown_execution|session_busy/i.test(message) ? 409 : 502, { error: message })
      }
      return
    }

    // Generic RPC proxy: the full hermes-gateway-v1 method catalog. `threadId` is
    // resolved to the live hermes session so the app never handles runtime session ids.
    if (path === '/api/rpc' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        const { method, params, timeoutMs, threadId } = body ?? {}
        if (typeof method !== 'string' || !/^[a-z][a-z0-9_.]*$/.test(method)) {
          json(res, 400, { error: 'invalid method' })
          return
        }
        const call = (extra: Record<string, unknown>) =>
          (typeof extra.session_id === 'string' ? core.threads.gatewayOf(extra.session_id) : core.gateway).rpc(method, { ...(params ?? {}), ...extra }, typeof timeoutMs === 'number' ? timeoutMs : undefined)
        const result = typeof threadId === 'string' && threadId
          ? await core.threads.withSession(threadId, async sessionId => {
              const r = await call({ session_id: sessionId })
              core.threads.adopt(sessionId, r)
              return r
            })
          : await call({})
        json(res, 200, { result })
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    if (await handleAutomation(req, res, path, { core, readBody, json })) {
      return
    }

    if (await handleRooms(req, res, path, { core, readBody, json })) {
      return
    }

    if (await handleBotsAdmin(req, res, path, url, { core, readBody, json })) {
      return
    }

    if (await handleHermesV1(req, res, path, url, { core, readBody, json, port: config.port })) {
      return
    }

    // MEDIA: file delivery: assistant `MEDIA:<path>` tags are rewritten to
    // `frange-media:<id>` links; this serves the underlying file (single Range supported).
    if (path.startsWith('/api/media/') && req.method === 'GET') {
      const mediaId = decodeURIComponent(path.slice('/api/media/'.length))
      if (mediaId.startsWith('rm_') && await serveRoomAttachmentMedia(req, res, mediaId, core.gateway)) return
      await serveMedia(req, res, mediaId)
      return
    }

    // Live browser viewport streaming & interactive takeover proxy -> Hermes native :8788.
    if (path.startsWith('/api/browser/live') && (req.method === 'GET' || req.method === 'POST')) {
      proxyBrowserLiveRequest(req, res, `${path}${url.search}`, config.token)
      return
    }

    // Attachment upload: JSON {name, mimeType, base64}; returns the id the message references.
    if (path === '/api/uploads' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req, 40 * 1024 * 1024))
        const bytes = Buffer.from(String(body.base64 ?? ''), 'base64')
        if (bytes.length === 0) throw new Error('empty upload')
        if (bytes.length > 25 * 1024 * 1024) throw new Error('file is over the 25 MB limit')
        const id = await core.uploads.put(bytes, { name: String(body.name ?? 'file').slice(0, 200), mimeType: String(body.mimeType ?? 'application/octet-stream').slice(0, 120) })
        json(res, 200, { id, size: bytes.length })
      } catch (e) {
        json(res, 400, { error: (e as Error).message })
      }
      return
    }

    // Multiplexed push SSE stream (Phase 3): mirrors native Hermes `tui_gateway/frange` `/api/frange/events`
    // so Windows, iOS, and Android receive instant change notifications instead of 15s polling.
    if (path === '/api/frange/events' && req.method === 'GET') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
        'access-control-allow-origin': '*',
      })
      res.write(`event: ready\ndata: ${JSON.stringify({ ok: true, native: false })}\n\n`)
      const kindMap: Record<string, string> = {
        'sessions.changed': 'sessions',
        'groups.changed': 'rooms',
        'cron.changed': 'automation',
        'platforms.changed': 'machines',
        'skills.changed': 'bots',
        'profiles.changed': 'bots',
        'bot_presence.changed': 'presence',
      }
      const safeWrite = (chunk: string) => {
        if (res.writableEnded || res.destroyed) return
        try {
          res.write(chunk)
        } catch {
          cleanup()
        }
      }
      const sessionChanged = () => safeWrite(`event: change\ndata: ${JSON.stringify({ kind: 'sessions', event: 'sessions.changed', ts: Date.now() })}\n\n`)
      sessionChangeListeners.add(sessionChanged)
      const off = core.gateway.onEvent(ev => {
        const name = String((ev as { event?: string; type?: string }).event ?? (ev as { type?: string }).type ?? '')
        const kind = kindMap[name]
        if (!kind) return
        core.readCache.invalidate(kind)
        safeWrite(`event: change\ndata: ${JSON.stringify({ kind, event: name, ts: Date.now() })}\n\n`)
      })
      const keepalive = setInterval(() => {
        safeWrite(': ping\n\n')
      }, 20_000)
      let cleaned = false
      const cleanup = () => {
        if (cleaned) return
        cleaned = true
        sessionChangeListeners.delete(sessionChanged)
        clearInterval(keepalive)
        off()
      }
      req.on('close', cleanup)
      res.on('close', cleanup)
      res.on('error', cleanup)
      return
    }

    // Stored hermes sessions (all surfaces), most recently active first; cursor-paged, searchable.
    if (path === '/api/sessions' && req.method === 'GET') {
      try {
        const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') ?? 40)))
        const query = url.searchParams.get('query')
        const cursor = url.searchParams.get('cursor')
        const loadSessions = async () => {
          const params: Record<string, unknown> = { scope: 'stored', picker: true, limit }
          if (query) params.query = query.slice(0, 200)
          if (cursor) params.cursor = cursor
          // Hermes keeps two lists: sessions a viewer still has open ("live") and closed ones ("stored").
          // The first page merges both, or a chat you just used would vanish until it aged out of live.
          type Row = { id: string; resolved_id?: string; title?: string; preview?: string; last_reply?: string; started_at?: number; last_active?: number; last_active_at?: number; message_count?: number; running?: boolean }
          const [stored, live] = await Promise.all([
            core.gateway.rpc<{ sessions: Row[]; next_cursor?: string | null }>('session.list', params),
            cursor ? Promise.resolve(null) : core.gateway.rpc<{ sessions: Row[] }>('session.list', { limit: 200 }).catch(() => null),
          ])
          // Live rows carry no real activity time (Hermes falls back to started_at), and sessions the bridge
          // keeps open stay live forever — so the registry's per-thread activity stamps are the tiebreaker,
          // and we stamp every row so clients group and sort by when the thread was last touched.
          const activity = new Map<string, number>()
          for (const r of core.registry.list()) {
            if (r.agent) continue
            const at = r.updatedAt ?? r.createdAt
            activity.set(r.sessionId, Math.max(at, activity.get(r.sessionId) ?? 0))
            activity.set(r.threadId, Math.max(at, activity.get(r.threadId) ?? 0))
          }
          const at = (s: Row) => Math.max(
            s.last_active_at ?? 0,
            s.last_active ?? 0,
            (activity.get(s.id) ?? activity.get(s.resolved_id ?? '') ?? 0) / 1000,
            s.started_at ?? 0,
          )
          let sessions = stored.sessions ?? []
          if (live) {
            const seen = new Set(sessions.map(s => s.id))
            const q = query?.toLowerCase()
            for (const s of live.sessions ?? []) {
              if (seen.has(s.id)) continue
              if (q && !`${s.title ?? ''} ${s.preview ?? ''}`.toLowerCase().includes(q)) continue
              sessions.push(s)
            }
            sessions = [...sessions].sort((a, b) => at(b) - at(a))
          }
          for (const s of sessions) s.last_active_at = at(s)
          // The private surface note trails stored user messages; strip it before clients render titles/previews.
          const clean = (v?: string) => {
            if (!v) return v
            const i = v.indexOf('[Companion app]')
            return (i >= 0 ? v.slice(0, i) : v).trim()
          }
          for (const s of sessions) {
            s.title = clean(s.title)
            s.preview = clean(s.preview)
            s.last_reply = clean(s.last_reply)
          }
          // Empty shells (never replied to) render as blank rows on every client — drop them.
          sessions = sessions.filter(s => !(s.message_count === 0 && !s.running && !s.title && !s.preview))
          return { sessions, next_cursor: stored.next_cursor ?? null }
        }
        const payload = !cursor && !query
          ? await core.readCache.get(`sessions:${limit}`, 5_000, 45_000, loadSessions)
          : await loadSessions()
        json(res, 200, payload)
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    // Permanently delete a conversation: a hermes session via `session.mutate` delete
    // (takes the whole compression lineage), or a coding-agent thread locally.
    if (path === '/api/sessions/delete' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        const sessionId = String(body.sessionId ?? '')
        if (!sessionId) {
          json(res, 400, { error: 'missing sessionId' })
          return
        }
        const agentThread = core.registry.get(sessionId)
        if (agentThread?.agent) {
          core.terminals.close(sessionId)
          if (core.acp.isBusy(agentThread.agent, agentThread.acpSessionId ?? '')) {
            json(res, 409, { error: 'Stop the reply first.' })
            return
          }
          // Best-effort: only ask the agent to drop its own session when it already runs
          // and advertises the delete capability — never spawn one just to delete.
          const conn = await core.acp.connected(agentThread.agent)
          const sessionCaps = conn?.capabilities?.sessionCapabilities as Record<string, unknown> | undefined
          if (conn && sessionCaps?.delete != null) {
            try { await conn.request('session/delete', { sessionId: agentThread.acpSessionId }, 30_000) } catch { /* best effort */ }
          }
          core.transcripts.remove(sessionId)
          core.registry.remove(sessionId)
          json(res, 200, { ok: true })
          return
        }
        // Bot chats are a profile's canonical session: never deletable.
        if (core.registry.list().some(r => r.sessionId === sessionId && r.profile)) {
          json(res, 400, { error: "Bot chats can't be deleted." })
          return
        }
        const profiles = await core.gateway.rpc<{ profiles?: Record<string, any>[] }>('profiles.list', {}, 60_000)
        if ((profiles.profiles ?? []).some(p => p?.canonical_session?.id === sessionId)) {
          json(res, 400, { error: "Bot chats can't be deleted." })
          return
        }
        await core.threads.deleteSession(sessionId)
        core.readCache.invalidate('sessions')
        json(res, 200, { ok: true })
      } catch (e) {
        json(res, (e as { status?: number }).status ?? 502, { error: (e as Error).message })
      }
      return
    }

    // Open a stored session as a thread: resumes it and returns its history.
    if (path === '/api/threads/open' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        const id = String(body.sessionId ?? '')
        const options = { statusOnly: body.statusOnly === true, lazyTools: body.lazyTools === true }
        const agentThread = core.registry.get(id)
        if (agentThread?.agent) {
          const name = core.agents.get(agentThread.agent)?.name ?? agentThread.agent
          const opts = agentThread.acpSessionId ? core.acp.modelOptions(agentThread.agent, agentThread.acpSessionId) : null
          const model = opts ? opts.options.find(o => o.value === opts.current)?.name ?? opts.current : agentThread.model
          // A running turn is stored when it ends; until then the open shows it from memory.
          const messages = options.statusOnly ? [] : expandStoredRows([...core.transcripts.read(id), ...inflightRows(id)]).map(row => row.role === 'assistant' && typeof row.content === 'string'
            ? { ...row, content: presentMediaImages(row.content) } : row)
          json(res, 200, { threadId: id, sessionId: agentThread.sessionId, messages, running: core.acp.isBusy(agentThread.agent, agentThread.acpSessionId ?? ''), info: { model: model ?? name }, agent: { id: agentThread.agent, name, transport: core.agents.get(agentThread.agent)?.transport ?? 'acp' } })
          return
        }
        json(res, 200, await core.threads.open(id, options))
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    // One tool output a lazily loaded history left out (contentPending), fetched when its fold opens.
    if (path === '/api/threads/tool-result' && req.method === 'GET') {
      const content = core.threads.toolResult(url.searchParams.get('sessionId') ?? '', url.searchParams.get('toolCallId') ?? '')
      if (content === undefined) json(res, 404, { error: 'no stored output for that tool call' })
      else json(res, 200, { content })
      return
    }

    // Pairing links + QR matrices for the Windows app's "Pair a phone" panel.
    if (path === '/api/pairing' && req.method === 'GET') {
      json(res, 200, { port: config.port, links: pairingLinks(config.port, config.token) })
      return
    }

    // Bot Mode: every Hermes profile is a bot with one permanent chat.
    if (path === '/api/bots' && req.method === 'GET') {
      try {
        const payload = await core.readCache.get('bots', 15_000, 90_000, async () => {
          const r = await core.gateway.rpc<{ profiles?: Record<string, any>[] }>('profiles.list', {}, 60_000)
          const bots = (r.profiles ?? []).map(p => {
            const meta = p.ui_meta?.['hermes-bots'] ?? {}
            return {
              name: String(p.name),
              title: String(meta.title || p.display_name || p.name),
              description: p.description ?? null,
              model: p.model || null,
              isDefault: !!p.is_default,
              canonicalId: p.canonical_session?.id ?? null,
              preview: p.canonical_session?.preview ?? null,
            }
          })
          return { bots }
        })
        json(res, 200, payload)
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/bots/open' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        const result = await core.threads.openBot(String(body.profile ?? ''), { statusOnly: body.statusOnly === true, lazyTools: body.lazyTools === true })
        if (body.statusOnly !== true) core.readCache.invalidate('bots')
        json(res, 200, result)
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    // Coding agents (ACP): what is installed, which projects they may use, and threads that belong to them.
    if (path === '/api/agents' && req.method === 'GET') {
      json(res, 200, { agents: core.agents.list(), projects: core.agents.projects().map(p => ({ name: p.name })) })
      return
    }

    if (path === '/api/agents/threads' && req.method === 'GET') {
      const projects = core.agents.projects()
      json(res, 200, {
        threads: core.registry.list().filter(r => r.agent).sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt)).map(r => ({
          threadId: r.threadId, agent: r.agent, title: r.title ?? null, updatedAt: r.updatedAt ?? r.createdAt, project: projects.find(p => p.path === r.cwd)?.name ?? null, running: core.acp.isBusy(r.agent ?? '', r.acpSessionId ?? ''),
        })),
      })
      return
    }

    if (path === '/api/agents/threads' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        const agent = core.agents.list().find(a => a.id === String(body.agentId ?? ''))
        if (!agent) throw new Error('unknown agent')
        if (!agent.available) throw new Error(`${agent.name} is not installed on this PC`)
        const cwd = core.agents.resolveCwd(body.project ? String(body.project) : undefined)
        const threadId = randomUUID()
        core.registry.put({ threadId, sessionId: `acp:${threadId}`, createdAt: Date.now(), updatedAt: Date.now(), agent: agent.id, cwd })
        json(res, 200, { threadId, agent: agent.id, transport: agent.transport, project: core.agents.projects().find(p => p.path === cwd)?.name ?? null })
      } catch (e) {
        json(res, 400, { error: (e as Error).message })
      }
      return
    }

    if (path.startsWith('/api/terminal/')) {
      try {
        if (path === '/api/terminal/output' && req.method === 'GET') {
          json(res, 200, core.terminals.output(String(url.searchParams.get('threadId') ?? ''), Number(url.searchParams.get('after') ?? 0)))
          return
        }
        if (path === '/api/terminal/stream' && req.method === 'GET') {
          const id = String(url.searchParams.get('threadId') ?? '')
          const after = Number(url.searchParams.get('after') ?? 0)
          const sub = core.terminals.subscribe(id, after, {
            onChunk: (chunk) => {
              if (!res.writableEnded) res.write(`event: chunk\ndata: ${JSON.stringify(chunk)}\n\n`)
            },
            onExit: (exitCode) => {
              if (!res.writableEnded) {
                res.write(`event: exit\ndata: ${JSON.stringify({ exitCode })}\n\n`)
                res.end()
              }
            },
          })
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no',
          })
          for (const chunk of sub.backlog) {
            res.write(`event: chunk\ndata: ${JSON.stringify(chunk)}\n\n`)
          }
          if (!sub.running) {
            res.write(`event: exit\ndata: ${JSON.stringify({ exitCode: sub.exitCode })}\n\n`)
            sub.unsubscribe()
            res.end()
            return
          }
          const keepalive = setInterval(() => {
            if (!res.writableEnded) res.write(': ping\n\n')
          }, 15_000)
          const cleanup = () => {
            clearInterval(keepalive)
            sub.unsubscribe()
          }
          req.on('close', cleanup)
          res.on('close', cleanup)
          return
        }
        if (req.method !== 'POST') throw new Error('unsupported terminal request')
        const body = JSON.parse(await readBody(req, 100_000))
        const id = String(body.threadId ?? '')
        if (path === '/api/terminal/start') {
          const session = core.terminals.start(id, {
            forceRestart: body.forceRestart === true,
            resume: body.resume !== false,
          })
          json(res, 200, { pid: session.process.pid })
        } else if (path === '/api/terminal/restart') {
          const session = core.terminals.start(id, {
            forceRestart: true,
            resume: body.resume !== false,
          })
          json(res, 200, { pid: session.process.pid })
        } else if (path === '/api/terminal/input') {
          core.terminals.input(id, String(body.data ?? '')); json(res, 200, { ok:true })
        } else if (path === '/api/terminal/resize') {
          core.terminals.resize(id, Number(body.cols), Number(body.rows)); json(res, 200, { ok:true })
        } else throw new Error('unknown terminal action')
      } catch(e) { json(res, 400, { error:(e as Error).message }) }
      return
    }

    if (path === '/api/threads/steer' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        if (core.registry.get(String(body.threadId ?? ''))?.agent) {
          json(res, 200, { status: 'rejected', reason: 'This agent cannot take a note while it works. Stop it, then send again.' })
          return
        }
        json(res, 200, await core.threads.steer(String(body.threadId ?? ''), String(body.text ?? '')))
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/threads/interrupt' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        const agentThread = core.registry.get(String(body.threadId ?? ''))
        if (agentThread?.agent) {
          await core.acp.cancel(agentThread.agent, agentThread.acpSessionId ?? '')
          json(res, 200, { ok: true })
          return
        }
        await core.threads.interrupt(String(body.threadId ?? ''))
        json(res, 200, { ok: true })
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    // Answer a canonical approval / clarify prompt (the card knows only thread + prompt ids).
    if (path === '/api/prompts/respond' && req.method === 'POST') {
      try {
        const b = JSON.parse(await readBody(req))
        const agentThread = core.registry.get(String(b.threadId ?? ''))
        if (agentThread?.agent) {
          const ok = core.acp.answer(agentThread.agent, agentThread.acpSessionId ?? '', String(b.promptId ?? ''), String(b.value ?? ''))
          json(res, ok ? 200 : 409, ok ? { status: 'ok' } : { error: 'stale: that question is no longer open' })
          return
        }
        const kind = b.kind === 'approval' ? 'approval' : 'clarify'
        const out = await core.threads.respondPrompt(String(b.threadId ?? ''), kind, String(b.promptId ?? ''), String(b.value ?? ''), typeof b.generation === 'number' ? b.generation : undefined)
        json(res, 200, out)
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/fusion/status' && req.method === 'GET') {
      const [key, defaults] = await Promise.all([resolveFusionKey(core.gateway), fusionDefaults(core.gateway)])
      json(res, 200, { available: !!key, defaults: defaults ?? null })
      return
    }

    // Fusion is opted into per conversation. Enabling or disabling it is
    // fenced by a real session model switch, so a running turn is not changed.
    if (path === '/api/threads/fusion' && req.method === 'POST') {
      try {
        let body: Record<string, unknown>
        try { body = JSON.parse(await readBody(req)) } catch { throw statusError(400, 'invalid JSON') }
        const threadId = String(body.threadId ?? '')
        if (!threadId || core.registry.get(threadId)?.agent) throw statusError(400, 'Fusion needs a Hermes conversation')
        const record = await core.threads.ensure(threadId)
        if (body.enabled === true) {
          const fusionGw = core.gatewayFor(record.profile)
          if (!await resolveFusionKey(fusionGw) && !await resolveFusionKey(core.gateway)) {
            throw statusError(400, 'Add OPENROUTER_API_KEY to the Hermes .env file to enable Fusion routing.')
          }
          const valid = (v: unknown): v is { model: string; provider: string } => {
            if (!v || typeof v !== 'object') return false
            const x = v as Record<string, unknown>
            return typeof x.model === 'string' && x.model.trim().length > 0 && x.model.length <= 200 &&
              typeof x.provider === 'string' && x.provider.trim().length > 0 && x.provider.length <= 200
          }
          if (!valid(body.lead) || !valid(body.sidekick)) throw statusError(400, 'Configure both Fusion models and providers')
          const fusion = { lead: body.lead, sidekick: body.sidekick }
          await core.threads.mutate(threadId, 'model', fusion.lead)
          core.registry.setFusion(record.sessionId, fusion)
          json(res, 200, { enabled: true, ...fusion })
        } else if (body.enabled === false) {
          if (record.fusion) await core.threads.mutate(threadId, 'model', record.fusion.lead)
          core.registry.setFusion(record.sessionId, undefined)
          json(res, 200, { enabled: false })
        } else throw statusError(400, 'Set enabled to true or false')
      } catch (e) { json(res, (e as { status?: number }).status ?? 502, { error: (e as Error).message }) }
      return
    }

    // Model picker data + the fenced switch, both addressed by thread.
    if (path === '/api/threads/model' && req.method === 'GET') {
      try {
        const threadId = url.searchParams.get('threadId') ?? ''
        const agentThread = core.registry.get(threadId)
        if (agentThread?.agent) {
          const agentId = agentThread.agent
          const def = core.agents.get(agentId)
          try {
            // Reuse the run's open/resume path so a fresh session also re-applies the stored choice.
            const session = await openAgentSession(core, agentThread)
            const opts = core.acp.modelOptions(agentId, session.sessionId)
            if (!opts) {
              json(res, 200, { providers: [], model: agentThread.model ?? def?.name ?? agentId })
              return
            }
            json(res, 200, {
              providers: [{
                slug: agentId,
                name: def?.name ?? agentId,
                models: opts.options.map(o => o.value),
                names: Object.fromEntries(opts.options.map(o => [o.value, o.name])),
                isCurrent: true,
              }],
              model: opts.current ?? agentThread.model ?? null,
              provider: agentId,
            })
          } catch (e) {
            json(res, 502, { error: (e as Error).message })
          }
          return
        }
        // ?refresh=1 re-asks every provider for its live model list (a profile keeps the last answer in its own cache file).
        const refresh = url.searchParams.get('refresh') === '1'
        json(res, 200, await core.threads.withSession(threadId, sessionId => core.threads.gatewayOf(sessionId).rpc('model.options', { session_id: sessionId, ...(refresh ? { refresh: true } : {}) }, refresh ? 180_000 : 60_000)))
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/threads/model' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        const threadId = String(body.threadId ?? '')
        const agentThread = core.registry.get(threadId)
        if (agentThread?.agent) {
          const agentId = agentThread.agent
          if (core.acp.isBusy(agentId, agentThread.acpSessionId ?? '')) {
            json(res, 409, { error: 'Wait for the reply to finish.' })
            return
          }
          const value = String(body.model ?? '')
          try {
            const session = await openAgentSession(core, agentThread)
            const display = await core.acp.setModel(agentId, session.sessionId, value)
            const current = core.registry.get(threadId) ?? agentThread
            core.registry.put({ ...current, model: value, updatedAt: Date.now() })
            json(res, 200, { model: value, provider: agentId, info: { model: display } })
          } catch (e) {
            json(res, 502, { error: (e as Error).message })
          }
          return
        }
        const payload: Record<string, unknown> = { model: String(body.model ?? '') }
        if (body.provider) payload.provider = String(body.provider)
        const result = await core.threads.mutate(threadId, 'model', payload)
        const record = core.registry.get(threadId)
        if (record?.fusion) core.registry.setFusion(record.sessionId, undefined)
        json(res, 200, result)
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    // Threads the bridge knows (threadId ↔ sessionId), with live hermes titles.
    if (path === '/api/threads' && req.method === 'GET') {
      json(res, 200, {
        threads: core.registry.list().map(r => ({
          ...r,
          profileConnected: core.isProfileConnected(r.profile),
        })),
      })
      return
    }

    if (path === '/api/threads' && req.method === 'DELETE') {
      const body = JSON.parse((await readBody(req)) || '{}')
      if (body.threadId) {
        core.registry.remove(body.threadId)
        core.readCache.invalidate('sessions')
      }
      json(res, 200, { ok: true })
      return
    }

    // Open human-in-the-loop questions, optionally filtered by session.
    if (path === '/api/requests' && req.method === 'GET') {
      const sessionId = url.searchParams.get('session_id')
      const all = [...core.pendingRequests.values()]
      json(res, 200, {
        requests: (sessionId ? all.filter(r => r.sessionId === sessionId) : all).map(r => ({
          id: r.id, method: r.method, sessionId: r.sessionId, params: r.params, createdAt: r.createdAt,
        })),
      })
      return
    }

    // Answer a pending approval/clarify/sudo/secret.
    if (path === '/api/requests/answer' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        const ok = core.answerRequest(String(body.id ?? ''), body.result ?? {})
        json(res, ok ? 200 : 404, { ok })
      } catch (e) {
        json(res, 400, { error: (e as Error).message })
      }
      return
    }

    // ── Providers & models ─────────────────────────────────────────────────────
    // Inventory (name, auth state, models, default marker), key save/disconnect,
    // custom endpoints and the fallback chain. All of it is the gateway's own
    // config/state; the bridge only shapes the rows for the apps.
    if (path === '/api/providers' && req.method === 'GET') {
      try {
        const refresh = url.searchParams.get('refresh') === '1'
        const includeUnconfigured = url.searchParams.get('include_unconfigured') !== '0'
        json(res, 200, await inventory(core.gateway, { refresh, includeUnconfigured }))
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/providers/default' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        json(res, 200, await setDefaultModel(core.gateway, {
          model: String(body.model ?? ''), provider: String(body.provider ?? ''), profile: body.profile ? String(body.profile) : undefined,
        }))
      } catch (e) {
        json(res, (e as { status?: number }).status ?? 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/providers/save-key' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        json(res, 200, { provider: await saveProviderKey(core.gateway, String(body.slug ?? ''), String(body.apiKey ?? ''), body.sessionId ? String(body.sessionId) : undefined) })
      } catch (e) {
        json(res, (e as { status?: number }).status ?? 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/providers/disconnect' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        json(res, 200, await disconnectProvider(core.gateway, String(body.slug ?? ''), body.sessionId ? String(body.sessionId) : undefined))
      } catch (e) {
        json(res, (e as { status?: number }).status ?? 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/providers/custom' && req.method === 'GET') {
      try {
        json(res, 200, { providers: await readCustomProviders(core.gateway, url.searchParams.get('profile') ?? undefined) })
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/providers/custom' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        const providers = body.remove
          ? await removeCustomProvider(core.gateway, String(body.name ?? ''), body.profile ? String(body.profile) : undefined)
          : body.providers !== undefined
            ? await writeCustomProviders(core.gateway, Array.isArray(body.providers) ? body.providers : [], body.profile ? String(body.profile) : undefined)
            : await upsertCustomProvider(core.gateway, body, body.originalName ? String(body.originalName) : undefined, body.profile ? String(body.profile) : undefined)
        json(res, 200, { providers })
      } catch (e) {
        json(res, (e as { status?: number }).status ?? 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/providers/fallback' && req.method === 'GET') {
      try {
        json(res, 200, { providers: await readFallbackProviders(core.gateway, url.searchParams.get('profile') ?? undefined) })
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/providers/fallback' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        json(res, 200, { providers: await writeFallbackProviders(core.gateway, body.providers, body.profile ? String(body.profile) : undefined) })
      } catch (e) {
        json(res, (e as { status?: number }).status ?? 502, { error: (e as Error).message })
      }
      return
    }

    // Refresh a chat's runtime after MCP/prompt changes. `mcp` is the gateway's
    // consent-gated reload; `prompt` shells `hermes sessions refresh-prompts`
    // for this thread's durable session. Both cost one cache-breaking turn.
    const refreshMatch = /^\/api\/threads\/([^/]+)\/refresh-runtime$/.exec(path)
    if (refreshMatch && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        const mode = normalizeMode(body.mode)
        const threadId = decodeURIComponent(refreshMatch[1])
        const record = await core.threads.ensure(threadId)
        if (record.agent) throw statusError(400, 'Refresh runtime is for Hermes conversations.')
        const gateway = core.threads.gatewayOf(record.sessionId)
        const storedSessionId = mode === 'mcp' ? record.sessionId : await core.threads.storedSessionId(record.sessionId)
        const result = await refreshRuntime(
          (method, params, timeoutMs) => gateway.rpc(method, params, timeoutMs),
          record.sessionId,
          {
            mode,
            profile: record.profile,
            // The CLI's `--session` resolves durable ids, so hand it the stored
            // row the runtime session reports rather than a compressible id.
            storedSessionId,
            confirm: body.confirm === true,
            always: body.always === true,
          },
        )
        json(res, 200, result)
      } catch (e) {
        json(res, (e as { status?: number }).status ?? 502, { error: (e as Error).message })
      }
      return
    }

    json(res, 404, { error: 'not found' })
  })

  server.listen(config.port, config.host, () => {
    printBanner({ port: config.port, token: config.token, hasWeb: !!getWebRoot() })
  })

  // Terminals are real processes: do not orphan them when the bridge stops.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => { core.terminals.closeAll(); process.exit(0) })
  }
  process.on('exit', () => core.terminals.closeAll())

  return { server, core }
}
