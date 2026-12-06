/**
 * A client for the Agent Client Protocol (ACP, agentclientprotocol.com): JSON-RPC 2.0, one message per line, over the
 * stdin/stdout of an agent process (OpenCode, Devin, Cursor, Claude via its ACP adapter, Codex, Gemini...).
 *
 * The agent does the work in its own process with its own login, tools and sandbox. This side starts it, opens
 * sessions, sends prompts, relays its streamed updates, answers its permission questions and cancels turns.
 * Interfrange declares no filesystem or terminal capability, so every agent uses its own.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { delimiter, extname, join } from 'node:path'

export type Json = Record<string, unknown>

export interface AcpCommand {
  command: string
  args?: string[]
  env?: Record<string, string>
}

export interface AcpHandlers {
  /** A `session/update` notification: message and thought chunks, tool calls, plans, mode changes. */
  onUpdate(sessionId: string, update: Json): void
  /** The agent wants permission for a tool call. Resolve with the chosen option id, or null when cancelled. */
  onPermission(sessionId: string, request: Json): Promise<string | null>
  onExit(code: number | null, stderr: string): void
}

interface Pending {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer?: NodeJS.Timeout
}

const PATHEXT = (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)

/** Where a command lives on PATH (Windows: honouring PATHEXT), or null. */
export function resolveCommand(command: string): string | null {
  const isFile = (p: string) => existsSync(p) && statSync(p).isFile()
  // On Windows an extensionless file (a shell-script shim) cannot be started, so only PATHEXT names count.
  const names = process.platform === 'win32' && !extname(command) ? PATHEXT.map(e => command + e.toLowerCase()) : [command]
  if (/[\\/]/.test(command)) return names.find(isFile) ?? null
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const name of names) {
      const full = join(dir, name)
      if (isFile(full)) return full
    }
  }
  return null
}

/** cmd.exe quoting for a batch shim's arguments. Our own catalogue or the user's agents.json supplies them. */
const quoteForCmd = (arg: string) => (/^[\w@%+=:,./\\-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`)

function launch(cmd: AcpCommand): ChildProcessWithoutNullStreams {
  const resolved = resolveCommand(cmd.command)
  if (!resolved) throw new Error(`"${cmd.command}" was not found on PATH`)
  const env = { ...process.env, ...(cmd.env ?? {}) }
  const args = cmd.args ?? []
  // Node refuses to start .cmd/.bat files directly; run them through cmd.exe.
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(resolved)) {
    const line = [`"${resolved}"`, ...args.map(quoteForCmd)].join(' ')
    return spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { env, windowsVerbatimArguments: true, windowsHide: true })
  }
  return spawn(resolved, args, { env, windowsHide: true })
}

export class AcpConnection {
  private readonly proc: ChildProcessWithoutNullStreams
  private buffer = ''
  private stderr = ''
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private closed = false

  agentInfo: Json | null = null
  capabilities: Json = {}
  authMethods: Json[] = []
  protocolVersion = 0

  private constructor(cmd: AcpCommand, private readonly handlers: AcpHandlers) {
    this.proc = launch(cmd)
    this.proc.stdout.setEncoding('utf8')
    this.proc.stdout.on('data', chunk => this.onData(String(chunk)))
    this.proc.stderr.setEncoding('utf8')
    this.proc.stderr.on('data', chunk => { this.stderr = (this.stderr + chunk).slice(-4000) })
    this.proc.on('error', e => this.fail(e))
    this.proc.on('exit', code => this.fail(new Error(`the agent exited (code ${code})${this.stderr ? `: ${this.stderr.trim().split('\n').slice(-3).join(' | ')}` : ''}`), code))
  }

  /** Start the process and negotiate the protocol. */
  static async start(cmd: AcpCommand, handlers: AcpHandlers, timeoutMs = 60_000): Promise<AcpConnection> {
    const conn = new AcpConnection(cmd, handlers)
    const init = await conn.request<Json>('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'frange', title: 'Interfrange', version: '1.0.0' },
    }, timeoutMs).catch(e => { conn.close(); throw e })
    conn.protocolVersion = Number(init.protocolVersion ?? 1)
    conn.agentInfo = (init.agentInfo as Json | undefined) ?? null
    conn.capabilities = (init.agentCapabilities as Json | undefined) ?? {}
    conn.authMethods = Array.isArray(init.authMethods) ? (init.authMethods as Json[]) : []
    return conn
  }

  get alive(): boolean {
    return !this.closed
  }

  request<T = unknown>(method: string, params: Json, timeoutMs?: number): Promise<T> {
    if (this.closed) return Promise.reject(new Error('the agent is not running'))
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = { method, resolve: resolve as (v: unknown) => void, reject }
      if (timeoutMs) entry.timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out`)) }, timeoutMs)
      this.pending.set(id, entry)
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params: Json) {
    if (!this.closed) this.write({ jsonrpc: '2.0', method, params })
  }

  close() {
    if (this.closed) return
    this.closed = true
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer)
      entry.reject(new Error('the agent was stopped'))
    }
    this.pending.clear()
    try { this.proc.stdin.end() } catch { /* already gone */ }
    // Ask nicely first; some CLIs ignore a closed stdin.
    setTimeout(() => { try { this.proc.kill() } catch { /* already gone */ } }, 1500).unref()
  }

  private write(message: Json) {
    try {
      this.proc.stdin.write(JSON.stringify(message) + '\n')
    } catch (e) {
      this.fail(e as Error)
    }
  }

  private onData(chunk: string) {
    this.buffer += chunk
    let at: number
    while ((at = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, at).trim()
      this.buffer = this.buffer.slice(at + 1)
      if (!line) continue
      let message: Json
      try { message = JSON.parse(line) as Json } catch { continue } // agents may print a banner before the protocol starts
      this.dispatch(message)
    }
  }

  private dispatch(message: Json) {
    const id = message.id as number | string | undefined
    const method = message.method as string | undefined
    if (method && id !== undefined) return void this.onAgentRequest(id, method, (message.params ?? {}) as Json)
    if (method) return this.onNotification(method, (message.params ?? {}) as Json)
    if (typeof id === 'number') {
      const entry = this.pending.get(id)
      if (!entry) return
      this.pending.delete(id)
      if (entry.timer) clearTimeout(entry.timer)
      if (message.error) {
        const err = message.error as Json
        const failure = new Error(String(err.message ?? `${entry.method} failed`)) as Error & { code?: unknown; data?: unknown }
        failure.code = err.code
        failure.data = err.data
        entry.reject(failure)
      } else {
        entry.resolve(message.result)
      }
    }
  }

  private onNotification(method: string, params: Json) {
    if (method !== 'session/update') return
    const sessionId = String(params.sessionId ?? '')
    const update = (params.update ?? {}) as Json
    try { this.handlers.onUpdate(sessionId, update) } catch (e) { console.error('[acp update error]', e) }
  }

  private async onAgentRequest(id: number | string, method: string, params: Json) {
    const reply = (result: Json) => this.write({ jsonrpc: '2.0', id, result })
    const refuse = (code: number, text: string) => this.write({ jsonrpc: '2.0', id, error: { code, message: text } })
    if (method === 'session/request_permission') {
      try {
        const optionId = await this.handlers.onPermission(String(params.sessionId ?? ''), params)
        reply({ outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } })
      } catch {
        reply({ outcome: { outcome: 'cancelled' } })
      }
      return
    }
    // No filesystem or terminal capability was offered, so anything else is unsupported.
    refuse(-32601, `Method not found: ${method}`)
  }

  private fail(error: Error, code: number | null = null) {
    if (this.closed) return
    this.closed = true
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer)
      entry.reject(error)
    }
    this.pending.clear()
    this.handlers.onExit(code, this.stderr)
  }
}
