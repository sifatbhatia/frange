import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '../src/server.js'
import type { BridgeCore } from '../src/core.js'

// Failures to exercise: unauthenticated calls, stale revision, protected Bot Chat,
// unknown execution, accidental creation, and changing the wrong session.
let revision = 4
let title: string | null = 'Before'
let mutateCalls = 0
let mutation: Record<string, unknown> | undefined
const gateway = { rpc: async (method: string, params: Record<string, unknown>) => {
  if (method === 'session.resume') return { session_id: params.session_id, revision, execution_generation: 2, info: { title } }
  assert.equal(method, 'session.mutate')
  mutateCalls++
  mutation = params
  if (params.session_id === 'unknown') throw new Error('unknown_execution')
  if (params.expected_revision !== revision) throw new Error('revision_conflict')
  title = String((params.payload as { title: string }).title)
  return { session_id: params.session_id, title, revision: ++revision }
} }
const core = {
  registry: { get: () => undefined, bySession: () => undefined },
  gatewayFor: () => gateway, gateway: { ready: true },
  readCache: { invalidate() {} }, terminals: { closeAll() {} },
} as unknown as BridgeCore
const { server } = startServer({ port: 0, token: 'fake', host: '127.0.0.1', dataDir: mkdtempSync(join(tmpdir(), 'rename-e2e-')) }, { core, startGateway: false })
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
try {
  const address = server.address()
  assert(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}/api/threads/rename`
  const headers = { authorization: 'Bearer fake', 'content-type': 'application/json' }
  assert.equal((await fetch(`${base}?sessionId=one`)).status, 401)
  const snapshot = await (await fetch(`${base}?sessionId=one`, { headers })).json() as { sessionId: string; revision: number; generation: number }
  const change = (body: object) => fetch(base, { method: 'POST', headers, body: JSON.stringify(body) })
  const saved = await change({ ...snapshot, title: 'After' })
  assert.equal(saved.status, 200)
  assert.equal((await saved.json() as { title: string }).title, 'After')
  assert.equal(mutation?.session_id, 'one')
  assert.equal(mutation?.operation, 'rename')
  assert.equal((await change({ ...snapshot, title: 'Stale' })).status, 409)
  const beforeUnknown = mutateCalls
  assert.equal((await change({ ...snapshot, sessionId: 'unknown', title: 'No replay' })).status, 409)
  assert.equal(mutateCalls, beforeUnknown + 1)
  title = 'Bot Chat'
  const beforeBot = mutateCalls
  assert.equal((await change({ ...snapshot, title: 'No' })).status, 400)
  assert.equal(mutateCalls, beforeBot)
  title = null
  assert.equal((await change({ ...snapshot, title: 'No' })).status, 409)
  assert.equal(mutateCalls, beforeBot)
  console.log('rename HTTP e2e: success, conflict, unknown execution, bot exclusion and auth passed')
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
}
