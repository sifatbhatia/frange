/**
 * Coding-agent CLIs the bridge can drive over ACP: which ones exist, which projects they may work in, and a host
 * that keeps one running process per agent and routes its streamed updates to the run that is listening.
 *
 * Security: the API can only pick an agent id and a project NAME from this catalogue. Commands and folders come from
 * the built-in table or from ~/.hermes-companion/agents.json, which you edit on this PC. Nothing a phone sends can
 * start an arbitrary program or point an agent at an arbitrary folder.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { AcpConnection, resolveCommand, type AcpCommand, type Json } from './acp.js'

export interface AgentDef extends AcpCommand {
  id: string
  name: string
  /** A program that must exist for this agent to work (the adapters below drive a CLI you already installed). */
  requires?: string
  /** Run `<command> --version` to tell a real install from a stub that only prints "not found". */
  probe?: boolean
  note?: string
  transport?: 'acp' | 'terminal'
}

export interface AgentInfo {
  id: string
  name: string
  available: boolean
  note: string | null
  source: 'builtin' | 'config'
  transport: 'acp' | 'terminal'
}

export interface Project {
  name: string
  path: string
}

/** Launch lines from the ACP registry (agentclientprotocol.com/get-started/registry); adapter versions are pinned. */
const BUILTIN: AgentDef[] = [
  { id: 'opencode', name: 'OpenCode', command: 'opencode', args: ['acp'] },
  { id: 'devin', name: 'Devin', command: 'devin', args: ['acp'] },
  { id: 'cursor', name: 'Cursor', command: 'cursor-agent', args: ['acp'] },
  { id: 'claude', name: 'Claude Code', command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp@0.114.0'], requires: 'claude', note: 'Uses your Claude Code login. The adapter downloads on first use.' },
  { id: 'codex', name: 'Codex', command: 'npx', args: ['-y', '@agentclientprotocol/codex-acp@2.12.1'], requires: 'codex', note: 'Uses your Codex login. The adapter downloads on first use.' },
  { id: 'agy', name: 'Antigravity', command: 'agy', args: ['acp'] },
  { id: 'copilot', name: 'GitHub Copilot', command: 'copilot', args: ['--acp'], probe: true },
  { id: 'goose', name: 'Goose', command: 'goose', args: ['acp'] },
  { id: 'freebuff', name: 'Freebuff', command: 'freebuff', transport: 'terminal', note: 'Opens the interactive Freebuff terminal using its existing login.' },
]

interface AgentsConfig {
  agents?: Partial<AgentDef>[]
  projects?: Project[]
}

const probed = new Map<string, { ok: boolean; at: number }>()

/** True when the command runs and does not say it is missing (VS Code ships a copilot stub that does). */
function probeWorks(command: string): boolean {
  const cached = probed.get(command)
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.ok
  const path = resolveCommand(command)
  let ok = false
  if (path) {
    const out = spawnSync(path, ['--version'], { timeout: 5000, encoding: 'utf8', windowsHide: true, shell: /.(cmd|bat)$/i.test(path) })
    ok = out.status === 0 && !/not found|not installed/i.test(`${out.stdout}${out.stderr}`)
  }
  probed.set(command, { ok, at: Date.now() })
  return ok
}

export class AgentCatalog {
  readonly scratch: string

  constructor(private readonly dataDir: string) {
    this.scratch = join(dataDir, 'workspace')
  }

  /** Read on every call: it is tiny, and editing the file should not need a restart. */
  private config(): AgentsConfig {
    const file = join(this.dataDir, 'agents.json')
    if (!existsSync(file)) return {}
    try { return JSON.parse(readFileSync(file, 'utf8')) as AgentsConfig } catch { return {} }
  }

  defs(): (AgentDef & { source: 'builtin' | 'config' })[] {
    const byId = new Map<string, AgentDef & { source: 'builtin' | 'config' }>(BUILTIN.map(d => [d.id, { ...d, source: 'builtin' as const }]))
    for (const c of this.config().agents ?? []) {
      if (!c.id || !c.command || !/^[a-z0-9][a-z0-9_-]{0,40}$/.test(c.id)) continue
      byId.set(c.id, { id: c.id, name: c.name ?? c.id, command: c.command, args: c.args ?? [], env: c.env, requires: c.requires, note: c.note, transport: c.transport === 'terminal' ? 'terminal' : 'acp', source: 'config' })
    }
    return [...byId.values()]
  }

  get(id: string): AgentDef | undefined {
    return this.defs().find(d => d.id === id)
  }

  private listed: { at: number; agents: AgentInfo[] } | null = null

  /** Which agents are installed. Probing PATH for each one costs ~0.4 s synchronously, so keep it for 5 minutes. */
  list(): AgentInfo[] {
    if (this.listed && Date.now() - this.listed.at < 5 * 60_000) return this.listed.agents
    const agents = this.defs().map(d => {
      const needs = [d.requires ?? d.command, ...(d.command === 'npx' ? ['npx'] : [])]
      const present = needs.every(n => resolveCommand(n) !== null) && (!d.probe || probeWorks(d.command))
      return { id: d.id, name: d.name, available: present, note: d.note ?? null, source: d.source, transport: d.transport ?? 'acp' }
    })
    this.listed = { at: Date.now(), agents }
    return agents
  }

  projects(): Project[] {
    const configured = (this.config().projects ?? []).filter(p => p?.name && p.path && existsSync(p.path) && statSync(p.path).isDirectory())
    return [{ name: 'Scratch', path: this.scratch }, ...configured]
  }

  /** A project name to its folder. No name means the scratch folder; an unknown name is an error. */
  resolveCwd(name?: string): string {
    const project = name ? this.projects().find(p => p.name === name) : this.projects()[0]
    if (!project) throw new Error(`unknown project "${name}"`)
    mkdirSync(project.path, { recursive: true })
    return project.path
  }
}

/** What listens to one agent session while a prompt runs. */
export interface RunSink {
  update(update: Json): void
  permission(request: Json): Promise<string | null>
  exit(message: string): void
}

interface PendingPermission {
  options: Json[]
  resolve: (optionId: string | null) => void
}

const keyOf = (agentId: string, sessionId: string) => `${agentId}\u0000${sessionId}`

/** A select-style config option or the unstable `models` block, reduced to value/name pairs. */
export interface AgentModelOptions {
  /** configId of the model configOption, when the choice goes through session/set_config_option. */
  configId?: string
  current?: string
  options: { value: string; name: string }[]
}

/** The configOption that selects a model: category 'model', preferring the canonical id 'model'. */
function modelOption(configOptions: Json[] | undefined): Json | undefined {
  const ofCategory = (configOptions ?? []).filter(o => String(o?.category ?? '') === 'model')
  return ofCategory.find(o => String(o?.id ?? '') === 'model') ?? ofCategory[0]
}

export class AcpHost {
  private readonly connections = new Map<string, Promise<AcpConnection>>()
  private readonly sinks = new Map<string, RunSink>()
  /** Sessions already open on the current process of each agent. */
  private readonly open = new Set<string>()
  private readonly permissions = new Map<string, PendingPermission>()
  /** Latest configOptions/models each agent reported for a session (session/new, session/load, updates). */
  private readonly modelState = new Map<string, { configOptions?: Json[]; models?: Json }>()

  constructor(private readonly catalog: AgentCatalog) {}

  async connect(agentId: string): Promise<AcpConnection> {
    const existing = this.connections.get(agentId)
    if (existing) {
      const conn = await existing.catch(() => null)
      if (conn?.alive) return conn
    }
    const def = this.catalog.get(agentId)
    if (!def) throw new Error(`unknown agent "${agentId}"`)
    if (def.transport === 'terminal') throw new Error(`${def.name} runs in its terminal, not ACP.`)
    const started = AcpConnection.start(def, {
      onUpdate: (sessionId, update) => {
        if (update.sessionUpdate === 'config_option_update') this.noteModelState(agentId, sessionId, update)
        this.sinks.get(keyOf(agentId, sessionId))?.update(update)
      },
      onPermission: (sessionId, request) => this.sinks.get(keyOf(agentId, sessionId))?.permission(request) ?? Promise.resolve(null),
      onExit: (code, stderr) => {
        this.connections.delete(agentId)
        const message = `${def.name} stopped${code === null ? '' : ` (code ${code})`}${stderr.trim() ? `: ${stderr.trim().split('\n').slice(-2).join(' | ')}` : ''}`
        for (const [key, sink] of this.sinks) if (key.startsWith(`${agentId}\u0000`)) sink.exit(message)
        for (const key of [...this.open]) if (key.startsWith(`${agentId}\u0000`)) this.open.delete(key)
        for (const key of [...this.modelState.keys()]) if (key.startsWith(`${agentId}\u0000`)) this.modelState.delete(key)
      },
    })
    this.connections.set(agentId, started)
    started.catch(() => { if (this.connections.get(agentId) === started) this.connections.delete(agentId) })
    return started
  }

  /** The agent's live connection when one already runs — never spawns one. */
  async connected(agentId: string): Promise<AcpConnection | null> {
    const existing = this.connections.get(agentId)
    const conn = existing ? await existing.catch(() => null) : null
    return conn?.alive ? conn : null
  }

  /** The agent's session for a thread: still open, reloaded after a restart, or a fresh one. */
  async openSession(agentId: string, cwd: string, previous?: string): Promise<{ sessionId: string; fresh: boolean }> {
    const conn = await this.connect(agentId)
    if (previous && this.open.has(keyOf(agentId, previous))) return { sessionId: previous, fresh: false }
    if (previous && conn.capabilities.loadSession) {
      try {
        // Replayed history arrives as updates before any sink is registered, so it is dropped.
        const loaded = await conn.request<Json>('session/load', { sessionId: previous, cwd, mcpServers: [] }, 60_000)
        this.open.add(keyOf(agentId, previous))
        this.noteModelState(agentId, previous, loaded ?? {})
        return { sessionId: previous, fresh: false }
      } catch { /* the agent no longer has it: start over below */ }
    }
    try {
      const created = await conn.request<Json>('session/new', { cwd, mcpServers: [] }, 60_000)
      const sessionId = String(created.sessionId)
      this.noteModelState(agentId, sessionId, created)
      this.open.add(keyOf(agentId, sessionId))
      return { sessionId, fresh: true }
    } catch (e) {
      throw new Error(this.explain(agentId, conn, e as Error))
    }
  }

  async prompt(agentId: string, sessionId: string, text: string, sink: RunSink): Promise<string> {
    const conn = await this.connect(agentId)
    const key = keyOf(agentId, sessionId)
    this.sinks.set(key, sink)
    try {
      const result = await conn.request<Json>('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })
      return String(result.stopReason ?? 'end_turn')
    } catch (e) {
      throw new Error(this.explain(agentId, conn, e as Error))
    } finally {
      if (this.sinks.get(key) === sink) this.sinks.delete(key)
    }
  }

  async cancel(agentId: string, sessionId: string): Promise<void> {
    const conn = await this.connect(agentId).catch(() => null)
    conn?.notify('session/cancel', { sessionId })
    // A question the agent is waiting on dies with the turn.
    for (const [id, pending] of this.permissions) if (id.startsWith(`${keyOf(agentId, sessionId)}\u0001`)) { pending.resolve(null); this.permissions.delete(id) }
  }

  /** Park a permission question until the app answers it; the card carries `promptId`. */
  askPermission(agentId: string, sessionId: string, promptId: string, options: Json[]): Promise<string | null> {
    return new Promise(resolve => this.permissions.set(`${keyOf(agentId, sessionId)}\u0001${promptId}`, { options, resolve }))
  }

  /** Answer a parked question with the app's wording (once, always, deny). Returns false when nothing waits. */
  answer(agentId: string, sessionId: string, promptId: string, value: string): boolean {
    const id = `${keyOf(agentId, sessionId)}\u0001${promptId}`
    const pending = this.permissions.get(id)
    if (!pending) return false
    const kinds = value === 'deny' ? ['reject_once', 'reject_always'] : value === 'always' || value === 'session' ? ['allow_always', 'allow_once'] : ['allow_once', 'allow_always']
    const chosen = kinds.map(k => pending.options.find(o => o.kind === k)).find(Boolean)
    this.permissions.delete(id)
    pending.resolve(chosen ? String(chosen.optionId) : null)
    return true
  }

  private noteModelState(agentId: string, sessionId: string, payload: Json) {
    const key = keyOf(agentId, sessionId)
    const state = this.modelState.get(key) ?? {}
    if (Array.isArray(payload.configOptions)) state.configOptions = payload.configOptions as Json[]
    if (payload.models && typeof payload.models === 'object') state.models = payload.models as Json
    this.modelState.set(key, state)
  }

  /** True while a prompt is streaming on this session (its sink is registered). */
  isBusy(agentId: string, sessionId: string): boolean {
    return this.sinks.has(keyOf(agentId, sessionId))
  }

  /** The model choices an agent offers on a session, or null when it does not offer one. */
  modelOptions(agentId: string, sessionId: string): AgentModelOptions | null {
    const state = this.modelState.get(keyOf(agentId, sessionId))
    const config = modelOption(state?.configOptions)
    if (config && Array.isArray(config.options)) {
      const options = (config.options as Json[])
        .map(o => ({ value: String(o?.value ?? ''), name: String(o?.name ?? o?.value ?? '') }))
        .filter(o => o.value)
      if (options.length) {
        return { configId: String(config.id ?? 'model'), current: typeof config.currentValue === 'string' ? config.currentValue : undefined, options }
      }
    }
    const models = state?.models
    if (models && Array.isArray(models.availableModels)) {
      const options = (models.availableModels as Json[])
        .map(m => ({ value: String(m?.modelId ?? ''), name: String(m?.name ?? m?.modelId ?? '') }))
        .filter(o => o.value)
      if (options.length) {
        return { current: typeof models.currentModelId === 'string' ? models.currentModelId : undefined, options }
      }
    }
    return null
  }

  /** Change the session's model and return its display name; throws when the agent has no model choice. */
  async setModel(agentId: string, sessionId: string, value: string): Promise<string> {
    const conn = await this.connect(agentId)
    const state = this.modelState.get(keyOf(agentId, sessionId))
    const config = modelOption(state?.configOptions)
    if (config) {
      const result = await conn.request<Json>('session/set_config_option', { sessionId, configId: String(config.id ?? 'model'), value }, 30_000)
      if (result && Array.isArray(result.configOptions)) this.noteModelState(agentId, sessionId, result)
      else config.currentValue = value
    } else if (state?.models && Array.isArray(state.models.availableModels)) {
      await conn.request('session/set_model', { sessionId, modelId: value }, 30_000)
      state.models.currentModelId = value
    } else {
      throw new Error(`${this.catalog.get(agentId)?.name ?? agentId} doesn't offer a model choice.`)
    }
    return this.modelOptions(agentId, sessionId)?.options.find(o => o.value === value)?.name ?? value
  }

  stopAll() {
    for (const p of this.connections.values()) p.then(c => c.close()).catch(() => {})
    this.connections.clear()
  }

  private explain(agentId: string, conn: AcpConnection, error: Error & { code?: unknown }): string {
    const name = this.catalog.get(agentId)?.name ?? agentId
    const needsLogin = error.code === -32000 || /auth|log ?in|sign ?in|credential/i.test(error.message)
    if (!needsLogin) return `${name}: ${error.message}`
    const how = conn.authMethods.map(m => String(m.description ?? m.name ?? '')).filter(Boolean).join(' or ')
    return `${name} is not signed in${how ? ` (${how})` : ''}. Sign in on this PC, then try again.`
  }
}
