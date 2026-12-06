// Real Android + OpenRouter Decisions + Hermes providers. Uses one installed
// app, a disposable bridge registry, fresh chats, and restores the original
// pairing. Screenshots and a credential-free report are written to artifacts.
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.join(root, 'artifacts'), temp = mkdtempSync(path.join(tmpdir(), 'frange-android-route-'))
const phoneHost = process.env.FRANGE_E2E_HOST || '192.168.12.206'
const port = 18787, token = randomUUID(), base = `http://127.0.0.1:${port}`
const original = JSON.parse(readFileSync(path.join(homedir(), '.hermes-companion', 'bridge.json'), 'utf8'))
const checks = []
const check = (name, pass) => { checks.push({ name, pass }); if (!pass) throw Error(name) }
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', timeout: 25000, windowsHide: true })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const ui = () => { adb('shell', 'uiautomator', 'dump', '/sdcard/frange-route-e2e.xml'); return adb('shell', 'cat', '/sdcard/frange-route-e2e.xml') }
const node = (xml, predicate) => {
  for (const match of xml.matchAll(/<node\s+([^>]+?)\s*\/?>/g)) {
    const a = Object.fromEntries([...match[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]))
    if (predicate(a)) return a
  }
}
const tap = a => { const b = a?.bounds?.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/); if (!b) throw Error('missing element bounds'); adb('shell', 'input', 'tap', String((+b[1] + +b[3]) >> 1), String((+b[2] + +b[4]) >> 1)) }
const eventually = async (fn, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await wait(700) } return null }
const screenshot = file => writeFileSync(path.join(out, file), execFileSync('adb', ['exec-out', 'screencap', '-p'], { windowsHide: true, timeout: 20000 }))
const openSettings = async () => {
  let screen = ui()
  if (!screen.includes('Disconnect bridge')) {
    const settings = node(screen, a => a.text === 'Settings')
    if (settings) { tap(settings); await wait(1200) }
    for (let i = 0; i < 6; i++) {
      screen = ui(); if (screen.includes('Disconnect bridge')) return screen
      adb('shell', 'input', 'swipe', '500', '2200', '500', i ? '650' : '1850', '500'); await wait(500)
    }
  }
  return screen
}
const disconnect = async () => {
  const screen = await openSettings(), button = node(screen, a => a.text === 'Disconnect bridge')
  if (!button) throw Error('disconnect action unavailable')
  tap(button); await wait(1000)
}
const pair = async (host, secret) => {
  const link = `hermescompanion://pair?${new URLSearchParams({ host, token: secret })}`
  try { adb('shell', `am start -n app.frange.mobile/app.frange.MainActivity -a android.intent.action.VIEW -d '${link}'`) } catch { throw Error('pairing intent failed') }
  const screen = await eventually(() => { const x = ui(); return node(x, a => a.text === 'Connect') ? x : null }, 15000)
  if (!screen) throw Error('pairing screen unavailable')
  tap(node(screen, a => a.text === 'Connect'))
  const ready = await eventually(() => { const x = ui(); return node(x, a => a.text === '☰') ? x : null }, 30000)
  if (!ready) throw Error('bridge pairing failed')
  return ready
}
const post = async (route, body) => {
  const res = await fetch(base + route, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) })
  if (!res.ok) throw Error(`${route}: HTTP ${res.status}`)
  return res.json()
}
const send = async text => {
  let screen = ui(), input = node(screen, a => a.class === 'android.widget.EditText')
  if (!input) throw Error('composer unavailable')
  tap(input); adb('shell', 'input', 'text', text.replaceAll(' ', '%s')); adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); await wait(1000)
  screen = ui(); const button = node(screen, a => a['content-desc'] === 'Send' || a.text === 'Send')
  if (!button) throw Error('send unavailable'); tap(button)
}
mkdirSync(out, { recursive: true })
const bridge = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'scripts/fusion-e2e-server.ts')], {
  cwd: path.join(root, 'apps/bridge'), stdio: 'ignore', windowsHide: true,
  env: { ...process.env, FUSION_E2E_PORT: String(port), FUSION_E2E_TOKEN: token, FUSION_E2E_DIR: temp, FUSION_E2E_HOST: '0.0.0.0' },
})
let switched = false
try {
  check('exactly one Android device and one Interfrange app', adb('devices').split(/\r?\n/).filter(x => /\tdevice$/.test(x)).length === 1 && adb('shell', 'pm', 'list', 'packages', 'app.frange').trim() === 'package:app.frange.mobile')
  let ready = false
  for (let i = 0; i < 50 && !ready; i++) { try { const r = await fetch(base + '/health'); ready = r.ok && (await r.json()).gateway } catch {} if (!ready) await wait(1000) }
  check('isolated bridge connects to Hermes', ready)
  const status = await fetch(base + '/api/fusion/status', { headers: { Authorization: `Bearer ${token}` } }).then(r => r.json())
  check('real OpenRouter key and Hermes pair are available', status.available === true && status.defaults?.lead?.model === 'gpt-6.2-sol' && status.defaults?.sidekick?.model === 'deepseek-v4.1-flash-1017' && status.defaults?.sidekick?.provider === 'alibaba-token-plan')
  await disconnect(); switched = true
  let screen = await pair(`${phoneHost}:${port}`, token)
  check('test bridge opens a fresh chat', !!node(screen, a => a.text === 'Interfrange') && !screen.includes('Copy reply'))
  const picker = node(screen, a => a.text.startsWith('⇅ ')); check('model picker is visible', !!picker); tap(picker)
  screen = await eventually(() => { const x = ui(); return x.includes('Use Hermes pair') ? x : null }, 60000)
  check('Fusion setup offers the existing Hermes pair', !!screen)
  tap(node(screen, a => a.text === 'Use Hermes pair'))
  screen = await eventually(() => { const x = ui(); return node(x, a => a.text === '⇅ Fusion') ? x : null }, 45000)
  check('Fusion is enabled on the phone', !!screen)
  await send('Hey tell me a silly short joke and include ROUTEFASTMARK in your answer.')
  screen = await eventually(() => { const x = ui(); return x.includes('DeepSeek') && x.includes('Routed to') && (x.match(/ROUTEFASTMARK/g) ?? []).length >= 2 ? x : null }, 180000)
  check('real decision routes banter to DeepSeek and the phone shows it', !!screen)
  const rec = JSON.parse(readFileSync(path.join(temp, 'threads.json'), 'utf8')).find(x => x.fusion)
  check('test conversation was registered', !!rec)
  let info = (await post('/api/rpc', { method: 'session.info', params: {}, threadId: rec.threadId })).result
  check('DeepSeek actually answered on the configured provider', info.model === 'deepseek-v4.1-flash-1017' && ['alibaba-token-plan', 'custom:alibaba-token-plan'].includes(info.provider))
  screenshot('android-fusion-fast.png')
  await send('Explain why database migrations need rollback plans. Include ROUTELEADMARK in your answer. Do not run tools.')
  screen = await eventually(() => { const x = ui(); return x.includes('GPT 6.2 Sol') && x.includes('Routed to') && (x.match(/ROUTELEADMARK/g) ?? []).length >= 2 ? x : null }, 180000)
  check('real decision routes deep work to Sol and the phone shows it', !!screen)
  info = (await post('/api/rpc', { method: 'session.info', params: {}, threadId: rec.threadId })).result
  check('Sol actually answered on the configured provider', info.model === 'gpt-6.2-sol' && info.provider === 'openai-codex')
  screenshot('android-fusion-lead.png')
} catch (error) { checks.push({ name: 'execution', pass: false, detail: String(error.message) }) }
finally {
  if (switched) {
    try { await disconnect(); await pair(`${phoneHost}:${original.port ?? 8787}`, original.token); checks.push({ name: 'original phone pairing restored', pass: true }) }
    catch { checks.push({ name: 'original phone pairing restored', pass: false }) }
  }
  try { adb('shell', 'rm', '-f', '/sdcard/frange-route-e2e.xml') } catch {}
  bridge.kill()
  const artifact = path.join(out, 'android-fusion-routing-e2e.json')
  writeFileSync(artifact, JSON.stringify({ completedAt: new Date().toISOString(), checks }, null, 2))
  console.log(JSON.stringify({ artifact, checks }, null, 2))
}
if (checks.some(c => !c.pass)) process.exitCode = 1
