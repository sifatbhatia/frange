/**
 * Bot persona (SOUL.md), model/fallback configuration, and Create Friend wizard API.
 *
 * Reads and atomically updates `<profileHome>/SOUL.md`, `<profileHome>/config.yaml`,
 * and root `config.yaml` (`hosted_rooms.profiles`) while preserving comments via
 * `yaml.parseDocument`. Secret values from `.env` are never returned or logged.
 */
import fs from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import { parseDocument } from 'yaml'
import { resolveHermesHome } from './automation-kanban.js'
import type { HermesGateway } from './hermes.js'
import type { SwrCache } from './swr-cache.js'

export interface BotsAdminDeps {
  core: { gateway: HermesGateway; readCache?: SwrCache }
  readBody: (req: IncomingMessage, maxBytes?: number) => Promise<string>
  json: (res: ServerResponse, status: number, body: unknown) => void
}

const PROFILE_RE = /^[a-z][a-z0-9_-]{0,31}$/

function statusError(status: number, message: string) {
  return Object.assign(new Error(message), { status })
}

function validProfileName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (!name || !PROFILE_RE.test(name)) {
    throw statusError(400, 'Profile name must start with a letter and use lowercase letters, digits, - or _ (max 32 chars).')
  }
  return name
}

function profileHomeFor(name: string): string {
  const root = resolveHermesHome()
  return name === 'default' ? root : path.join(root, 'profiles', name)
}

function readYamlObj(filePath: string): Record<string, unknown> {
  if (!fs.existsSync(filePath)) return {}
  try {
    const js = parseDocument(fs.readFileSync(filePath, 'utf8')).toJS()
    return js && typeof js === 'object' && !Array.isArray(js) ? (js as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function atomicWrite(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, content, 'utf8')
  fs.renameSync(tmp, filePath)
}

function getHostedRoomProfiles(rootHome: string): string[] {
  const cfg = readYamlObj(path.join(rootHome, 'config.yaml'))
  const hr = cfg.hosted_rooms && typeof cfg.hosted_rooms === 'object' ? (cfg.hosted_rooms as Record<string, unknown>) : {}
  const prof = hr.profiles
  if (Array.isArray(prof)) {
    return prof.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
  }
  if (prof && typeof prof === 'object') {
    return Object.keys(prof as Record<string, unknown>).filter(k => k.trim().length > 0)
  }
  return []
}

function setHostedRoomSeatable(rootHome: string, profile: string, seatable: boolean): void {
  if (profile === 'default') return
  const cfgPath = path.join(rootHome, 'config.yaml')
  const raw = fs.existsSync(cfgPath) ? fs.readFileSync(cfgPath, 'utf8') : ''
  const doc = parseDocument(raw)
  const existing = doc.getIn(['hosted_rooms', 'profiles'])
  if (existing && typeof existing === 'object' && Array.isArray((existing as { items?: unknown[] }).items) && (existing as { toJSON?: () => unknown }).toJSON && Array.isArray((existing as { toJSON: () => unknown }).toJSON())) {
    const list = getHostedRoomProfiles(rootHome)
    const next = seatable ? (list.includes(profile) ? list : [...list, profile]) : list.filter(p => p !== profile)
    doc.setIn(['hosted_rooms', 'profiles'], next)
  } else {
    // Hermes hosted_rooms.profiles map format: { <name>: '<forward-slash-home-path>' }
    if (seatable) {
      const targetHome = profileHomeFor(profile).replace(/\\/g, '/')
      doc.setIn(['hosted_rooms', 'profiles', profile], targetHome)
    } else {
      doc.deleteIn(['hosted_rooms', 'profiles', profile])
    }
  }
  atomicWrite(cfgPath, doc.toString())
}

function copyEnvKeyIfPresent(rootHome: string, targetHome: string, keyName: string): boolean {
  const srcPath = path.join(rootHome, '.env')
  if (!fs.existsSync(srcPath)) return false
  const lines = fs.readFileSync(srcPath, 'utf8').split(/\r?\n/)
  const match = lines.find(l => l.trim().startsWith(`${keyName}=`))
  if (!match) return false
  const dstPath = path.join(targetHome, '.env')
  const existing = fs.existsSync(dstPath) ? fs.readFileSync(dstPath, 'utf8').split(/\r?\n/) : []
  if (existing.some(l => l.trim().startsWith(`${keyName}=`))) return true
  const merged = [...existing.filter(Boolean), match.trim()].join('\n') + '\n'
  atomicWrite(dstPath, merged)
  return true
}

const PROVIDER_ENV_KEY: Record<string, string> = {
  nvidia: 'NVIDIA_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
  xai: 'XAI_API_KEY',
}

const PROVIDER_DEFAULT_URL: Record<string, string> = {
  nvidia: 'https://integrate.api.nvidia.com/v1',
}

export async function handleBotsAdmin(
  req: IncomingMessage,
  res: ServerResponse,
  urlPath: string,
  url: URL,
  deps: BotsAdminDeps,
): Promise<boolean> {
  if (urlPath === '/api/bots/config' && req.method === 'GET') {
    try {
      const profile = validProfileName(url.searchParams.get('profile') ?? 'default')
      const rootHome = resolveHermesHome()
      const home = profileHomeFor(profile)
      if (!fs.existsSync(home)) throw statusError(404, `Profile '${profile}' does not exist.`)
      const soulPath = path.join(home, 'SOUL.md')
      const soul = fs.existsSync(soulPath) ? fs.readFileSync(soulPath, 'utf8') : ''
      const cfg = readYamlObj(path.join(home, 'config.yaml'))
      const modelSec = cfg.model && typeof cfg.model === 'object' ? (cfg.model as Record<string, unknown>) : {}
      const fallbacks = Array.isArray(cfg.fallback_providers)
        ? cfg.fallback_providers
            .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
            .map(f => ({
              provider: typeof f.provider === 'string' ? f.provider : '',
              model: typeof f.model === 'string' ? f.model : '',
            }))
            .filter(f => f.provider && f.model)
        : []
      const seatable = profile === 'default' || getHostedRoomProfiles(rootHome).includes(profile)
      deps.json(res, 200, {
        profile,
        soul,
        model: typeof modelSec.default === 'string' ? modelSec.default : '',
        provider: typeof modelSec.provider === 'string' ? modelSec.provider : '',
        baseUrl: typeof modelSec.base_url === 'string' ? modelSec.base_url : '',
        fallbackProviders: fallbacks,
        seatable,
      })
    } catch (e) {
      deps.json(res, (e as { status?: number }).status ?? 500, { error: (e as Error).message })
    }
    return true
  }

  if (urlPath === '/api/bots/config' && req.method === 'POST') {
    try {
      const body = JSON.parse(await deps.readBody(req, 512 * 1024)) as Record<string, unknown>
      const profile = validProfileName(body.profile)
      const rootHome = resolveHermesHome()
      const home = profileHomeFor(profile)
      if (!fs.existsSync(home)) throw statusError(404, `Profile '${profile}' does not exist.`)

      if (typeof body.soul === 'string') {
        atomicWrite(path.join(home, 'SOUL.md'), body.soul)
      }

      const hasModel = typeof body.model === 'string' && body.model.trim().length > 0
      const hasProvider = typeof body.provider === 'string' && body.provider.trim().length > 0
      const hasBaseUrl = typeof body.baseUrl === 'string'
      const hasFallbacks = Array.isArray(body.fallbackProviders)

      if (hasModel || hasProvider || hasBaseUrl || hasFallbacks) {
        const cfgPath = path.join(home, 'config.yaml')
        const raw = fs.existsSync(cfgPath) ? fs.readFileSync(cfgPath, 'utf8') : ''
        const doc = parseDocument(raw)
        if (hasModel) doc.setIn(['model', 'default'], (body.model as string).trim())
        if (hasProvider) {
          const prov = (body.provider as string).trim()
          doc.setIn(['model', 'provider'], prov)
          if (!hasBaseUrl && PROVIDER_DEFAULT_URL[prov]) {
            doc.setIn(['model', 'base_url'], PROVIDER_DEFAULT_URL[prov])
          }
          if (PROVIDER_ENV_KEY[prov]) {
            copyEnvKeyIfPresent(rootHome, home, PROVIDER_ENV_KEY[prov])
          }
        }
        if (hasBaseUrl) {
          const bu = (body.baseUrl as string).trim()
          if (bu) doc.setIn(['model', 'base_url'], bu)
          else doc.deleteIn(['model', 'base_url'])
        }
        if (hasFallbacks) {
          const clean = (body.fallbackProviders as unknown[])
            .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
            .map(f => ({
              provider: typeof f.provider === 'string' ? f.provider.trim() : '',
              model: typeof f.model === 'string' ? f.model.trim() : '',
            }))
            .filter(f => f.provider && f.model)
          doc.set('fallback_providers', clean)
        }
        atomicWrite(cfgPath, doc.toString())
      }

      if (typeof body.seatable === 'boolean') {
        setHostedRoomSeatable(rootHome, profile, body.seatable)
      }

      if (hasModel && hasProvider) {
        try {
          await deps.core.gateway.rpc('profiles.configure', {
            name: profile,
            model: (body.model as string).trim(),
            provider: (body.provider as string).trim(),
          }, 15_000)
        } catch {
          // Non-fatal: config.yaml already updated atomically.
        }
      }

      deps.core.readCache?.invalidate('bots')
      deps.core.readCache?.invalidate('rooms')
      deps.json(res, 200, { ok: true, profile })
    } catch (e) {
      deps.json(res, (e as { status?: number }).status ?? 500, { error: (e as Error).message })
    }
    return true
  }

  if (urlPath === '/api/bots/create' && req.method === 'POST') {
    try {
      const body = JSON.parse(await deps.readBody(req, 512 * 1024)) as Record<string, unknown>
      const name = validProfileName(body.name)
      if (name === 'default') throw statusError(400, "Cannot create 'default' profile.")
      const rootHome = resolveHermesHome()
      const home = profileHomeFor(name)
      if (fs.existsSync(home)) throw statusError(409, `Bot '${name}' already exists.`)

      const provider = typeof body.provider === 'string' && body.provider.trim() ? body.provider.trim() : 'nvidia'
      const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'nvidia/nemotron-3.5-lightning-30b-a3b'
      const baseUrl = typeof body.baseUrl === 'string' && body.baseUrl.trim()
        ? body.baseUrl.trim()
        : (PROVIDER_DEFAULT_URL[provider] ?? '')
      const soul = typeof body.soul === 'string' && body.soul.trim()
        ? body.soul
        : `You are ${name}, a friend in the group chat. Keep replies natural, concise, and conversational.`
      const fallbacks = Array.isArray(body.fallbackProviders)
        ? (body.fallbackProviders as unknown[])
            .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
            .map(f => ({
              provider: typeof f.provider === 'string' ? f.provider.trim() : '',
              model: typeof f.model === 'string' ? f.model.trim() : '',
            }))
            .filter(f => f.provider && f.model)
        : [{ provider: 'openai-codex', model: 'gpt-6-luna' }]
      const seatable = body.seatable !== false

      fs.mkdirSync(home, { recursive: true })
      atomicWrite(path.join(home, 'SOUL.md'), soul)

      const cfgObj: Record<string, unknown> = {
        model: {
          provider,
          default: model,
          ...(baseUrl ? { base_url: baseUrl } : {}),
        },
        ...(fallbacks.length > 0 ? { fallback_providers: fallbacks } : {}),
      }
      const doc = parseDocument('')
      for (const [k, v] of Object.entries(cfgObj)) doc.set(k, v)
      atomicWrite(path.join(home, 'config.yaml'), doc.toString())

      if (PROVIDER_ENV_KEY[provider]) {
        copyEnvKeyIfPresent(rootHome, home, PROVIDER_ENV_KEY[provider])
      }
      if (seatable) {
        setHostedRoomSeatable(rootHome, name, true)
      }

      deps.core.readCache?.invalidate('bots')
      deps.core.readCache?.invalidate('rooms')
      deps.json(res, 200, { ok: true, profile: name, provider, model, seatable })
    } catch (e) {
      deps.json(res, (e as { status?: number }).status ?? 500, { error: (e as Error).message })
    }
    return true
  }

  return false
}
