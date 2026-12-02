// Heavy end-to-end pass over the Windows app. Drives the real window through the WinApp CLI.
// Needs: `hermes` running, the app built (apps/windows). It starts and stops the app and the bridge itself.
//   node scripts/win-e2e.mjs
import { execFileSync, spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const env = { ...process.env, MSYS_NO_PATHCONV: '1' }
const sh = (cmd, args, timeout = 90_000) => execFileSync(cmd, args, { encoding: 'utf8', env, timeout, cwd: path.join(root, 'apps/windows') }).replace(/\x1b\[[0-9;]*m/g, '')
// PowerShell exits non-zero for harmless things (nothing to kill, nothing listening): keep whatever it printed.
const ps = script => { try { return sh('powershell', ['-NoProfile', '-Command', script]) } catch (e) { return String(e.stdout ?? '') } }
const sleep = ms => new Promise(r => setTimeout(r, ms))

let APP = ''
const pid = () => ps(`(Get-Process Hermes | Where-Object { $_.MainWindowTitle -eq 'Frange' } | Select-Object -First 1).Id`).trim()
const ui = (...args) => sh('winapp', ['ui', ...args, '-a', APP])
const find = text => { try { return !ui('search', text).includes('Found 0') } catch { return false } }
// `prefix` picks the kind of control (btn-, itm-): a plain text match like "copy" also hits the Copywriter row.
const slug = (text, prefix = '') => {
  try {
    const ids = [...ui('search', text).matchAll(/invoke via: ((?:itm|btn)-[a-z0-9-]+)/g)].map(m => m[1])
    return ids.find(id => id.startsWith(prefix)) ?? null
  } catch { return null }
}
const until = async (check, seconds = 40) => { for (let i = 0; i < seconds; i++) { if (check()) return true; await sleep(1000) } return false }
const type = text => ui('set-value', 'Input', text)
// send-input only types into the foreground window and the test runs behind other windows: bring it forward first.
const fg = path.join(root, 'scripts/foreground-frange.ps1')
const foreground = () => { try { sh('powershell', ['-NoProfile', '-File', fg]) } catch {} }
const keys = k => { foreground(); return ui('send-keys', k, '--via', 'send-input') }
const enter = () => keys('enter')
const bridgeUp = () => { try { return ps(`(Invoke-WebRequest -UseBasicParsing -TimeoutSec 4 http://127.0.0.1:8787/health).Content`).includes('"gateway":true') } catch { return false } }
const killBridge = () => ps(`Get-Process frange-bridge -ErrorAction SilentlyContinue | Stop-Process -Force; Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`)
const killApp = () => ps(`Get-Process Hermes -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq 'Frange' } | Stop-Process -Force`)
const launch = () => sh('winapp', ['run', '.', '-c', 'Release', '--detach', '--json'], 240_000)
const newChat = async () => { keys('ctrl+n'); await sleep(1500) }
const shot = name => { try { ui('screenshot', '-o', `C:\\Users\\sifat\\hermes-e2e\\e2e-${name}.png`) } catch {} }

const results = []
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null
APP = pid()
const test = async (name, fn) => {
  if (ONLY && !ONLY.test(name)) return
  const started = Date.now()
  let ok = false, note = ''
  try { const r = await fn(); ok = r === true || r === undefined ? true : !!r; if (typeof r === 'string') { ok = false; note = r } } catch (e) { note = String(e.message).split('\n')[0].slice(0, 160) }
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${((Date.now() - started) / 1000).toFixed(0)}s)${note ? '  ' + note : ''}`)
  if (!ok) shot(name.replace(/\W+/g, '-').slice(0, 30))
}

// ---------------------------------------------------------------- cold start
await test('cold start: no app, no bridge -> app starts the bridge and shows chat', async () => {
  killApp(); killBridge(); await sleep(2000)
  launch()
  APP = ''
  const ok = await until(() => { APP = pid(); return !!APP && find('Search conversations') }, 90)
  // The window shows once the bridge answers; it needs a few more seconds to attach to Hermes.
  return ok && (await until(bridgeUp, 60))
})
APP = pid()

await test('bots roster and conversations are listed', () => find('Bots') && (find('Today') || find('Yesterday')))

// ---------------------------------------------------------------- chat basics
await test('send a message, a reply streams in, it can be copied', async () => {
  await newChat()
  type('Reply with exactly: pong-7341'); enter()
  // The user's own line also says pong-7341, so wait for the copy control that only a finished reply has.
  if (!(await until(() => !!slug('copy', 'btn-copy'), 60))) return 'no finished reply'
  ui('invoke', slug('copy', 'btn-copy')); await sleep(800)
  // ("copied" shows for about a second, less than a UI query takes; the clipboard is the proof.)
  return ps('Get-Clipboard').includes('pong-7341')
})

await test('the first message of a chat gives the chat a title in the sidebar', async () => {
  await sleep(4000); return find('Reply with pong')
})

await test('stored chat opens from the sidebar with its history', async () => {
  await newChat()
  const id = slug('Reply with pong'); if (!id) return 'row not found'
  ui('invoke', id)
  return await until(() => find('Reply with exactly: pong-7341') && !!slug('copy'), 25)
})

// ---------------------------------------------------------------- running replies
const LONG = 'Use the terminal tool to run: ping -n 12 127.0.0.1  Then tell me the average in one sentence.'
await test('Enter while running steers (reply honours the note)', async () => {
  await newChat(); type(LONG); enter(); await sleep(3500)
  type('Also end your answer with the word BANANA.'); enter()
  if (!(await until(() => find('steering the current reply'), 8))) return 'no steer marker'
  return await until(() => find('BANANA') && find('copy'), 70)
})

await test('Stop ends a running reply', async () => {
  await newChat(); type(LONG); enter(); await sleep(3500)
  const stop = slug('Stop'); if (!stop) return 'no Stop control while running'
  ui('invoke', stop)
  return await until(() => !find('Stop') || find('Send'), 20)
})

await test('Enter twice redirects (the new message replaces the old run)', async () => {
  await newChat(); type(LONG); enter(); await sleep(3500)
  type('Forget that. Just say the single word PINEAPPLE.'); enter(); await sleep(900); enter()
  return await until(() => find('PINEAPPLE') && find('copy'), 80)
})

// ---------------------------------------------------------------- composer, sidebar, shortcuts
await test('slash completion offers /help and /status runs', async () => {
  await newChat(); type('/he')
  if (!(await until(() => find('/help'), 10))) return 'no completions'
  type('/status'); enter()
  return await until(() => find('Gateway Status') || find('Session ID'), 20)
})

await test('sidebar search narrows the list and clearing restores it', async () => {
  ui('set-value', 'SearchBox', 'pong-7341'); await sleep(3500)
  const narrowed = find('Reply with pong') && !find('Brand Strategist')
  ui('set-value', 'SearchBox', ''); await sleep(3500)
  return narrowed && find('Bots')
})

await test('Ctrl+B hides and shows the sidebar', async () => {
  keys('ctrl+b'); await sleep(1200); const hidden = !find('Search conversations')
  keys('ctrl+b'); await sleep(1200)
  return hidden && find('Search conversations')
})

await test('model picker opens, lists models and a pick changes the label', async () => {
  await newChat()
  // Always pick a model other than the current one (the label itself also matches a text search).
  const target = find('Qwen3.7 Max') ? 'DeepSeek V4.1 Flash' : 'Qwen3.7 Max'
  const btn = slug('ModelButton', 'btn-') ?? slug('Qwen3.7 Max', 'btn-') ?? slug('DeepSeek V4.1 Flash', 'btn-'); if (!btn) return 'no model button'
  ui('invoke', btn); await sleep(2000)
  // (The button's tooltip also says "Choose a model"; the dialog's search box is the real sign it is open.)
  if (!(await until(() => find('Search models'), 6))) return 'picker did not open'
  ui('set-value', 'Search models', target); await sleep(1500)
  const pick = slug(target, 'itm-'); if (!pick) return 'no row for ' + target
  ui('invoke', pick)
  return await until(() => !find('Search models') && find(target), 12)
})

await test('Settings opens (connection, sounds, jobs, skills) and Back returns', async () => {
  ui('invoke', 'Settings'); await sleep(2500)
  const ok = find('CONNECTION') && find('SOUNDS') && find('SKILLS')
  ui('invoke', 'Back'); await sleep(1500)
  return ok && find('Search conversations')
})

await test('narrow window (<900px) collapses the sidebar', async () => {
  ps(`Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class W{[DllImport("user32.dll")]public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int ht,bool r);}'; $p=Get-Process Hermes | Where-Object { $_.MainWindowTitle -eq 'Frange' } | Select-Object -First 1; [W]::MoveWindow($p.MainWindowHandle,50,50,760,800,$true)`)
  await sleep(2500)
  const narrow = !find('Search conversations')
  ps(`Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class W2{[DllImport("user32.dll")]public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int ht,bool r);}'; $p=Get-Process Hermes | Where-Object { $_.MainWindowTitle -eq 'Frange' } | Select-Object -First 1; [W2]::MoveWindow($p.MainWindowHandle,50,50,1500,950,$true)`)
  await sleep(2500)
  return narrow && find('Search conversations')
})

// ---------------------------------------------------------------- failure and recovery
await test('dead bridge: sending gives a plain message, not a crash', async () => {
  await newChat(); killBridge(); await sleep(2500)
  type('hello?'); enter(); await sleep(6000)
  const alive = !!pid()
  const friendly = find('reach') || find('bridge') || find('Couldn')
  shot('dead-bridge')
  return alive && friendly
})

await test('after the bridge comes back, the same app sends again', async () => {
  spawn(path.join(root, 'apps/windows/bin/x64/Release/net10.0-windows10.0.26100.0/win-x64/bridge/frange-bridge.exe'), [], { detached: true, stdio: 'ignore', env }).unref()
  if (!(await until(bridgeUp, 90))) return 'bridge did not return'
  await newChat(); type('Reply with exactly: back-5520'); enter()
  return await until(() => find('back-5520'), 60)
})

const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
if (failed.length) console.log('failed:', failed.map(f => f.name).join('; '))
process.exit(failed.length ? 1 : 0)
