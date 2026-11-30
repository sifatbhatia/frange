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
import { CopilotRuntime } from '@copilotkit/runtime/v2'
import { createCopilotNodeListener } from '@copilotkit/runtime/v2/node'
import type { BridgeConfig } from './config.js'
import { BridgeCore } from './core.js'
import { HermesAgent } from './agent.js'

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', c => { data += c; if (data.length > 10 * 1024 * 1024) reject(new Error('body too large')) })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

function json(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
  res.end(text)
}

export function startServer(config: BridgeConfig) {
  const core = new BridgeCore(config.dataDir)
  core.start()

  const runtime = new CopilotRuntime({
    agents: { hermes: new HermesAgent(core) as never },
    // Single-user personal bridge behind a bearer token: threads are shared, and the
    // app's thread list comes from the control API (hermes owns sessions server-side).
    threads: { access: 'open' },
  } as never)

  // The CopilotKit handler owns everything under /copilotkit (agent runs, info…).
  const copilotListener = createCopilotNodeListener({
    runtime,
    basePath: '/copilotkit',
  } as never)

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

    // Everything else requires the bearer token.
    const auth = req.headers.authorization ?? ''
    if (auth !== `Bearer ${config.token}`) {
      json(res, 401, { error: 'unauthorized' })
      return
    }

    // CopilotKit runtime (AG-UI). Multi-route: /copilotkit/info, /copilotkit/agent/hermes/run…
    if (path === '/copilotkit' || path.startsWith('/copilotkit/')) {
      copilotListener(req, res)
      return
    }

    // ── Control API ──────────────────────────────────────────────────────────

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
          core.gateway.rpc(method, { ...(params ?? {}), ...extra }, typeof timeoutMs === 'number' ? timeoutMs : undefined)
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

    // Stored hermes sessions, newest first — the sessions every Hermes surface shares.
    if (path === '/api/sessions' && req.method === 'GET') {
      try {
        const limit = Number(url.searchParams.get('limit') ?? 60)
        const result = await core.gateway.rpc<{ sessions: unknown[] }>('session.list', { limit })
        json(res, 200, { sessions: result.sessions ?? [] })
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    // Open a stored session as a thread: resumes it and returns its history.
    if (path === '/api/threads/open' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        json(res, 200, await core.threads.open(String(body.sessionId ?? '')))
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/threads/interrupt' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        await core.threads.interrupt(String(body.threadId ?? ''))
        json(res, 200, { ok: true })
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    // Model picker data + the fenced switch, both addressed by thread.
    if (path === '/api/threads/model' && req.method === 'GET') {
      try {
        const threadId = url.searchParams.get('threadId') ?? ''
        json(res, 200, await core.threads.withSession(threadId, sessionId => core.gateway.rpc('model.options', { session_id: sessionId }, 60_000)))
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    if (path === '/api/threads/model' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        const payload: Record<string, unknown> = { model: String(body.model ?? '') }
        if (body.provider) payload.provider = String(body.provider)
        json(res, 200, await core.threads.mutate(String(body.threadId ?? ''), 'model', payload))
      } catch (e) {
        json(res, 502, { error: (e as Error).message })
      }
      return
    }

    // Threads the bridge knows (threadId ↔ sessionId), with live hermes titles.
    if (path === '/api/threads' && req.method === 'GET') {
      json(res, 200, { threads: core.registry.list() })
      return
    }

    if (path === '/api/threads' && req.method === 'DELETE') {
      const body = JSON.parse((await readBody(req)) || '{}')
      if (body.threadId) core.registry.remove(body.threadId)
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

    json(res, 404, { error: 'not found' })
  })

  server.listen(config.port, config.host, () => {
    console.log(`[bridge] listening on http://${config.host}:${config.port}`)
    console.log(`[bridge] copilotkit runtime at /copilotkit — pair the app with token:`)
    console.log(`[bridge]   ${config.token}`)
  })

  return { server, core }
}
