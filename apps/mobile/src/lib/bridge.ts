/**
 * Control-API client for the bridge: everything that is not an agent run —
 * the generic hermes RPC proxy, thread list, and HITL answers.
 */
import type { Pairing } from './pairing'

export class BridgeError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(pairing: Pairing, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${pairing.baseUrl}${path}`, {
    ...init,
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

export interface ThreadRecord {
  threadId: string
  sessionId: string
  createdAt: number
  title?: string
}

export interface PendingRequest {
  id: string
  method: string
  sessionId: string
  params: Record<string, any>
  createdAt: number
}

export const bridge = {
  health: (pairing: Pairing) => request<{ ok: boolean; gateway: boolean }>(pairing, '/health'),

  rpc: <T = any>(pairing: Pairing, method: string, params: Record<string, any> = {}) =>
    request<{ result: T }>(pairing, '/api/rpc', {
      method: 'POST',
      body: JSON.stringify({ method, params }),
    }).then(r => r.result),

  threads: (pairing: Pairing) => request<{ threads: ThreadRecord[] }>(pairing, '/api/threads').then(r => r.threads),

  deleteThread: (pairing: Pairing, threadId: string) =>
    request(pairing, '/api/threads', { method: 'DELETE', body: JSON.stringify({ threadId }) }),

  pendingRequests: (pairing: Pairing, sessionId?: string) =>
    request<{ requests: PendingRequest[] }>(pairing, `/api/requests${sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : ''}`).then(r => r.requests),

  answerRequest: (pairing: Pairing, id: string, result: Record<string, any>) =>
    request(pairing, '/api/requests/answer', { method: 'POST', body: JSON.stringify({ id, result }) }),
}

/** CopilotKit runtime URL for a pairing (the provider's runtimeUrl prop). */
export function runtimeUrl(pairing: Pairing): string {
  return `${pairing.baseUrl}/copilotkit`
}

export function authHeaders(pairing: Pairing): Record<string, string> {
  return { authorization: `Bearer ${pairing.token}` }
}
