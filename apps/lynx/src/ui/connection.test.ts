import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createBridgeClient } from '../data/index.js'
import { monitorBridge } from './connection.js'

const remote = { baseUrl: 'https://example.invalid', token: 'ifd_' + 'x'.repeat(43) }
const healthy = { ok: true, json: async () => ({ ok: true, gateway: true, bots: [] }) }
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('a stale denial cannot discard a later successful reconnect, but a live revocation ends polling', async () => {
  let deny!: (value: unknown) => void
  const request = vi.fn().mockImplementationOnce(() => new Promise(resolve => { deny = resolve }))
    .mockResolvedValueOnce(healthy).mockResolvedValueOnce(healthy).mockResolvedValue({ ok: false, status: 401 })
  vi.stubGlobal('fetch', request)
  const report = vi.fn(), revoked = vi.fn()
  const monitor = monitorBridge(createBridgeClient(remote), remote, report, revoked)
  await monitor.reconnect()
  deny({ ok: false, status: 401 })
  await vi.advanceTimersByTimeAsync(5000)
  expect(report).toHaveBeenLastCalledWith('connected', null)
  expect(revoked).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(30000)
  expect(revoked).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledTimes(4)
  monitor.stop()
})

it('does not discard a private pairing on authentication failure and verifies both reads after retry', async () => {
  const config = { ...remote, token: 'private' }
  const request = vi.fn().mockResolvedValueOnce(healthy).mockResolvedValueOnce({ ok: false, status: 401 }).mockResolvedValue(healthy)
  vi.stubGlobal('fetch', request)
  const report = vi.fn(), revoked = vi.fn()
  const monitor = monitorBridge(createBridgeClient(config), config, report, revoked)
  await vi.advanceTimersByTimeAsync(10000)
  expect(report).toHaveBeenLastCalledWith('disconnected', expect.any(String))
  expect(revoked).not.toHaveBeenCalled()
  await monitor.reconnect()
  expect(report).toHaveBeenLastCalledWith('connected', null)
  monitor.stop()
  await vi.advanceTimersByTimeAsync(30000)
  expect(request).toHaveBeenCalledTimes(4)
})
