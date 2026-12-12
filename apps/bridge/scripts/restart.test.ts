import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gatewayRestartCommand, restartGateway } from '../src/restart.js'
import { startServer } from '../src/server.js'
import type { BridgeCore } from '../src/core.js'

// Windows npm/pnpm installs expose `hermes` through a .cmd shim; Node needs cmd.exe.
{
  const command = gatewayRestartCommand('win32', 'C:\\Windows\\System32\\cmd.exe')
  assert.equal(command.command, 'C:\\Windows\\System32\\cmd.exe')
  assert.deepEqual(command.args, ['/d', '/s', '/c', 'hermes', 'gateway', 'restart'])
}

// Non-Windows platforms invoke the real Hermes CLI directly.
{
  const command = gatewayRestartCommand('linux')
  assert.equal(command.command, 'hermes')
  assert.deepEqual(command.args, ['gateway', 'restart'])
}

// The authenticated app endpoint delegates to the real restart operation.
{
  let restarts = 0
  const core = {
    readCache: { invalidate() {} },
    gateway: { ready: true },
    terminals: { closeAll() {} },
  } as unknown as BridgeCore
  const { server } = startServer(
    {
      port: 0,
      token: 'restart-test',
      host: '127.0.0.1',
      dataDir: mkdtempSync(join(tmpdir(), 'frange-restart-')),
    },
    {
      core,
      startGateway: false,
      restartGateway: async () => { restarts += 1 },
    },
  )
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    assert(address && typeof address === 'object')
    const response = await fetch(`http://127.0.0.1:${address.port}/api/restart`, {
      method: 'POST',
      headers: { authorization: 'Bearer restart-test' },
    })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true })
    assert.equal(restarts, 1)
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
}

console.log('restart checks passed')

// A failed operation reports 502 and an overlapping request never starts another restart.
{
  let release!: () => void
  let entered!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  let calls = 0
  const core = { readCache: { invalidate() {} }, gateway: { ready: true }, terminals: { closeAll() {} } } as unknown as BridgeCore
  const { server } = startServer({ port: 0, token: 'restart-test', host: '127.0.0.1', dataDir: mkdtempSync(join(tmpdir(), 'frange-restart-')) }, {
    core, startGateway: false,
    restartGateway: async () => { calls++; entered(); await gate; throw new Error('injected failure') },
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    assert(address && typeof address === 'object')
    const request = () => fetch(`http://127.0.0.1:${address.port}/api/restart`, { method: 'POST', headers: { authorization: 'Bearer restart-test' } })
    const first = request()
    await started
    const second = await request()
    assert.equal(second.status, 502)
    assert.match((await second.json()).error, /already in progress/)
    release()
    const failed = await first
    assert.equal(failed.status, 502)
    assert.match((await failed.json()).error, /injected failure/)
    assert.equal(calls, 1)
  } finally {
    release()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
}
console.log('restart failure and concurrency checks passed')

// Exercise the actual Windows shell argument handling with a harmless shim in a path with spaces.
if (process.platform === 'win32') {
  const shimDir = mkdtempSync(join(tmpdir(), 'frange restart shim '))
  writeFileSync(join(shimDir, 'hermes.cmd'), '@echo off\r\necho %1 %2\r\n')
  const spec = gatewayRestartCommand()
  const output = await new Promise<string>((resolve, reject) => execFile(spec.command, spec.args, {
    env: { ...process.env, PATH: `${shimDir};${process.env.PATH ?? ''}` }, windowsHide: true,
  }, (error, stdout) => error ? reject(error) : resolve(stdout)))
  assert.equal(output.trim(), 'gateway restart')
  console.log('Windows cmd shim check passed')

  const oldPath = process.env.PATH
  process.env.PATH = `${shimDir};${oldPath ?? ''}`
  try {
    const events = new EventEmitter()
    const transport = new EventEmitter()
    const fake = { ready: true, client: transport, onEvent: (handler: (event: { type: string }) => void) => {
      events.on('event', handler)
      return () => events.off('event', handler)
    } }
    let settled = false
    const result = restartGateway(fake, 3000).then(() => { settled = true })
    events.emit('event', { type: 'gateway.ready' })
    await new Promise(resolve => setTimeout(resolve, 200))
    assert.equal(settled, false, 'old readiness must not complete a restart')
    transport.emit('exit')
    events.emit('event', { type: 'gateway.ready' })
    await result
    assert.equal(settled, true)
    assert.equal(transport.listenerCount('exit'), 0)
    console.log('fresh gateway readiness check passed')
  } finally {
    process.env.PATH = oldPath
  }
}
