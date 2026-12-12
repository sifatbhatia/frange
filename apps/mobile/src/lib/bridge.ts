/**
 * Control-API client for the bridge: everything that is not a streamed agent run.
 * Calls addressed by `threadId` are resolved to the live Hermes session bridge-side,
 * so the app never handles runtime session ids.
 */
import type { Pairing } from './pairing'

export class BridgeError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(pairing: Pairing, path: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${pairing.baseUrl}${path}`, {
    ...init,
    signal,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${pairing.token}`,
      ...(init?.headers ?? {}),
    },
  })
  const text = await res.text()
  let body: any = null
  try { body = text ? JSON.parse(text) : null } catch { /* non-json */ }
  if (!res.ok) throw new BridgeError(body?.error ?? `HTTP ${res.status}`, res.status)
  return body as T
}

const post = <T>(pairing: Pairing, path: string, body: unknown) =>
  request<T>(pairing, path, { method: 'POST', body: JSON.stringify(body) })

export interface SessionRow {
  id: string
  session_id?: string
  title?: string
  preview?: string
  started_at?: number
  last_active_at?: number
  message_count?: number
  source?: string
  model?: string
  running?: boolean
}

export interface HistoryMessage {
  id: string
  role: 'user' | 'assistant' | 'reasoning' | 'tool' | 'activity'
  activityType?: string
  activityContent?: unknown
  content?: string
  toolCalls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
  toolCallId?: string
  ts?: number
}

export interface OpenedThread {
  threadId: string
  sessionId: string
  messages: HistoryMessage[]
  running: boolean
  info: { model?: string; provider?: string; [k: string]: unknown }
  agent?: { id: string; name: string }
}

export interface ModelProvider {
  slug: string
  name: string
  models?: string[]
  is_current?: boolean | null
  names?: Record<string, string> | null
  authenticated?: boolean | null
  featured_models?: string[] | null
  warning?: string | null
}

export interface ModelOptions {
  providers: ModelProvider[]
  model?: string
  provider?: string
}

export interface BotRow {
  name: string
  title: string
  model: string | null
  isDefault: boolean
  canonicalId: string | null
}

export interface AgentInfo {
  id: string
  name: string
  available: boolean
  note: string | null
}

export interface AgentThreadRow {
  threadId: string
  agent: string
  title: string | null
  updatedAt: number
  project: string | null
}

export interface SlashResult {
  output?: string | null
  warning?: string | null
  type?: string | null
  message?: string | null
  notice?: string | null
  display?: string | null
}

export const bridge = {
  health: (pairing: Pairing, signal?: AbortSignal) =>
    request<{ ok: boolean; gateway: boolean; version?: string }>(pairing, '/health', undefined, signal),

  /** Any hermes-gateway-v1 method; pass `threadId` to target a conversation's session. */
  rpc: <T = any>(pairing: Pairing, method: string, params: Record<string, any> = {}, opts: { threadId?: string; timeoutMs?: number } = {}) =>
    post<{ result: T }>(pairing, '/api/rpc', { method, params, ...opts }).then(r => r.result),

  sessions: (pairing: Pairing, opts: { limit?: number; cursor?: string | null; query?: string } = {}) => {
    const q = new URLSearchParams({ limit: String(opts.limit ?? 40) })
    if (opts.cursor) q.set('cursor', opts.cursor)
    if (opts.query) q.set('query', opts.query)
    return request<{ sessions: SessionRow[]; next_cursor: string | null }>(pairing, `/api/sessions?${q}`)
  },

  openThread: (pairing: Pairing, sessionId: string) => post<OpenedThread>(pairing, '/api/threads/open', { sessionId }),

  /** Delete a conversation for good — a hermes session or a coding-agent thread. */
  deleteSession: (pairing: Pairing, sessionId: string) => post<{ ok: boolean }>(pairing, '/api/sessions/delete', { sessionId }),

  renameSnapshot: (pairing: Pairing, sessionId: string) => request<{ sessionId: string; title?: string; revision: number; generation?: number }>(pairing, `/api/threads/rename?${new URLSearchParams({ sessionId })}`),
  renameSession: (pairing: Pairing, snapshot: { sessionId: string; revision: number; generation?: number }, title: string) =>
    post<{ title: string }>(pairing, '/api/threads/rename', { ...snapshot, title }),

  interrupt: (pairing: Pairing, threadId: string) => post<{ ok: boolean }>(pairing, '/api/threads/interrupt', { threadId }),

  /** Hand text to the reply that is running now (it is not interrupted). */
  steer: (pairing: Pairing, threadId: string, text: string) => post<{ status: string }>(pairing, '/api/threads/steer', { threadId, text }),

  bots: (pairing: Pairing) => request<{ bots: BotRow[] }>(pairing, '/api/bots'),

  /** Coding-agent CLIs on the PC (OpenCode, Devin, Claude Code...) and which are installed. */
  agents: (pairing: Pairing) => request<{ agents: AgentInfo[] }>(pairing, '/api/agents'),

  agentThreads: (pairing: Pairing) => request<{ threads: AgentThreadRow[] }>(pairing, '/api/agents/threads'),

  newAgentThread: (pairing: Pairing, agentId: string) => post<{ threadId: string; agent: string }>(pairing, '/api/agents/threads', { agentId }),

  /** A bot's one permanent chat; returns the thread to open. */
  openBot: (pairing: Pairing, profile: string) => post<OpenedThread>(pairing, '/api/bots/open', { profile }),

  /** The provider/model list; `refresh` re-asks every provider instead of using the cache (can take a while). */
  modelOptions: (pairing: Pairing, threadId?: string, refresh = false) =>
    threadId
      ? request<ModelOptions>(pairing, `/api/threads/model?threadId=${encodeURIComponent(threadId)}${refresh ? '&refresh=1' : ''}`)
      : bridge.rpc<ModelOptions>(pairing, 'model.options', refresh ? { refresh: true } : {}, { timeoutMs: refresh ? 180_000 : 60_000 }),

  setModel: (pairing: Pairing, threadId: string, model: string, provider?: string) =>
    post<{ model?: string; provider?: string; info?: { model?: string } }>(pairing, '/api/threads/model', { threadId, model, provider }),

  /** Stage a file out-of-band; the chat message then carries only the returned id. */
  upload: (pairing: Pairing, file: { name: string; mimeType: string; base64: string }) =>
    post<{ id: string; size: number }>(pairing, '/api/uploads', file),

  respondPrompt: (pairing: Pairing, threadId: string, kind: 'approval' | 'clarify', promptId: string, value: string, generation?: number) =>
    post<Record<string, unknown>>(pairing, '/api/prompts/respond', { threadId, kind, promptId, value, generation }),

  slash: (pairing: Pairing, threadId: string, command: string) =>
    bridge.rpc<SlashResult>(pairing, 'slash.exec', { command }, { threadId, timeoutMs: 60_000 }),

  dispatch: (pairing: Pairing, threadId: string, name: string, arg: string) =>
    bridge.rpc<SlashResult>(pairing, 'command.dispatch', { name, arg }, { threadId, timeoutMs: 60_000 }),

  completeSlash: (pairing: Pairing, text: string) =>
    bridge.rpc<{ items?: { text?: string; display?: string; meta?: string }[]; replace_from?: number | null }>(pairing, 'complete.slash', { text }),
}

/** CopilotKit runtime URL for a pairing (the provider's runtimeUrl prop). */
export function runtimeUrl(pairing: Pairing): string {
  return `${pairing.baseUrl}/copilotkit`
}

export function authHeaders(pairing: Pairing): Record<string, string> {
  return { authorization: `Bearer ${pairing.token}` }
}
