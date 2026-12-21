import { afterEach, expect, it, vi } from 'vitest'
import { createBridgeClient } from './index.js'

const pc = createBridgeClient({ baseUrl: 'http://test.invalid', token: 'fixture' }).workspace!
afterEach(() => vi.unstubAllGlobals())

it('sends the profile and immutable job ID, not the editable title, and refuses board rows', async () => {
  const calls: unknown[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push([url, JSON.parse(String(init.body))])
    return { ok: true, json: async () => ({ source: 'cron' }) }
  })
  const item = { id: 'cron:7', title: 'Morning', enabled: false, profile: 'editor', status: 'paused' }
  await pc.toggleJob({ ...item, kind: 'cron' })
  await expect(pc.toggleJob({ ...item, kind: 'kanban' })).rejects.toThrow()
  expect(calls).toEqual([['http://test.invalid/api/automation/cron', { action: 'resume', name: '7', profile: 'editor' }]])
})

it('does not present an HTTP 200 as confirmation of a different default, server or unsuccessful test', async () => {
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({
    ok: true, name: 'other', enabled: true, model: 'fast', provider: 'other', result: { success: false },
  }) }))
  const provider = { slug: 'local', name: 'Test', models: ['fast'], modelCount: 1, authenticated: true }
  await expect(pc.setDefault(provider, 'fast')).rejects.toThrow()
  await expect(pc.toggleServer('example', true)).rejects.toThrow()
  await expect(pc.testServer('other')).rejects.toThrow()
})
