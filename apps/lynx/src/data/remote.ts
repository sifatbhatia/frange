import type { BridgeConfig } from './index.js'

export interface Invitation { origin: string; ticket: string }

const appPrefix = 'interfrange://pair#remote='

// The handoff carries only the unclaimed invitation, never a device grant.
export function appInvitation(text: string): string | null {
  const link = text.trim()
  return link.startsWith('https://') && remoteInvitation(link) ? appPrefix + encodeURIComponent(link) : null
}

export function remoteInvitation(text: string): Invitation | null {
  let link = text.trim()
  if (link.startsWith(appPrefix)) {
    try { link = decodeURIComponent(link.slice(appPrefix.length)) } catch { return null }
  }
  const match = /^(https:\/\/if-[a-f0-9]{20}\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.opentunnel\.xyz)\/#join=([\w-]{43})$/.exec(link)
  return match ? { origin: `${match[1]}:443`, ticket: match[2] } : null
}

export function remoteDevice(token: string) {
  return /^ifd_[\w-]{43}$/.test(token)
}

async function exchange(origin: string, path: string, token: string, timeout = 10_000) {
  const controller = typeof AbortController === 'undefined' ? undefined : new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  // Some native hosts have neither AbortSignal.timeout nor a read timeout.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(Error('No response from your PC.'))
      controller?.abort()
    }, timeout)
  })
  try {
    const response = await Promise.race([deadline, fetch(origin + path, {
      method: 'POST', redirect: 'error', credentials: 'omit',
      headers: { Authorization: `Bearer ${token}` }, signal: controller?.signal,
    })])
    if (!response.ok) throw Error('Request expired or denied. Scan a new code from your PC.')
    return await Promise.race([deadline, response.json()])
  } finally {
    clearTimeout(timer)
  }
}

export async function joinRemote(invite: Invitation, show: (code: string, ttlMs?: number) => void,
  current: () => boolean): Promise<BridgeConfig> {
  const { origin, ticket } = invite
  const { claim, code, ttlMs } = await exchange(origin, '/join', ticket)
  if (!current() || typeof claim !== 'string' || !/^[\w-]{43}$/.test(claim) ||
      typeof code !== 'string' || !/^\d{6}$/.test(code)) throw Error('No valid request. Scan again.')
  const ttl = Number.isFinite(ttlMs) ? Math.max(0, Math.min(90_000, ttlMs)) : 90_000
  show(code, ttl)
  const deadline = Date.now() + ttl
  while (current() && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1000))
    const remaining = deadline - Date.now()
    if (!current() || remaining <= 0) break
    const result = await exchange(origin, '/check', claim, Math.min(remaining, 10000))
    if (result.waiting === true) continue
    if (typeof result.token !== 'string' || !remoteDevice(result.token)) break
    if (!current()) { leaveRemote({ baseUrl: origin, token: result.token }); break }
    return { baseUrl: origin, token: result.token }
  }
  throw Error('No approval. Request a fresh code on your PC.')
}

export function leaveRemote(config: BridgeConfig) {
  if (remoteDevice(config.token)) void exchange(config.baseUrl, '/leave', config.token).catch(() => {})
}
