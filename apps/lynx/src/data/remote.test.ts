import { afterEach, expect, it, vi } from 'vitest'
import { appInvitation, joinRemote, remoteInvitation } from './remote.js'
import { createBridgeClient, verifyPairing } from './index.js'

const origin = `https://if-${'b'.repeat(20)}.sample.opentunnel.xyz`
const ticket = 'x'.repeat(43)
const link = `${origin}/#join=${ticket}`
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('hands the unspent invitation to the app and rejects other origins, paths and credentials', () => {
  const handoff = appInvitation(link)!
  expect(handoff.startsWith('interfrange://pair#remote=')).toBe(true)
  expect(remoteInvitation(handoff)).toEqual(remoteInvitation(link))
  expect(appInvitation(handoff)).toBeNull()
  for (const bad of [link.replace('.xyz', '.xyz.invalid'), link.replace('sample', '-sample'), link.replace('join', 'pair'), link.replace('https:', 'http:'), link + '&x=1']) {
    expect(appInvitation(bad)).toBeNull()
    expect(remoteInvitation('interfrange://pair#remote=' + encodeURIComponent(bad))).toBeNull()
  }
  expect(remoteInvitation('interfrange://pair#remote=%')).toBeNull()
})

it('accepts only a complete remote invitation, without the native private port default', () => {
  expect(remoteInvitation(link)).toEqual({ origin: origin + ':443', ticket })
  for (const bad of [link.replace('https:', 'http:'), link.replace('.xyz', '.xyz.invalid'),
    link.replace('join=', 'pair='), link + '1', link.replace('/#', '/extra#')])
    expect(remoteInvitation(bad)).toBeNull()
})

it('does not call private RPC for the remote session list or composer', async () => {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url)
    if (url.endsWith('/api/rpc')) return { ok: false, status: 403 }
    return { ok: true, json: async () => ({ sessions: [{ id: 'saved' }] }) }
  })
  const client = createBridgeClient({ baseUrl: origin, token: 'ifd_' + 'z'.repeat(43) })
  expect(client.workspace).toBeUndefined()
  expect((await client.sessions()).sessions).toEqual([{ id: 'saved' }])
  await expect(client.completeSlash('/st', 'saved')).resolves.toEqual({ items: [] })
  await expect(client.execSlash('/status', 'saved')).rejects.toThrow(/private connection/i)
  expect(calls).toEqual([origin + '/api/sessions?limit=50'])
})

it('exchanges once, shows the PC challenge and verifies health and bots with only the new grant', async () => {
  vi.useFakeTimers()
  const claim = 'y'.repeat(43)
  const token = 'ifd_' + 'z'.repeat(43)
  const responses = [{ claim, code: '123456' }, { waiting: true }, { token }, { ok: true, gateway: true }, { bots: [] }]
  const calls: string[] = []
  const credentials: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push(url)
    credentials.push(new Headers(init.headers).get('authorization') ?? '')
    expect(init.redirect).toBe('error')
    return { ok: true, json: async () => responses.shift() }
  })
  const show = vi.fn()
  const result = joinRemote(remoteInvitation(link)!, show, () => true)
  await vi.advanceTimersByTimeAsync(2000)
  expect(show).toHaveBeenCalledWith('123456', 90000)
  await verifyPairing(await result)
  expect(calls).toEqual(['/join', '/check', '/check', '/health', '/api/bots'].map(path => origin + ':443' + path))
  expect(credentials).toEqual([ticket, claim, claim, token, token].map(value => 'Bearer ' + value))
})

it('stops waiting at the remaining invitation lifetime and never polls after expiry', async () => {
  vi.useFakeTimers()
  const request = vi.fn(async () => ({ ok: true, json: async () => ({ claim: 'y'.repeat(43), code: '123456', ttlMs: 400 }) }))
  vi.stubGlobal('fetch', request)
  const check = expect(joinRemote(remoteInvitation(link)!, vi.fn(), () => true)).rejects.toThrow(/approval/)
  await vi.advanceTimersByTimeAsync(1100)
  await check
  expect(request).toHaveBeenCalledTimes(1)
})

it('releases an approved grant if the user cancels while the final poll is in flight', async () => {
  vi.useFakeTimers()
  const paths: string[] = []
  let current = true
  vi.stubGlobal('fetch', async (url: string) => {
    paths.push(url)
    if (url.endsWith('/check')) current = false
    return { ok: true, json: async () => url.endsWith('/join')
      ? { claim: 'y'.repeat(43), code: '123456' } : { token: 'ifd_' + 'z'.repeat(43) } }
  })
  const check = expect(joinRemote(remoteInvitation(link)!, vi.fn(), () => current)).rejects.toThrow(/approval/)
  await vi.advanceTimersByTimeAsync(1000)
  await check
  expect(paths).toEqual(['/join', '/check', '/leave'].map(path => origin + ':443' + path))
})

it('bounds a stalled response body on hosts without AbortController', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('AbortController', undefined)
  vi.stubGlobal('fetch', async () => ({ ok: true, json: () => new Promise(() => {}) }))
  const check = expect(joinRemote(remoteInvitation(link)!, vi.fn(), () => true)).rejects.toThrow(/No response/)
  await vi.advanceTimersByTimeAsync(10000)
  await check
})
