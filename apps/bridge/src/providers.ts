/**
 * Provider/model management for the control API.
 *
 * The gateway owns provider inventory and credentials:
 *  - `model.options` is the inventory (including user-defined endpoints);
 *  - `model.save_key` writes a provider key into the profile's .env (the bridge
 *    never stores or logs it) and `model.disconnect` removes it;
 *  - custom endpoints and the fallback chain are config.yaml lists. Current
 *    gateways restrict `config.get`/`config.set` to presentation keys and refuse
 *    `custom_providers`/`fallback_providers` with `invalid_params`, so we fall
 *    back to reading/atomically updating `<profileHome>/config.yaml` (preserving
 *    comments via `yaml.parseDocument`) and writing custom endpoint API keys to
 *    `<profileHome>/.env` (mode 0600, never logged or echoed).
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { parseDocument } from 'yaml'
import { resolveHermesHome } from './automation-kanban.js'
import type { HermesGateway } from './hermes.js'

export interface ProviderRow {
  slug: string
  name: string
  authenticated: boolean
  models: string[]
  modelCount: number
  isDefault: boolean
  isUserDefined: boolean
  authType: string | null
  keyEnv: string | null
  source: string | null
  warning: string | null
  apiUrl: string | null
}

export interface CustomProvider {
  name: string
  base_url: string
  key_env?: string
  [key: string]: unknown
}

export interface FallbackProvider {
  provider: string
  model: string
  key_env?: string
  [key: string]: unknown
}

export interface DefaultModel {
  model: string
  provider: string
  profile?: string
}

/** Fields an endpoint edit may round-trip. Credential-shaped values never leave
 *  the gateway in a form we would write back, so they are not preserved. */
const CUSTOM_KEEP = [
  'name', 'base_url', 'key_env', 'model', 'default_model', 'api_mode', 'transport',
  'discover_models', 'models', 'context_length', 'reasoning_effort', 'extra_body',
  'request_overrides', 'ssl_verify', 'ssl_ca_cert',
] as const
const FALLBACK_KEEP = ['provider', 'model', 'key_env', 'base_url', 'api_mode', 'transport'] as const

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

function bad(message: string): Error {
  return Object.assign(new Error(message), { status: 400 })
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function configValue(result: unknown): unknown {
  const r = asRecord(result)
  if (!r) return undefined
  if (r.value !== undefined) return r.value
  const config = asRecord(r.config)
  return config ?? undefined
}

const UNSUPPORTED = /unknown config key|invalid_params|use_session_mutation_model|not available on the shared gateway/i

async function resolveProfileHome(gateway: HermesGateway, profile?: string): Promise<string> {
  try {
    const params: Record<string, unknown> = { key: 'profile' }
    if (profile) params.profile = profile
    const res = await gateway.rpc<Record<string, unknown>>('config.get', params, 15_000)
    const home = str(res?.home)
    if (home) return home
  } catch {
    // Fall back to server-configured Hermes home.
  }
  return resolveHermesHome()
}

function readConfigYamlKey(profileHome: string, key: 'custom_providers' | 'fallback_providers'): unknown {
  const cfgPath = path.join(profileHome, 'config.yaml')
  if (!fs.existsSync(cfgPath)) return []
  const raw = fs.readFileSync(cfgPath, 'utf8')
  const doc = parseDocument(raw)
  const js = doc.toJS() as Record<string, unknown> | null
  return js?.[key] ?? []
}

function writeConfigYamlKey(profileHome: string, key: 'custom_providers' | 'fallback_providers', value: unknown): void {
  const cfgPath = path.join(profileHome, 'config.yaml')
  fs.mkdirSync(profileHome, { recursive: true })
  const raw = fs.existsSync(cfgPath) ? fs.readFileSync(cfgPath, 'utf8') : ''
  const doc = parseDocument(raw)
  doc.set(key, value)
  const tmpPath = `${cfgPath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmpPath, doc.toString(), 'utf8')
  fs.renameSync(tmpPath, cfgPath)
}

function readEnvVar(profileHome: string, keyEnv: string): string | null {
  const envPath = path.join(profileHome, '.env')
  if (!fs.existsSync(envPath)) return null
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const k = trimmed.slice(0, eq).trim()
    if (k !== keyEnv) continue
    let val = trimmed.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    return val || null
  }
  return null
}

function writeEnvVar(profileHome: string, keyEnv: string, apiKey: string): void {
  const envPath = path.join(profileHome, '.env')
  fs.mkdirSync(profileHome, { recursive: true })
  const escaped = /[\s#"'\\]/.test(apiKey)
    ? `"${apiKey.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
    : apiKey
  const entry = `${keyEnv}=${escaped}`
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : ''
  const lines = existing ? existing.split(/\r?\n/) : []
  let replaced = false
  const nextLines = lines.map(line => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) return line
    const eq = trimmed.indexOf('=')
    if (eq > 0 && trimmed.slice(0, eq).trim() === keyEnv) {
      replaced = true
      return entry
    }
    return line
  })
  if (!replaced) {
    while (nextLines.length > 0 && nextLines[nextLines.length - 1] === '') nextLines.pop()
    nextLines.push(entry)
  }
  const tmpPath = `${envPath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmpPath, `${nextLines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmpPath, envPath)
}

export function deriveCustomProviderName(baseUrl: string, existingNames: Iterable<string> = []): string {
  let base = 'custom'
  try {
    const u = new URL(baseUrl)
    const host = u.hostname.toLowerCase()
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      base = u.port ? `local-${u.port}` : 'local'
    } else {
      const labels = host.split('.').filter(Boolean)
      const skip = new Set(['www', 'api', 'proxy', 'llm', 'openai', 'gateway', 'v1', 'ai'])
      const picked = labels.find(l => !skip.has(l)) ?? labels[0] ?? 'custom'
      base = picked.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'custom'
    }
  } catch {
    base = 'custom'
  }
  const taken = new Set(Array.from(existingNames, n => n.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}-${i}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return `${base}-${Date.now()}`
}

export function deriveCustomKeyEnv(baseUrl: string): string {
  const u = new URL(baseUrl)
  const slug = `${u.hostname}${u.pathname}`
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'ENDPOINT'
  const hash = createHash('sha256').update(baseUrl).digest('hex').slice(0, 8).toUpperCase()
  return `HERMES_CUSTOM_${slug}_${hash}_API_KEY`
}

async function discoverEndpointModels(baseUrl: string, apiKey?: string | null): Promise<string[]> {
  try {
    const root = baseUrl.replace(/\/+$/, '')
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 6_000)
    try {
      const res = await fetch(`${root}/models`, { headers, signal: controller.signal })
      if (!res.ok) return []
      const payload = await res.json() as Record<string, unknown> | unknown[]
      const list = Array.isArray(payload)
        ? payload
        : Array.isArray((payload as Record<string, unknown>)?.data)
          ? (payload as Record<string, unknown>).data as unknown[]
          : Array.isArray((payload as Record<string, unknown>)?.models)
            ? (payload as Record<string, unknown>).models as unknown[]
            : []
      const ids: string[] = []
      const seen = new Set<string>()
      for (const item of list) {
        const id = typeof item === 'string'
          ? item.trim()
          : str((asRecord(item)?.id ?? asRecord(item)?.name))
        if (id && !seen.has(id)) {
          seen.add(id)
          ids.push(id)
          if (ids.length >= 500) break
        }
      }
      return ids
    } finally {
      clearTimeout(timer)
    }
  } catch {
    return []
  }
}

/** One inventory row, as the apps render it. `models` is the full id list. */
export function providerRow(raw: unknown): ProviderRow {
  const p = asRecord(raw) ?? {}
  const models = Array.isArray(p.models) ? p.models.filter((m): m is string => typeof m === 'string') : []
  const total = typeof p.total_models === 'number' ? p.total_models : models.length
  return {
    slug: str(p.slug),
    name: str(p.name) || str(p.slug),
    authenticated: p.authenticated === true,
    models,
    modelCount: total,
    isDefault: p.is_current === true,
    isUserDefined: p.is_user_defined === true || str(p.source) === 'user-config',
    authType: str(p.auth_type) || null,
    keyEnv: str(p.key_env) || null,
    source: str(p.source) || null,
    warning: str(p.warning) || null,
    apiUrl: str(p.api_url) || null,
  }
}

export interface Inventory {
  providers: ProviderRow[]
  model: string | null
  provider: string | null
}

/** `model.options` passthrough, normalised. `refresh` re-asks every provider. */
export async function inventory(gateway: HermesGateway, opts: { refresh?: boolean; includeUnconfigured?: boolean; profile?: string } = {}): Promise<Inventory> {
  const params: Record<string, unknown> = { include_unconfigured: opts.includeUnconfigured ?? true }
  if (opts.refresh) params.refresh = true
  if (opts.profile) params.profile = opts.profile
  const raw = await gateway.rpc<{ providers?: unknown[]; model?: unknown; provider?: unknown }>(
    'model.options', params, opts.refresh ? 180_000 : 60_000)
  return {
    providers: (Array.isArray(raw?.providers) ? raw.providers : []).map(providerRow),
    model: str(raw?.model) || null,
    provider: str(raw?.provider) || null,
  }
}

/** Save a key through the gateway only. It is never written to bridge storage
 *  or included in an error message. Returns the refreshed inventory row. */
export async function saveProviderKey(gateway: HermesGateway, slug: string, apiKey: string, sessionId?: string): Promise<ProviderRow> {
  const provider = str(slug)
  if (!provider) throw bad('provider is required')
  if (typeof apiKey !== 'string' || apiKey.trim().length === 0) throw bad('api_key is required')
  const params: Record<string, unknown> = { slug: provider, api_key: apiKey }
  if (sessionId) params.session_id = sessionId
  const result = await gateway.rpc<{ provider?: unknown }>('model.save_key', params, 60_000)
  return providerRow(result?.provider)
}

export async function disconnectProvider(gateway: HermesGateway, slug: string, sessionId?: string): Promise<{ slug: string; name: string; disconnected: boolean }> {
  const provider = str(slug)
  if (!provider) throw bad('provider is required')
  const params: Record<string, unknown> = { slug: provider }
  if (sessionId) params.session_id = sessionId
  const result = await gateway.rpc<{ slug?: unknown; name?: unknown; disconnected?: unknown }>('model.disconnect', params, 60_000)
  return { slug: str(result?.slug) || provider, name: str(result?.name) || provider, disconnected: result?.disconnected === true }
}

export function sanitizeCustomProvider(raw: unknown): CustomProvider | null {
  const entry = asRecord(raw)
  if (!entry) return null
  const name = str(entry.name)
  const baseUrl = str(entry.base_url)
  if (!name || !baseUrl) return null
  const out: CustomProvider = { name, base_url: baseUrl }
  for (const key of CUSTOM_KEEP) {
    if (key === 'name' || key === 'base_url') continue
    if (key in entry && entry[key] !== undefined && entry[key] !== null) (out as Record<string, unknown>)[key] = entry[key]
  }
  if (typeof out.key_env === 'string') out.key_env = out.key_env.trim()
  if (!out.key_env) delete out.key_env
  return out
}

export function parseCustomProviders(raw: unknown): CustomProvider[] {
  return (Array.isArray(raw) ? raw : []).map(sanitizeCustomProvider).filter((p): p is CustomProvider => p !== null)
}

export function validateCustomProviderInput(raw: unknown, opts?: { allowAutoName?: boolean }): CustomProvider {
  const entry = asRecord(raw)
  if (!entry) throw bad('custom provider is required')
  const name = str(entry.name)
  const baseUrl = str(entry.base_url)
  if (!name && !opts?.allowAutoName) throw bad('name is required')
  if (!baseUrl) throw bad('base_url is required')
  let parsed: URL
  try { parsed = new URL(baseUrl) } catch { throw bad('base_url must be an http(s) URL') }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw bad('base_url must be an http(s) URL')
  const out: CustomProvider = {
    name: (name || deriveCustomProviderName(baseUrl)).slice(0, 120),
    base_url: baseUrl.slice(0, 2_000),
  }
  if (entry.key_env !== undefined && entry.key_env !== null && str(entry.key_env)) {
    const keyEnv = str(entry.key_env)
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(keyEnv)) throw bad('key_env must be an environment variable name')
    out.key_env = keyEnv.slice(0, 120)
  }
  const model = str(entry.model)
  if (model) out.model = model.slice(0, 200)
  return out
}

export async function readCustomProviders(gateway: HermesGateway, profile?: string): Promise<CustomProvider[]> {
  const params: Record<string, unknown> = { key: 'custom_providers' }
  if (profile) params.profile = profile
  try {
    const result = await gateway.rpc<Record<string, unknown>>('config.get', params, 30_000)
    return parseCustomProviders(configValue(result))
  } catch (e) {
    if (!UNSUPPORTED.test((e as Error).message)) throw e
    const home = await resolveProfileHome(gateway, profile)
    return parseCustomProviders(readConfigYamlKey(home, 'custom_providers'))
  }
}

export async function writeCustomProviders(gateway: HermesGateway, providers: CustomProvider[], profile?: string): Promise<CustomProvider[]> {
  const clean = providers.map(sanitizeCustomProvider)
  if (clean.some(p => p === null)) throw bad('every custom provider needs name and base_url')
  const value = clean as CustomProvider[]
  const params: Record<string, unknown> = { key: 'custom_providers', value }
  if (profile) params.profile = profile
  try {
    await gateway.rpc('config.set', params, 30_000)
  } catch (e) {
    if (!UNSUPPORTED.test((e as Error).message)) throw e
    const home = await resolveProfileHome(gateway, profile)
    writeConfigYamlKey(home, 'custom_providers', value)
  }
  return value
}

/** Add or replace a custom endpoint. Only `base_url` is required: `name`, `key_env`
 *  (when `api_key` is provided), and `/models` discovery are handled automatically. */
export async function upsertCustomProvider(gateway: HermesGateway, raw: unknown, originalName?: string, profile?: string): Promise<CustomProvider[]> {
  const rec = asRecord(raw) ?? {}
  const from = str(originalName)
  const apiKey = str(rec.api_key ?? rec.apiKey)
  const providers = await readCustomProviders(gateway, profile)
  const existing = providers.find(p => (from && p.name === from) || (str(rec.name) && p.name === str(rec.name)))

  const validated = validateCustomProviderInput(raw, { allowAutoName: true })
  const explicitName = str(rec.name)
  const resolvedName = explicitName
    ? validated.name
    : from
      ? from
      : deriveCustomProviderName(validated.base_url, providers.map(p => p.name))

  const merged: CustomProvider = {
    ...(existing ?? {}),
    ...validated,
    name: resolvedName,
  }
  if (!merged.key_env && existing?.key_env) merged.key_env = existing.key_env

  // If the user supplied an API key, store it in `<profileHome>/.env` (mode 0600)
  // under an auto-generated or explicit key_env name, never in bridge storage.
  let effectiveKey: string | null = apiKey || null
  if (apiKey) {
    const keyEnv = merged.key_env || deriveCustomKeyEnv(merged.base_url)
    merged.key_env = keyEnv
    const home = await resolveProfileHome(gateway, profile)
    writeEnvVar(home, keyEnv, apiKey)
  } else if (merged.key_env) {
    try {
      const home = await resolveProfileHome(gateway, profile)
      effectiveKey = readEnvVar(home, merged.key_env)
    } catch {
      effectiveKey = null
    }
  }

  // Auto-discover models from `<base_url>/models` when none are explicitly pinned yet
  // (or when adding a fresh endpoint / rotating its key).
  if (rec.discover_models !== false) {
    const discovered = await discoverEndpointModels(merged.base_url, effectiveKey)
    if (discovered.length > 0) {
      const modelMap: Record<string, Record<string, never>> = {}
      for (const id of discovered) modelMap[id] = {}
      merged.models = modelMap
    } else if (merged.model && !merged.models) {
      merged.models = { [String(merged.model)]: {} }
    }
  }

  const next = providers.filter(p => p.name !== merged.name && (!from || p.name !== from))
  const at = from ? providers.findIndex(p => p.name === from) : -1
  next.splice(at < 0 ? next.length : Math.min(at, next.length), 0, merged)
  return writeCustomProviders(gateway, next, profile)
}

export async function removeCustomProvider(gateway: HermesGateway, name: string, profile?: string): Promise<CustomProvider[]> {
  const target = str(name)
  if (!target) throw bad('name is required')
  const providers = await readCustomProviders(gateway, profile)
  const next = providers.filter(p => p.name !== target)
  if (next.length === providers.length) throw bad(`custom provider not found: ${target}`)
  return writeCustomProviders(gateway, next, profile)
}

export function sanitizeFallbackProvider(raw: unknown): FallbackProvider | null {
  const entry = asRecord(raw)
  if (!entry) return null
  const provider = str(entry.provider)
  const model = str(entry.model)
  if (!provider || !model) return null
  const out: FallbackProvider = { provider, model }
  for (const key of FALLBACK_KEEP) {
    if (key === 'provider' || key === 'model') continue
    if (key in entry && entry[key] !== undefined && entry[key] !== null) (out as Record<string, unknown>)[key] = entry[key]
  }
  if (typeof out.key_env === 'string') out.key_env = out.key_env.trim()
  if (!out.key_env) delete out.key_env
  return out
}

export function parseFallbackProviders(raw: unknown): FallbackProvider[] {
  return (Array.isArray(raw) ? raw : []).map(sanitizeFallbackProvider).filter((p): p is FallbackProvider => p !== null)
}

export function validateFallbackInput(raw: unknown): FallbackProvider[] {
  if (!Array.isArray(raw)) throw bad('fallback_providers must be an ordered list')
  return raw.map((entry, index) => {
    const clean = sanitizeFallbackProvider(entry)
    if (!clean) {
      const e = asRecord(entry) ?? {}
      if (!str(e.provider)) throw bad(`fallback entry ${index + 1} needs a provider`)
      throw bad(`fallback entry ${index + 1} needs a model`)
    }
    if (clean.key_env && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(clean.key_env)) {
      throw bad(`fallback entry ${index + 1} has an invalid key_env`)
    }
    return clean
  })
}

export async function readFallbackProviders(gateway: HermesGateway, profile?: string): Promise<FallbackProvider[]> {
  const params: Record<string, unknown> = { key: 'fallback_providers' }
  if (profile) params.profile = profile
  try {
    const result = await gateway.rpc<Record<string, unknown>>('config.get', params, 30_000)
    return parseFallbackProviders(configValue(result))
  } catch (e) {
    if (!UNSUPPORTED.test((e as Error).message)) throw e
    const home = await resolveProfileHome(gateway, profile)
    return parseFallbackProviders(readConfigYamlKey(home, 'fallback_providers'))
  }
}

export async function writeFallbackProviders(gateway: HermesGateway, raw: unknown, profile?: string): Promise<FallbackProvider[]> {
  const value = validateFallbackInput(raw)
  const params: Record<string, unknown> = { key: 'fallback_providers', value }
  if (profile) params.profile = profile
  try {
    await gateway.rpc('config.set', params, 30_000)
  } catch (e) {
    if (!UNSUPPORTED.test((e as Error).message)) throw e
    const home = await resolveProfileHome(gateway, profile)
    writeConfigYamlKey(home, 'fallback_providers', value)
  }
  return value
}

/**
 * Set the profile's default model. The sanctioned config path is
 * `config.set model.default` + `model.provider`; older gateways only expose the
 * profile editor's `profiles.configure` pin. A confirm_required answer is
 * surfaced to the caller unchanged (expensive-model guard), never forced.
 */
export async function setDefaultModel(gateway: HermesGateway, input: DefaultModel): Promise<Record<string, unknown>> {
  const model = str(input.model)
  const provider = str(input.provider)
  if (!model) throw bad('model is required')
  if (!provider) throw bad('provider is required')
  const scope = input.profile ? { profile: input.profile } : {}
  try {
    const first = await gateway.rpc<Record<string, unknown>>('config.set', { key: 'model.default', value: model, ...scope }, 30_000)
    if (first?.confirm_required) return first
    const second = await gateway.rpc<Record<string, unknown>>('config.set', { key: 'model.provider', value: provider, ...scope }, 30_000)
    if (second?.confirm_required) return second
    return { model, provider, scope: 'profile' }
  } catch (e) {
    if (!UNSUPPORTED.test((e as Error).message)) throw e
    const configured = await gateway.rpc<Record<string, unknown>>(
      'profiles.configure',
      { name: input.profile || 'default', model, provider },
      60_000,
    )
    if (configured?.confirm_required) return configured
    if (configured?.ok === false) throw new Error('The gateway could not save the default model.')
    return { model, provider, scope: 'profile', via: 'profiles.configure' }
  }
}
