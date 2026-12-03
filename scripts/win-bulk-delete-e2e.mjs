// Creates only its own fake-agent conversations, exercises selection and confirmation
// in the real Windows app, and removes only those exact ids on exit.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const appDir = path.join(root, 'apps/windows')
const data = path.join(os.homedir(), '.hermes-companion')
const configPath = path.join(data, 'agents.json')
const config = JSON.stringify({ agents: [{ id: 'bulk-e2e-fake', name: 'Bulk E2E fake', command: process.execPath, args: [path.join(root, 'apps/bridge/scripts/fake-acp-agent.mjs')] }] })
const token = JSON.parse(fs.readFileSync(path.join(data, 'bridge.json'), 'utf8')).token
const run = (cmd, args, timeout = 90000) => execFileSync(cmd, args, { cwd: appDir, encoding: 'utf8', timeout, env: { ...process.env, MSYS_NO_PATHCONV: '1' } }).replace(/\x1b\[[0-9;]*m/g, '')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const api = async (method, route, body) => {
  const res = await fetch(`http://127.0.0.1:8787${route}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  if (!res.ok) throw new Error(`${route}: HTTP ${res.status}`)
  return res.json()
}
const ids = []
const checks = []
const artifact = path.join(root, 'artifacts/win-bulk-delete-e2e.json')
let app = ''
let createdConfig = false
const ui = (...args) => run('winapp', ['ui', ...args, '-a', app])
const check = (name, ok) => { checks.push({ name, ok }); if (!ok) throw new Error(name) }
const selector = text => {
  try {
    const output = ui('search', text)
    return [...output.matchAll(/invoke via: ((?:itm|btn)-[a-z0-9-]+)/g)].map(m => m[1])[0]
      ?? output.match(/^\s*((?:itm|btn)-[a-z0-9-]+)\s/m)?.[1]
  } catch { return null }
}
const eventually = async fn => { for (let i = 0; i < 30; i++) { try { const r = fn(); if (r) return r } catch {} await wait(1000) } throw new Error('UI element not found') }

try {
  fs.writeFileSync(configPath, config, { flag: 'wx' })
  createdConfig = true
  const marker = `bulk-e2e-${randomUUID().slice(0, 8)}`
  for (const suffix of ['one', 'two']) {
    const { threadId } = await api('POST', '/api/agents/threads', { agentId: 'bulk-e2e-fake' })
    ids.push(threadId)
    const input = { threadId, runId: randomUUID(), state: {}, tools: [], context: [], forwardedProps: {}, messages: [{ id: randomUUID(), role: 'user', content: `${marker}-${suffix}` }] }
    const response = await fetch('http://127.0.0.1:8787/copilotkit/agent/hermes/run', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(input) })
    const stream = await response.text()
    check(`${suffix}: fake agent turn finished`, response.ok && stream.includes('RUN_FINISHED'))
  }
  // The test owns this launch; existing user windows are not closed by the script.
  const launch = run('winapp', ['run', '.', '--detach', '--json', '--devtools', 'off'], 240000)
  app = String(JSON.parse(launch.slice(launch.indexOf('{'))).ProcessId)
  await eventually(() => selector('Select conversations'))
  const firstRow = await eventually(() => selector(`${marker}-one`))
  ui('scroll-into-view', firstRow)
  ui('invoke', firstRow)
  await eventually(() => ui('inspect', '--depth', '5').includes('Say something to'))
  ui('set-value', 'Input', 'slow')
  ui('focus', 'Input')
  run('powershell', ['-NoProfile', '-File', path.join(root, 'scripts/foreground-frange.ps1')])
  ui('send-keys', 'enter', '--via', 'send-input')
  await eventually(() => selector('Stop'))
  ui('set-value', 'SearchBox', 'bulk-e2e')
  ui('focus', 'SearchBox')
  run('powershell', ['-NoProfile', '-File', path.join(root, 'scripts/foreground-frange.ps1')])
  ui('send-keys', 'esc', '--via', 'send-input')
  await wait(1200)
  check('escape in search does not stop the running reply', !!selector('Stop'))
  check('escape leaves search and preserves the query', ui('get-focused').includes('Say something') && ui('get-value', 'SearchBox').includes('bulk-e2e'))
  ui('invoke', await eventually(() => selector('Stop')))
  await eventually(() => !selector('Stop'))
  ui('invoke', await eventually(() => selector('New chat')))
  ui('set-value', 'SearchBox', '')
  await wait(1500)
  const select = await eventually(() => selector('Select conversations'))
  ui('invoke', select)
  for (const suffix of ['one', 'two']) {
    const row = await eventually(() => selector(`${marker}-${suffix}`))
    ui('scroll-into-view', row)
    ui('click', row)
  }
  check('two test conversations selected', !!(await eventually(() => selector('Delete (2)'))))
  ui('screenshot', '-o', path.join(root, 'artifacts/win-bulk-selected.png'))
  ui('invoke', await eventually(() => selector('Delete (2)')))
  check('confirmation names the selection count', ui('inspect', '--depth', '8').includes('Delete 2 conversations?'))
  ui('invoke', 'CloseButton')
  check('cancel leaves both conversations intact', (await api('GET', '/api/agents/threads')).threads.filter(t => ids.includes(t.threadId)).length === 2)
  ui('invoke', await eventually(() => selector('Delete (2)')))
  ui('invoke', 'PrimaryButton')
  for (let i = 0; i < 30; i++) {
    if (!(await api('GET', '/api/agents/threads')).threads.some(t => ids.includes(t.threadId))) break
    await wait(1000)
  }
  check('both test conversations were deleted', !(await api('GET', '/api/agents/threads')).threads.some(t => ids.includes(t.threadId)))
  ui('screenshot', '-o', path.join(root, 'artifacts/win-bulk-deleted.png'))
} catch (error) {
  checks.push({ name: String(error.message), ok: false })
} finally {
  for (const id of ids) {
    try { await api('POST', '/api/threads/interrupt', { threadId: id }) } catch {}
    try { await api('POST', '/api/sessions/delete', { sessionId: id }) } catch {}
  }
  if (createdConfig && fs.existsSync(configPath) && fs.readFileSync(configPath, 'utf8') === config) fs.unlinkSync(configPath)
  fs.mkdirSync(path.dirname(artifact), { recursive: true })
  fs.writeFileSync(artifact, JSON.stringify({ checkedAt: new Date().toISOString(), checks }, null, 2))
  for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.name}`)
}
process.exit(checks.some(c => !c.ok) ? 1 : 0)
