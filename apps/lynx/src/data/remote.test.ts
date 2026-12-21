import { afterEach, expect, it, vi } from 'vitest'
import { joinRemote, remoteInvitation } from './remote.js'
import { verifyPairing } from './index.js'

const origin = `https://if-${'b'.repeat(20)}.sample.opentunnel.xyz`
const ticket = 'x'.repeat(43)
const link = `${origin}/#join=${ticket}`
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('accepts only a complete remote invitation, without the native private port default', () => {
  expect(remoteInvitation(link)).toEqual({ origin: origin + ':443', ticket })
  for (const bad of [link.replace('https:', 'http:'), link.replace('.xyz', '.xyz.invalid'),
    link.replace('join=', 'pair='), link + '1', link.replace('/#', '/extra#')])
    expect(remoteInvitation(bad)).toBeNull()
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
  expect(show).toHaveBeenCalledWith('123456')
  await verifyPairing(await result)
  expect(calls).toEqual(['/join', '/check', '/check', '/health', '/api/bots'].map(path => origin + ':443' + path))
  expect(credentials).toEqual([ticket, claim, claim, token, token].map(value => 'Bearer ' + value))
})
