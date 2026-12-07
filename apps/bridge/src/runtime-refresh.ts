/**
 * Refresh-chat runtime: make a conversation pick up new MCP servers and/or a
 * rebuilt system prompt after the profile's config, SOUL.md, skills or context
 * files changed.
 *
 * - `mcp` calls the gateway's consent-gated `reload.mcp`. Without `confirm` the
 *   gateway answers `confirm_required`; the caller decides and retries with
 *   `confirm: true` (and optionally `always: true` to persist the opt-out).
 * - `prompt` runs `hermes sessions refresh-prompts --session <stored id>` on the
 *   host. That is a request in the profile's state.db; the next turn rebuilds
 *   the stored system prompt once. It is an explicit, visible operation here
 *   because it bypasses the bridge's websocket API.
 *
 * Both cost a prompt-cache break: MCP reload changes the tool surface; a prompt
 * refresh rebuilds the system prompt. One cache-breaking turn per session.
 */
import { execFile } from 'node:child_process'
import { extname } from 'node:path'
import { resolveCommand } from './acp.js'

export type RefreshMode = 'mcp' | 'prompt' | 'both'

export interface RefreshExecOptions {
  timeout: number
  windowsHide: boolean
  env: NodeJS.ProcessEnv
  windowsVerbatimArguments?: boolean
}

export interface RefreshOptions {
  mode: RefreshMode
  /** Profile home the CLI must act on (`-p <profile>`); default = launch home. */
  profile?: string
  /** The stored session id (the durable one, not the runtime's session_id). */
  storedSessionId: string
  /** Explicit user consent for the MCP reload (gateway refuses without it). */
  confirm?: boolean
  /** Persist the MCP reload opt-out (`always` in reload.mcp). */
  always?: boolean
  /** Injectable for tests. */
  exec?: (file: string, args: string[], opts: RefreshExecOptions, cb: (err: Error | null, stdout: string, stderr: string) => void) => void
}

export interface PromptRefresh {
  requested: boolean
  sessions: number | null
  sessionId: string | null
  epoch: number | null
  output: string
}

export interface RuntimeRefreshResult {
  mode: RefreshMode
  /** False while any required consent is still outstanding. */
  ok: boolean
  /** True when a UI must ask the user before retrying (MCP consent). */
  consentRequired: boolean
  warnings: string[]
  mcp?: {
    status: string
    message: string
    session: string | null
    unavailable: string[]
    sessionServers: string[]
    loadedRev: string | null
    turnIsolation: boolean
    raw: Record<string, unknown>
  }
  prompt?: PromptRefresh
  /** Human summary of the cache cost for the caller's UI. */
  cost: string
  summary: string
}

export const CACHE_COST = 'costs one cache-breaking turn'

/** The `hermes` executable on PATH (the same resolution attach/terminal use),
 *  or the explicit env override for a packaged install. */
export function hermesExecutable(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.HERMES_COMPANION_HERMES?.trim()
  if (explicit) return explicit
  return resolveCommand('hermes')
}

/** `-p` before the subcommand, exactly like attachGateway. */
export function hermesArgs(profile: string | undefined, command: string[]): string[] {
  return profile && profile !== 'default' ? ['-p', profile, ...command] : command
}

function runHermes(args: string[], exec?: RefreshOptions['exec']): Promise<{ code: number; output: string }> {
  const execImpl = exec ?? (execFile as unknown as NonNullable<RefreshOptions['exec']>)
  const file = hermesExecutable()
  if (!file) return Promise.reject(new Error('hermes executable not found on PATH (set HERMES_COMPANION_HERMES to its full path)'))
  const isCmdShim = process.platform === 'win32' && /\.(cmd|bat)$/i.test(extname(file))
  const command = isCmdShim ? (process.env.ComSpec ?? 'cmd.exe') : file
  const argv = isCmdShim ? ['/d', '/s', '/c', `"${[file, ...args].map(a => /\s/.test(a) ? `"${a.replace(/"/g, '""')}"` : a).join(' ')}"`] : args
  const opts: RefreshExecOptions = { timeout: 60_000, windowsHide: true, env: process.env, ...(isCmdShim ? { windowsVerbatimArguments: true } : {}) }
  return new Promise((resolve, reject) => {
    execImpl(command, argv, opts, (err, stdout, stderr) => {
      const output = [stdout, stderr].filter(Boolean).join('\n').trim()
      if (!err) return resolve({ code: 0, output })
      const errno = err as NodeJS.ErrnoException
      if (typeof errno.code === 'string') {
        return reject(new Error(`hermes sessions refresh-prompts failed: ${err.message}`))
      }
      resolve({ code: typeof errno.code === 'number' ? errno.code : 1, output })
    })
  })
}

/** Parse `hermes sessions refresh-prompts --json`. */
export function parsePromptRefresh(output: string, fallbackSessionId: string): PromptRefresh {
  const line = output.split('\n').map(l => l.trim()).filter(Boolean).reverse().find(l => l.startsWith('{'))
  if (line) {
    try {
      const data = JSON.parse(line) as Record<string, unknown>
      return {
        requested: true,
        sessions: typeof data.sessions === 'number' ? data.sessions : null,
        sessionId: typeof data.session_id === 'string' ? data.session_id : fallbackSessionId,
        epoch: typeof data.epoch === 'number' ? data.epoch : null,
        output,
      }
    } catch { /* fall through to the human output */ }
  }
  return { requested: true, sessions: null, sessionId: fallbackSessionId, epoch: null, output }
}

export async function refreshPrompt(storedSessionId: string, profile?: string, exec?: RefreshOptions['exec']): Promise<PromptRefresh> {
  const args = hermesArgs(profile, ['sessions', 'refresh-prompts', '--session', storedSessionId, '--json'])
  const result = await runHermes(args, exec)
  if (result.code !== 0) {
    const detail = result.output.split('\n').slice(0, 6).join(' ').trim()
    throw new Error(detail ? `refresh-prompts failed: ${detail}` : `refresh-prompts exited with code ${result.code}`)
  }
  return parsePromptRefresh(result.output, storedSessionId)
}

/** The gateway's consent-gated reload.mcp, normalised. */
export async function reloadMcp(rpc: (method: string, params: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>, sessionId: string | undefined, opts: { confirm?: boolean; always?: boolean } = {}): Promise<NonNullable<RuntimeRefreshResult['mcp']>> {
  const params: Record<string, unknown> = {}
  if (sessionId) params.session_id = sessionId
  if (opts.confirm) params.confirm = true
  if (opts.always) params.always = true
  const raw = await rpc('reload.mcp', params, 120_000) as Record<string, unknown>
  return {
    status: typeof raw.status === 'string' ? raw.status : 'unknown',
    message: typeof raw.message === 'string' ? raw.message : '',
    session: typeof raw.session === 'string' ? raw.session : null,
    unavailable: Array.isArray(raw.unavailable) ? raw.unavailable.filter((x): x is string => typeof x === 'string') : [],
    sessionServers: Array.isArray(raw.session_servers) ? raw.session_servers.filter((x): x is string => typeof x === 'string') : [],
    loadedRev: typeof raw.loaded_rev === 'string' ? raw.loaded_rev : null,
    turnIsolation: raw.turn_isolation === true,
    raw,
  }
}

export function normalizeMode(value: unknown): RefreshMode {
  if (value === 'mcp' || value === 'prompt' || value === 'both') return value
  throw Object.assign(new Error("mode must be 'mcp', 'prompt' or 'both'"), { status: 400 })
}

export async function refreshRuntime(
  rpc: (method: string, params: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>,
  sessionId: string | undefined,
  opts: RefreshOptions,
): Promise<RuntimeRefreshResult> {
  const warnings: string[] = []
  let mcp: RuntimeRefreshResult['mcp']
  let prompt: PromptRefresh | undefined

  if (opts.mode === 'mcp' || opts.mode === 'both') {
    mcp = await reloadMcp(rpc, sessionId, { confirm: opts.confirm, always: opts.always })
    if (mcp.status === 'confirm_required') {
      // Do not perform the prompt half of a `both` request yet: the caller has
      // not consented to the half that needs it. Retrying is one call.
      return {
        mode: opts.mode,
        ok: false,
        consentRequired: true,
        warnings: [mcp.message || 'Reloading MCP refreshes every chat of this profile.'],
        mcp,
        cost: CACHE_COST,
        summary: 'MCP reload needs your confirmation. Nothing was changed.',
      }
    }
    if (mcp.unavailable.length) warnings.push(`MCP servers did not connect: ${mcp.unavailable.join(', ')}`)
    if (mcp.session === 'busy') warnings.push('This chat is busy: its new tools apply after the turn finishes and reload runs again, or when the chat is reopened.')
  }

  if (opts.mode === 'prompt' || opts.mode === 'both') {
    prompt = await refreshPrompt(opts.storedSessionId, opts.profile, opts.exec)
  }

  const parts: string[] = []
  if (mcp) parts.push(mcp.message || 'MCP servers reconciled')
  if (prompt) parts.push('System prompt will rebuild on the next turn')
  parts.push(CACHE_COST)
  return {
    mode: opts.mode,
    ok: true,
    consentRequired: false,
    warnings,
    ...(mcp ? { mcp } : {}),
    ...(prompt ? { prompt } : {}),
    cost: CACHE_COST,
    summary: parts.join(' · '),
  }
}