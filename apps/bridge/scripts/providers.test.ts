/**
 * Provider/model management + refresh-runtime tests. The gateway is faked (it
 * records every RPC), the `hermes` executable is a temp stub, and the bridge
 * HTTP server runs on an ephemeral port with an isolated data dir. Nothing
 * touches the user's real gateway or sessions.
 * Run: npx tsx scripts/providers.test.ts
 */
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { startServer } from '../src/server.js'
import {
  normalizeMode, parsePromptRefresh, refreshRuntime,
} from '../src/runtime-refresh.js'
import {
  parseCustomProviders, parseFallbackProviders, providerRow, setDefaultModel,
  validateCustomProviderInput, validateFallbackInput,
} from '../src/providers.js'

let pass = 0, fail = 0
const t = (name: string, cond: boolean, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; console.log(`FAIL  ${name}  ${extra}`) }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// ── Pure normalization ──────────────────────────────────────────────────────
{
  const row = providerRow({ slug: 'custom:x', name: 'X', authenticated: true, models: ['a', 'b'], total_models: 12, is_current: true, is_user_defined: true, source: 'user-config', key_env: 'X_KEY', auth_type: 'api_key', api_url: 'https://x.example/v1' })
  t('inventory row: name/auth/models/default marker', row.name === 'X' && row.authenticated && row.modelCount === 12 && row.isDefault && row.isUserDefined && row.keyEnv === 'X_KEY' && row.apiUrl === 'https://x.example/v1')
  t('inventory row: unknown fields are safe', providerRow({}).name === '' && providerRow({}).models.length === 0)
}
{
  const custom = parseCustomProviders([{ name: 'a', base_url: 'https://a/v1', key_env: ' A ' }, { name: 'bad' }, 'nope'])
  t('custom providers: only complete rows, key_env trimmed', eq(custom, [{ name: 'a', base_url: 'https://a/v1', key_env: 'A' }]), JSON.stringify(custom))
  const fallback = parseFallbackProviders([{ provider: 'p', model: 'm', key_env: ' K ' }, { provider: 'p' }, null])
  t('fallback providers: provider+model required, key_env kept', eq(fallback, [{ provider: 'p', model: 'm', key_env: 'K' }]), JSON.stringify(fallback))
  let customErr = '', fallbackErr = ''
  try { validateCustomProviderInput({ name: 'x', base_url: 'ftp://x' }) } catch (e) { customErr = (e as Error).message }
  try { validateFallbackInput([{ provider: 'p' }]) } catch (e) { fallbackErr = (e as Error).message }
  t('custom provider validation: http(s) only', /http\(s\)/.test(customErr), customErr)
  t('fallback validation: model required', /needs a model/.test(fallbackErr), fallbackErr)
  let modeErr = ''
  try { normalizeMode('nope') } catch (e) { modeErr = (e as Error).message }
  t('refresh mode validation', modeErr.includes('mcp') && modeErr.includes('prompt') && modeErr.includes('both'), modeErr)
}
{
  const parsed = parsePromptRefresh('{"epoch": 7, "session_id": "s1", "sessions": 2}\n', 'fallback')
  t('refresh-prompts --json parses', parsed.requested && parsed.epoch === 7 && parsed.sessionId === 's1' && parsed.sessions === 2, JSON.stringify(parsed))
  const human = parsePromptRefresh('Requested a system prompt refresh for s1 (1 session(s) with a stored prompt).\n', 'fallback')
  t('refresh-prompts human output still reports requested', human.requested && human.sessionId === 'fallback' && human.sessions === null)
}

// ── Fake gateway ────────────────────────────────────────────────────────────
type Call = { method: string; params: Record<string, unknown> }
const calls: Call[] = []
const config: Record<string, unknown> = {
  custom_providers: [{ name: 'lab', base_url: 'https://lab.example/v1', key_env: 'LAB_KEY' }],
  fallback_providers: [{ provider: 'anthropic', model: 'claude-x' }],
}
const inventoryRows = [
  { slug: 'anthropic', name: 'Anthropic', authenticated: false, models: [], total_models: 0, is_current: false, source: 'canonical', auth_type: 'api_key', key_env: 'ANTHROPIC_API_KEY', warning: 'paste ANTHROPIC_API_KEY to activate' },
  { slug: 'custom:lab', name: 'lab', authenticated: true, models: ['m1', 'm2'], total_models: 2, is_current: true, is_user_defined: true, source: 'user-config', api_url: 'https://lab.example/v1' },
]
const fakeGateway = {
  async rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
    calls.push({ method, params })
    const key = typeof params.key === 'string' ? params.key : ''
    if (method === 'session.resume') return { session_id: params.session_id, stored_session_id: 'stored-e2e', revision: 1, execution_generation: 1, messages: [] } as T
    if (method === 'model.options') {
      if (params.refresh === true) return { providers: inventoryRows.map(p => ({ ...p, authenticated: true })), model: 'm1', provider: 'custom:lab' } as T
      return { providers: inventoryRows, model: 'm1', provider: 'custom:lab' } as T
    }
    if (method === 'model.save_key') {
      const slug = String(params.slug)
      return { provider: { ...inventoryRows.find(p => p.slug === slug), authenticated: true } } as T
    }
    if (method === 'model.disconnect') return { slug: params.slug, name: 'Anthropic', disconnected: true } as T
    if (method === 'config.get') {
      if (key === 'custom_providers') return { value: config.custom_providers } as T
      if (key === 'fallback_providers') return { value: config.fallback_providers } as T
      if (key === 'full') return { config: { model: { provider: 'custom:lab', default: 'm1' } } } as T
      return {} as T
    }
    if (method === 'config.set') {
      if (key === 'custom_providers') { config.custom_providers = params.value; return { key, value: params.value } as T }
      if (key === 'fallback_providers') { config.fallback_providers = params.value; return { key, value: params.value } as T }
      if (key === 'model.default') return { key, value: params.value } as T
      if (key === 'model.provider') return { key, value: params.value } as T
      throw new Error(`unknown config key: ${key}`)
    }
    if (method === 'profiles.configure') {
      config.model = { provider: params.provider, default: params.model }
      return { ok: true, applied: { model: true } } as T
    }
    if (method === 'reload.mcp') {
      if (params.confirm !== true) return { status: 'confirm_required', message: 'Reloading MCP refreshes every chat of this profile.' } as T
      return { status: 'reloaded', message: 'MCP servers reconciled (added: lab)', session: 'applied', unavailable: [], session_servers: ['lab'] } as T
    }
    throw new Error(`unexpected ${method}`)
  },
}

// ── Unit-level behavior on the fake gateway ─────────────────────────────────
{
  const listed = await (await import('../src/providers.js')).inventory(fakeGateway as never)
  t('inventory passthrough normalizes providers', listed.providers.length === 2 && listed.providers[1].isDefault && listed.providers[1].modelCount === 2 && listed.model === 'm1', JSON.stringify(listed).slice(0, 200))
  const refreshed = await (await import('../src/providers.js')).inventory(fakeGateway as never, { refresh: true })
  t('inventory refresh asks the gateway to re-probe', refreshed.providers.every(p => p.authenticated) && calls.at(-1)?.params.refresh === true)

  await (await import('../src/providers.js')).saveProviderKey(fakeGateway as never, 'anthropic', 'sk-secret')
  const saved = calls.at(-1)!
  t('save key passes slug+api_key to model.save_key', saved.method === 'model.save_key' && saved.params.slug === 'anthropic' && saved.params.api_key === 'sk-secret')
  t('saved key is never written into the bridge config store', eq(config.custom_providers, [{ name: 'lab', base_url: 'https://lab.example/v1', key_env: 'LAB_KEY' }]))

  const added = await (await import('../src/providers.js')).upsertCustomProvider(fakeGateway as never, { name: 'new', base_url: 'https://new.example/v1', key_env: 'NEW_KEY' })
  t('custom endpoint add writes config.set custom_providers', added.length === 2 && added[1].name === 'new' && calls.at(-1)?.method === 'config.set' && calls.at(-1)?.params.key === 'custom_providers', JSON.stringify(added))
  const renamed = await (await import('../src/providers.js')).upsertCustomProvider(fakeGateway as never, { name: 'renamed', base_url: 'https://new.example/v1' }, 'new')
  t('custom endpoint rename replaces in place', renamed.length === 2 && renamed.some(p => p.name === 'renamed') && !renamed.some(p => p.name === 'new'), JSON.stringify(renamed))
  const removed = await (await import('../src/providers.js')).removeCustomProvider(fakeGateway as never, 'renamed')
  t('custom endpoint remove writes the list without it', removed.length === 1 && removed[0].name === 'lab', JSON.stringify(removed))

  const chain = await (await import('../src/providers.js')).writeFallbackProviders(fakeGateway as never, [{ provider: 'openai', model: 'gpt-x' }, { provider: 'custom:lab', model: 'm1', key_env: 'LAB_KEY' }])
  t('fallback chain write preserves order and key_env', chain.length === 2 && chain[0].provider === 'openai' && chain[1].key_env === 'LAB_KEY' && calls.at(-1)?.params.key === 'fallback_providers')
  let invalid = ''
  try { await (await import('../src/providers.js')).writeFallbackProviders(fakeGateway as never, [{ provider: 'x' }]) } catch (e) { invalid = (e as Error).message }
  t('fallback write rejects a missing model', /needs a model/.test(invalid), invalid)

  const def = await setDefaultModel(fakeGateway as never, { model: 'm2', provider: 'custom:lab' })
  const defCalls = calls.slice(-2).map(c => `${c.method}:${c.params.key}=${c.params.value}`)
  t('default model: config.set model.default then model.provider', def.scope === 'profile' && defCalls[0] === 'config.set:model.default=m2' && defCalls[1] === 'config.set:model.provider=custom:lab', defCalls.join(' | '))

  const oldGateway = {
    async rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
      calls.push({ method, params })
      if (method === 'config.set') throw new Error('unknown config key: model.default')
      if (method === 'profiles.configure') { config.model = { provider: params.provider, default: params.model }; return { ok: true, applied: { model: true } } as T }
      throw new Error(`unexpected ${method}`)
    },
  }
  const legacy = await setDefaultModel(oldGateway as never, { model: 'm3', provider: 'p' })
  t('default model: older gateway falls back to profiles.configure', legacy.via === 'profiles.configure' && eq(config.model, { provider: 'p', default: 'm3' }), JSON.stringify(legacy))
}

// ── refreshRuntime semantics ────────────────────────────────────────────────
{
  const rpcCalls: Record<string, unknown>[] = []
  const rpc = async (method: string, params: Record<string, unknown>) => {
    rpcCalls.push(params)
    if (method !== 'reload.mcp') throw new Error(method)
    return params.confirm === true
      ? { status: 'reloaded', message: 'MCP servers reconciled (added: lab)', session: 'applied', unavailable: ['webflow'], session_servers: ['lab'] }
      : { status: 'confirm_required', message: 'Reloading MCP refreshes every chat of this profile.' }
  }
  const asked = await refreshRuntime(rpc as never, 's1', { mode: 'mcp', storedSessionId: 's1' })
  t('mcp without consent surfaces consent and changes nothing', asked.ok === false && asked.consentRequired && asked.mcp?.status === 'confirm_required' && rpcCalls.length === 1)
  const done = await refreshRuntime(rpc as never, 's1', { mode: 'mcp', storedSessionId: 's1', confirm: true })
  t('mcp with consent reloads and surfaces unavailable servers', done.ok && done.mcp?.status === 'reloaded' && done.mcp.session === 'applied' && done.warnings.some(w => w.includes('webflow')), JSON.stringify(done))
  t('summary carries the cache-cost warning', done.summary.includes('costs one cache-breaking turn') && done.cost === 'costs one cache-breaking turn')

  // `both` must not run the prompt half before consent.
  let execCalled = false
  const both = await refreshRuntime(rpc as never, 's1', {
    mode: 'both', storedSessionId: 's1',
    exec: ((_f: string, _a: string[], _o: unknown, cb: (e: Error | null, out: string, err: string) => void) => { execCalled = true; cb(null, '{"epoch":1,"sessions":1}', '') }) as never,
  })
  t('both waits for consent before touching the prompt', both.consentRequired && !execCalled)
}
{
  const argsSeen: string[] = []
  const exec = ((_file: string, args: string[], _opts: unknown, cb: (e: Error | null, out: string, err: string) => void) => {
    argsSeen.push(...args)
    cb(null, '{"epoch": 3, "session_id": "stored-1", "sessions": 1}', '')
  }) as never
  const done = await refreshRuntime(async () => ({ status: 'reloaded' }) as never, 'runtime-1', {
    mode: 'both', profile: 'work', storedSessionId: 'stored-1', confirm: true, exec,
  })
  t('prompt refresh shells hermes sessions refresh-prompts for the stored id', done.ok && done.prompt?.epoch === 3 && done.prompt.sessionId === 'stored-1', JSON.stringify(done.prompt))
  t('prompt refresh targets the profile with -p and the stored session', eq(argsSeen, ['-p', 'work', 'sessions', 'refresh-prompts', '--session', 'stored-1', '--json']), JSON.stringify(argsSeen))

  const defaultProfile = await refreshRuntime(async () => ({ status: 'reloaded' }) as never, 'runtime-1', {
    mode: 'prompt', storedSessionId: 'stored-2',
    exec: ((_f: string, args: string[], _o: unknown, cb: (e: Error | null, out: string, err: string) => void) => { argsSeen.length = 0; argsSeen.push(...args); cb(null, '{"epoch":1,"sessions":0}', '') }) as never,
  })
  t('default profile needs no -p', defaultProfile.ok && eq(argsSeen, ['sessions', 'refresh-prompts', '--session', 'stored-2', '--json']), JSON.stringify(argsSeen))

  let failure = ''
  try {
    await refreshRuntime(async () => ({ status: 'reloaded' }) as never, 's', {
      mode: 'prompt', storedSessionId: 'nope',
      exec: ((_f: string, _a: string[], _o: unknown, cb: (e: Error | null, out: string, err: string) => void) => cb(Object.assign(new Error('exit 1'), { code: 1 }), '', 'No session matches nope.')) as never,
    })
  } catch (e) { failure = (e as Error).message }
  t('refresh-prompts failure is surfaced honestly', /No session matches nope/.test(failure), failure)
}

// ── End-to-end over the bridge HTTP API with a fake `hermes` on PATH ────────
{
  const binDir = mkdtempSync(path.join(tmpdir(), 'frange-hermes-bin-'))
  const script = path.join(binDir, 'refresh-stub.mjs')
  writeFileSync(script, `import { writeFileSync } from 'node:fs'\nwriteFileSync(process.env.STUB_LOG, JSON.stringify(process.argv.slice(2)))\nconsole.log(JSON.stringify({epoch: 11, session_id: 'stored-e2e', sessions: 1}))\n`)
  const logFile = path.join(binDir, 'args.json')
  const isWin = process.platform === 'win32'
  const executable = path.join(binDir, isWin ? 'hermes.cmd' : 'hermes')
  if (isWin) {
    writeFileSync(executable, `@echo off\r\nnode "${script.replace(/\\/g, '\\')}" %*\r\n`)
  } else {
    writeFileSync(executable, `#!/bin/sh\nnode "${script}" "$@"\n`)
    chmodSync(executable, 0o755)
  }
  const oldPath = process.env.PATH
  const oldLog = process.env.STUB_LOG
  process.env.PATH = `${binDir}${path.delimiter}${oldPath ?? ''}`
  process.env.STUB_LOG = logFile
  try {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'frange-providers-e2e-'))
    const token = 'providers-test-token'
    const gateway = new (await import('../src/hermes.js')).HermesGateway()
    gateway.rpc = fakeGateway.rpc as never
    const { server, core } = startServer(
      { port: 0, token, host: '127.0.0.1', dataDir },
      { core: new (await import('../src/core.js')).BridgeCore(dataDir, gateway), startGateway: false },
    )
    // Provider routes call core.gateway.rpc; thread routes resolve the profile
    // gateway, which is the same fake here. No socket is ever opened.
    ;(core.threads as unknown as { gatewayForProfile: (profile?: string) => typeof fakeGateway }).gatewayForProfile = () => fakeGateway
    await new Promise<void>(resolve => server.once('listening', resolve))
    const port = (server.address() as { port: number }).port
    const api = async (p: string, method = 'GET', body?: unknown) => {
      const res = await fetch(`http://127.0.0.1:${port}${p}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return { status: res.status, json: await res.json() as any }
    }
    const noAuth = await fetch(`http://127.0.0.1:${port}/api/providers`)
    const inv = await api('/api/providers?refresh=1')
    t('GET /api/providers requires auth and returns the inventory', noAuth.status === 401 && inv.status === 200 && inv.json.providers.length === 2 && inv.json.providers[1].isDefault, JSON.stringify(inv.json).slice(0, 200))

    const saved = await api('/api/providers/save-key', 'POST', { slug: 'anthropic', apiKey: 'sk-not-logged' })
    t('POST /api/providers/save-key returns the refreshed provider', saved.status === 200 && saved.json.provider.authenticated === true, JSON.stringify(saved.json).slice(0, 200))
    const savedCall = calls.filter(c => c.method === 'model.save_key').at(-1)!
    t('the key only exists in the model.save_key param', savedCall.params.api_key === 'sk-not-logged' && !JSON.stringify(config).includes('sk-not-logged'))

    const custom = await api('/api/providers/custom', 'POST', { name: 'e2e', base_url: 'https://e2e.example/v1', key_env: 'E2E_KEY' })
    t('POST /api/providers/custom adds an endpoint', custom.status === 200 && custom.json.providers.some((p: { name: string }) => p.name === 'e2e'), JSON.stringify(custom.json).slice(0, 200))
    const customList = await api('/api/providers/custom')
    t('GET /api/providers/custom reads it back', customList.json.providers.some((p: { name: string }) => p.name === 'e2e'))

    const fallback = await api('/api/providers/fallback', 'POST', { providers: [{ provider: 'a', model: 'm1' }, { provider: 'b', model: 'm2', key_env: 'B_KEY' }] })
    t('POST /api/providers/fallback writes the ordered chain', fallback.status === 200 && fallback.json.providers[0].provider === 'a' && fallback.json.providers[1].key_env === 'B_KEY', JSON.stringify(fallback.json))
    const badFallback = await api('/api/providers/fallback', 'POST', { providers: [{ provider: 'a' }] })
    t('fallback validation fails honestly', badFallback.status === 400 && /needs a model/.test(badFallback.json.error), JSON.stringify(badFallback.json))

    const def = await api('/api/providers/default', 'POST', { model: 'm2', provider: 'custom:lab' })
    t('POST /api/providers/default sets the profile default', def.status === 200 && def.json.model === 'm2' && def.json.provider === 'custom:lab', JSON.stringify(def.json))

    // Seed a thread record (the fake gateway does not mint sessions); refresh-runtime
    // only needs the registry mapping and the fake gateway's RPC surface.
    const threadId = 'thread-e2e'
    core.registry.put({ threadId, sessionId: 'runtime-e2e', createdAt: Date.now() })
    const mcpAsk = await api(`/api/threads/${threadId}/refresh-runtime`, 'POST', { mode: 'both' })
    t('refresh-runtime surfaces MCP consent and does nothing else', mcpAsk.status === 200 && mcpAsk.json.consentRequired === true && mcpAsk.json.ok === false && !mcpAsk.json.prompt, JSON.stringify(mcpAsk.json).slice(0, 300))
    const mcpDone = await api(`/api/threads/${threadId}/refresh-runtime`, 'POST', { mode: 'both', confirm: true })
    t('refresh-runtime both reloads MCP and refreshes prompts', mcpDone.status === 200 && mcpDone.json.ok === true && mcpDone.json.mcp?.status === 'reloaded' && mcpDone.json.prompt?.epoch === 11, JSON.stringify(mcpDone.json).slice(0, 400))
    t('refresh-runtime summary warns about the cache cost', String(mcpDone.json.summary).includes('costs one cache-breaking turn'))
    const argv = JSON.parse(readFileSync(logFile, 'utf8')) as string[]
    t('refresh-prompts was invoked for the stored session', argv.join(' ').includes('sessions refresh-prompts --session') && argv.join(' ').includes('stored-e2e'), JSON.stringify(argv))
    const badMode = await api(`/api/threads/${threadId}/refresh-runtime`, 'POST', { mode: 'nope' })
    t('refresh-runtime rejects an unknown mode', badMode.status === 400 && /mode must be/.test(badMode.json.error), JSON.stringify(badMode.json))
    server.close()
  } finally {
    process.env.PATH = oldPath
    if (oldLog === undefined) delete process.env.STUB_LOG
    else process.env.STUB_LOG = oldLog
  }
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)