/**
 * Hermes v1.0.0 platform unlocks for Interfrange:
 *  - Unified MCP server dashboard (`GET /api/mcp/servers`, `POST /api/mcp/toggle`,
 *    `POST /api/mcp/test`, `POST /api/mcp/reload`)
 *  - Multi-machine & local host runtime status (`GET /api/system/machines`)
 */
import fs from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { parseDocument } from 'yaml'
import { resolveHermesHome } from './automation-kanban.js'
import type { HermesGateway } from './hermes.js'

export interface HermesV1Deps {
  core: { gateway: HermesGateway }
  readBody: (req: IncomingMessage, maxBytes?: number) => Promise<string>
  json: (res: ServerResponse, status: number, body: unknown) => void
  port: number
}

const PROFILE_RE = /^[a-z][a-z0-9_-]{0,31}$/

function profileParam(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const p = raw.trim().toLowerCase()
  if (!p || p === 'default') return undefined
  if (!PROFILE_RE.test(p)) return undefined
  return p
}

function profileHome(profile?: string): string {
  const root = resolveHermesHome()
  return !profile || profile === 'default' ? root : path.join(root, 'profiles', profile)
}

export async function handleHermesV1(
  req: IncomingMessage,
  res: ServerResponse,
  urlPath: string,
  url: URL,
  deps: HermesV1Deps,
): Promise<boolean> {
  if (urlPath === '/api/mcp/servers' && req.method === 'GET') {
    try {
      const profile = profileParam(url.searchParams.get('profile'))
      const rpcParams = profile ? { profile } : {}
      const [statusRes, listRes] = await Promise.all([
        deps.core.gateway.rpc<{ servers?: Record<string, unknown>[]; checked_at?: number }>('mcp.servers.status', rpcParams, 20_000).catch(() => ({ servers: [], checked_at: Date.now() })),
        deps.core.gateway.rpc<{ servers?: Record<string, unknown>[] }>('mcp.servers.list', rpcParams, 20_000).catch(() => ({ servers: [] })),
      ])
      const listByName = new Map<string, Record<string, unknown>>()
      for (const s of listRes.servers ?? []) {
        if (typeof s.name === 'string') listByName.set(s.name, s)
      }
      const merged = new Map<string, Record<string, unknown>>()
      for (const s of statusRes.servers ?? []) {
        const name = typeof s.name === 'string' ? s.name : ''
        if (!name) continue
        const cfg = listByName.get(name) ?? {}
        merged.set(name, {
          name,
          transport: typeof s.transport === 'string' ? s.transport : (typeof cfg.transport === 'string' ? cfg.transport : 'stdio'),
          tools: typeof s.tools === 'number' ? s.tools : 0,
          connected: s.connected === true,
          disabled: s.disabled === true,
          status: typeof s.status === 'string' ? s.status : 'configured',
          source: typeof s.source === 'string' ? s.source : 'config',
          plugin: typeof s.plugin === 'string' ? s.plugin : null,
          needsAuth: s.needs_auth === true,
        })
      }
      for (const [name, cfg] of listByName) {
        if (merged.has(name)) continue
        merged.set(name, {
          name,
          transport: typeof cfg.transport === 'string' ? cfg.transport : 'stdio',
          tools: 0,
          connected: false,
          disabled: cfg.enabled === false,
          status: cfg.enabled === false ? 'disabled' : 'configured',
          source: typeof cfg.source === 'string' ? cfg.source : 'config',
          plugin: typeof cfg.plugin === 'string' ? cfg.plugin : null,
          needsAuth: false,
        })
      }
      deps.json(res, 200, {
        profile: profile ?? 'default',
        checkedAt: typeof statusRes.checked_at === 'number' ? statusRes.checked_at : Date.now(),
        servers: [...merged.values()].sort((a, b) => String(a.name).localeCompare(String(b.name))),
      })
    } catch (e) {
      deps.json(res, 502, { error: (e as Error).message })
    }
    return true
  }

  if (urlPath === '/api/mcp/toggle' && req.method === 'POST') {
    try {
      const body = JSON.parse(await deps.readBody(req)) as Record<string, unknown>
      const profile = profileParam(body.profile)
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      const enabled = body.enabled === true
      if (!name) {
        deps.json(res, 400, { error: 'name is required' })
        return true
      }
      const cfgPath = path.join(profileHome(profile), 'config.yaml')
      const raw = fs.existsSync(cfgPath) ? fs.readFileSync(cfgPath, 'utf8') : ''
      const doc = parseDocument(raw)
      if (!doc.hasIn(['mcp_servers', name])) {
        deps.json(res, 404, { error: `MCP server '${name}' is not in config.yaml (may be plugin-managed).` })
        return true
      }
      doc.setIn(['mcp_servers', name, 'enabled'], enabled)
      const tmp = `${cfgPath}.${process.pid}.${Date.now()}.tmp`
      fs.writeFileSync(tmp, doc.toString(), 'utf8')
      fs.renameSync(tmp, cfgPath)
      deps.json(res, 200, { ok: true, profile: profile ?? 'default', name, enabled })
    } catch (e) {
      deps.json(res, 500, { error: (e as Error).message })
    }
    return true
  }

  if (urlPath === '/api/mcp/test' && req.method === 'POST') {
    try {
      const body = JSON.parse(await deps.readBody(req)) as Record<string, unknown>
      const profile = profileParam(body.profile)
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!name) {
        deps.json(res, 400, { error: 'name is required' })
        return true
      }
      const result = await deps.core.gateway.rpc<Record<string, unknown>>(
        'mcp.servers.test',
        { name, ...(profile ? { profile } : {}) },
        45_000,
      )
      deps.json(res, 200, { ok: true, name, result })
    } catch (e) {
      deps.json(res, 502, { error: (e as Error).message })
    }
    return true
  }

  if (urlPath === '/api/system/machines' && req.method === 'GET') {
    try {
      const [describe, profilesRes, roomsRes] = await Promise.all([
        deps.core.gateway.rpc<Record<string, unknown>>('runtime.describe', {}, 15_000).catch((): Record<string, unknown> => ({})),
        deps.core.gateway.rpc<{ profiles?: unknown[] }>('profiles.list', {}, 15_000).catch(() => ({ profiles: [] as unknown[] })),
        deps.core.gateway.rpc<{ rooms?: unknown[] }>('groups.list', {}, 15_000).catch(() => ({ rooms: [] as unknown[] })),
      ])
      const nets = os.networkInterfaces()
      const addresses: string[] = []
      for (const list of Object.values(nets)) {
        for (const item of list ?? []) {
          if (item.family === 'IPv4' && !item.internal) addresses.push(item.address)
        }
      }
      const caps = Array.isArray(describe.capabilities) ? describe.capabilities : []
      deps.json(res, 200, {
        local: {
          hostname: os.hostname(),
          platform: os.platform(),
          arch: os.arch(),
          bridgePort: deps.port,
          addresses,
          connected: deps.core.gateway.ready,
          profilesCount: (profilesRes.profiles ?? []).length,
          roomsCount: (roomsRes.rooms ?? []).length,
          capabilitiesCount: caps.length,
          skin: typeof describe.skin === 'string' ? describe.skin : null,
        },
        machines: [
          {
            id: 'local',
            name: os.hostname(),
            kind: 'local',
            platform: `${os.platform()} (${os.arch()})`,
            status: deps.core.gateway.ready ? 'online' : 'connecting',
            addresses,
            profilesCount: (profilesRes.profiles ?? []).length,
            roomsCount: (roomsRes.rooms ?? []).length,
          },
        ],
      })
    } catch (e) {
      deps.json(res, 502, { error: (e as Error).message })
    }
    return true
  }

  return false
}
