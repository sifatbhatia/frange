import type { BridgeConfig } from './index.js'

export interface Invitation { origin: string; ticket: string }

export function remoteInvitation(text: string): Invitation | null {
  const match = /^(https:\/\/if-[a-f0-9]{20}\.[a-z0-9-]+\.opentunnel\.xyz)\/#join=([\w-]{43})$/.exec(text.trim())
  return match ? { origin: `${match[1]}:443`, ticket: match[2] } : null
}

export function remoteDevice(token: string) {
  return /^ifd_[\w-]{43}$/.test(token)
}

async function exchange(origin: string, path: string, token: string) {
  const response = await fetch(origin + path, {
    method: 'POST', redirect: 'error', credentials: 'omit',
    headers: { Authorization: `Bearer ${token}` },
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(10_000) : undefined,
  })
  if (!response.ok) throw Error('Request expired or denied. Scan a new code from your PC.')
  return response.json()
}

export async function joinRemote(invite: Invitation, show: (code: string) => void,
  current: () => boolean): Promise<BridgeConfig> {
  const { origin, ticket } = invite
  const { claim, code } = await exchange(origin, '/join', ticket)
  if (!current() || typeof claim !== 'string' || !/^[\w-]{43}$/.test(claim) ||
      typeof code !== 'string' || !/^\d{6}$/.test(code)) throw Error('No valid request. Scan again.')
  show(code)
  const deadline = Date.now() + 90_000
  while (current() && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1000))
    if (!current()) break
    const result = await exchange(origin, '/check', claim)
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
