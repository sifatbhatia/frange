// Exercises the real Windows UI against the session produced by fusion-e2e.mjs.
// It only opens that test conversation and its picker, never changes the model.
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const appDir = path.join(root, 'apps/windows')
const evidence = JSON.parse(readFileSync(path.join(root, 'artifacts/fusion-e2e.json'), 'utf8'))
const token = JSON.parse(readFileSync(path.join(os.homedir(), '.hermes-companion/bridge.json'), 'utf8')).token
const checks = []
const run = (cmd, args, timeout = 120000) => execFileSync(cmd, args, { cwd: appDir, encoding: 'utf8', timeout, env: { ...process.env, MSYS_NO_PATHCONV: '1' } }).replace(/\x1b\[[0-9;]*m/g, '')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const check = (name, pass) => { checks.push({ name, pass }); if (!pass) throw new Error(name) }
let app = ''
try {
  const res = await fetch('http://127.0.0.1:8787/api/sessions?limit=200', { headers: { Authorization: `Bearer ${token}` } })
  const row = (await res.json()).sessions.find(item => item.id === evidence.sessionId || item.resolved_id === evidence.sessionId)
  if (!row?.title) throw new Error('test session not found, run fusion-e2e.mjs first')
  const launch = run('winapp', ['run', '.', '--detach', '--json', '--devtools', 'off'], 240000)
  app = String(JSON.parse(launch.slice(launch.indexOf('{'))).ProcessId)
  const ui = (...args) => run('winapp', ['ui', ...args, '-a', app])
  const eventually = async fn => { for (let i = 0; i < 40; i++) { try { const value = fn(); if (value) return value } catch {} await wait(500) } throw new Error('UI element not found') }
  await eventually(() => ui('search', 'Search conversations').includes('SearchBox'))
  ui('set-value', 'SearchBox', row.title)
  const selector = await eventually(() => ui('search', row.title).match(/invoke via: (itm-[a-z0-9-]+)/)?.[1])
  ui('invoke', selector)
  await eventually(() => ui('inspect', '--depth', '5').includes('Fusion ▾'))
  check('verified session shows Fusion', true)
  ui('invoke', 'ModelButton')
  await eventually(() => ui('inspect', '--depth', '7').includes('Choose the Fusion lead'))
  const details = ui('inspect', '--depth', '7')
  check('picker shows the real lead', details.includes('GPT 6.2 Sol'))
  ui('screenshot', '-o', path.join(root, 'artifacts/windows-fusion-picker.png'))
} catch (error) {
  checks.push({ name: 'execution', pass: false, detail: String(error.message) })
} finally {
  const artifact = path.join(root, 'artifacts/fusion-windows-e2e.json')
  mkdirSync(path.dirname(artifact), { recursive: true })
  writeFileSync(artifact, JSON.stringify({ completedAt: new Date().toISOString(), sessionId: evidence.sessionId, checks }, null, 2))
  console.log(JSON.stringify({ artifact, checks }, null, 2))
}
if (checks.some(c => !c.pass)) process.exitCode = 1
