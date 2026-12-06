// Heavy end-to-end pass over the Windows app. Drives the real window through the WinApp CLI.
// Needs: `hermes` running, the app built (apps/windows). It starts and stops the app itself.
// The detached bridge on :8787 belongs to the user's phones: the suite reuses it and never
// kills it (KILL_BRIDGE=1 restores the old dead-bridge/recovery checks, which DO kill it).
//   node scripts/win-e2e.mjs
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const KEEP_BRIDGE = process.env.KILL_BRIDGE !== '1'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const env = { ...process.env, MSYS_NO_PATHCONV: '1' }
const sh = (cmd, args, timeout = 90_000) => execFileSync(cmd, args, { encoding: 'utf8', env, timeout, cwd: path.join(root, 'apps/windows') }).replace(/\x1b\[[0-9;]*m/g, '')
// PowerShell exits non-zero for harmless things (nothing to kill, nothing listening): keep whatever it printed.
const ps = script => { try { return sh('powershell', ['-NoProfile', '-Command', script]) } catch (e) { return String(e.stdout ?? '') } }
const sleep = ms => new Promise(r => setTimeout(r, ms))

let APP = ''
const pid = () => ps(`(Get-Process Hermes | Where-Object { $_.MainWindowTitle -eq 'Interfrange' } | Select-Object -First 1).Id`).trim()
const ui = (...args) => sh('winapp', ['ui', ...args, '-a', APP])
const find = text => { try { return !ui('search', text).includes('Found 0') } catch { return false } }
// `prefix` picks the kind of control (btn-, itm-): a plain text match like "copy" also hits the Copywriter row.
const slug = (text, prefix = '') => {
  try {
    const ids = [...ui('search', text).matchAll(/invoke via: ((?:itm|btn|mnu)-[a-z0-9-]+)/g)].map(m => m[1])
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
const killApp = () => ps(`Get-Process Hermes -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq 'Interfrange' } | Stop-Process -Force`)
const launch = () => sh('winapp', ['run', '.', '-c', 'Release', '--detach', '--json'], 240_000)
const newChat = async () => { keys('ctrl+n'); await sleep(1500) }
const shot = name => { try { ui('screenshot', '-o', `C:\\Users\\sifat\\hermes-e2e\\e2e-${name}.png`) } catch {} }

const results = []
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null
const SUITE_START = Date.now()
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
const skip = name => { results.push({ name, ok: true, skipped: true }); console.log(`SKIP  ${name}  (needs a dead bridge; KILL_BRIDGE=1 enables it)`) }

// Sessions this run created must not outlive it: match their generated titles/previews
// against the suite's distinctive prompts, restricted to activity since the suite started.
const TEST_MARK = /pong-7341|back-5520|ping|BANANA|PINEAPPLE|testcard|deleteme|hello\?/i
const bridgeToken = () => { try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.hermes-companion/bridge.json'), 'utf8')).token } catch { return null } }
const bridgeApi = async (method, api, body) => {
  const token = bridgeToken(); if (!token) return null
  const res = await fetch(`http://127.0.0.1:8787${api}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return res.ok ? res.json() : null
}
// Every conversation that existed before the run is off limits, whatever it says. Without that
// snapshot (bridge unreachable at start) the cleanup deletes nothing.
const listIds = async () => {
  const ids = new Set()
  let cursor = null
  for (let page = 0; page < 20; page++) {
    const list = await bridgeApi('GET', `/api/sessions?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    if (!list) return page === 0 ? null : ids
    for (const s of list.sessions ?? []) ids.add(s.id)
    cursor = list.next_cursor
    if (!cursor) break
  }
  return ids
}
const preexisting = await listIds().catch(() => null)
const cleanupSessions = async () => {
  if (!preexisting) { console.log('cleanup: skipped (no snapshot of existing conversations)'); return }
  const list = await bridgeApi('GET', '/api/sessions?limit=60')
  for (const s of list?.sessions ?? []) {
    if (preexisting.has(s.id)) continue
    if (!['local', 'gui', undefined, null].includes(s.source)) continue
    const at = (s.last_active_at ?? s.started_at ?? 0)
    const atMs = at > 1e12 ? at : at * 1000
    if (atMs < SUITE_START - 120_000) continue
    if (TEST_MARK.test(`${s.title ?? ''} ${s.preview ?? ''}`)) {
      const r = await bridgeApi('POST', '/api/sessions/delete', { sessionId: s.id })
      console.log(`cleanup: deleted "${(s.title ?? s.preview ?? '').slice(0, 60)}" ${r ? '' : '(FAILED)'}`)
    }
  }
}

// ---------------------------------------------------------------- cold start
await test('cold start: app launches and reuses the bridge already on :8787', async () => {
  killApp(); await sleep(2000)
  if (KEEP_BRIDGE && !bridgeUp()) return 'no bridge on :8787 to reuse'
  launch()
  APP = ''
  const ok = await until(() => { APP = pid(); return !!APP && find('Search conversations') }, 90)
  // The window shows once the bridge answers; it needs a few more seconds to attach to Hermes.
  return ok && (await until(bridgeUp, 60))
})
APP = pid()

await test('sidebar sections and conversations are listed', () => find('Bots') && find('Coding agents') && (find('Today') || find('Yesterday')))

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

// ui search matches names, not AutomationIds: the composer model button (slug "ModelButton",
// name "Choose a model") is found in the inspect dump, not by text search.
const modelButton = () => ui('inspect', '-i').match(/\bModelButton\b/)?.[0] ?? slug('Choose a model', 'btn-')
// The model label is the Text element right after the button ("DeepSeek V4.1 Flash ▾").
const modelLabel = () => {
  const out = ui('inspect')
  const i = out.indexOf('ModelButton')
  if (i < 0) return null
  return out.slice(i, i + 400).match(/Text\s+"([^"]+?)\s*▾?"/)?.[1]?.trim() ?? null
}
// The picker's model rows are unnamed ListItems; the model name is a child Text element
// that only shows at --depth 10 (virtualisation hides it shallower).
const pickerItems = () => [...ui('inspect', '--depth', '10').matchAll(/(itm-[a-z0-9-]+)\s+ListItem\b[^\n"]*\n\s+\S+\s+Text\s+"([^"]+)"/g)].map(m => ({ id: m[1], name: m[2] }))

await test('model picker opens, lists models and a pick changes the label', async () => {
  await newChat()
  const before = modelLabel()
  const btn = modelButton(); if (!btn) return 'no model button'
  ui('invoke', btn); await sleep(2000)
  // (The button's tooltip also says "Choose a model"; the dialog's search box is the real sign it is open.)
  if (!(await until(() => find('Search models'), 6))) return 'picker did not open'
  // Pick any listed model that is not the current one; the provider list varies with the gateway.
  const target = pickerItems().find(p => p.name !== before)
  if (!target) return 'no model rows (or only the current model listed)'
  ui('invoke', target.id)
  return await until(() => !find('Search models') && find(target.name) && modelLabel() !== before, 15)
})

await test('model picker Refresh shows a loading row and refills the list', async () => {
  const btn = modelButton(); if (!btn) return 'no model button'
  ui('invoke', btn); await sleep(1500)
  if (!(await until(() => find('Search models'), 6))) return 'picker did not open'
  const refresh = slug('Refresh', 'btn-refresh'); if (!refresh) return 'no Refresh control'
  ui('invoke', refresh)
  // The row may only live a few seconds; poll faster than the usual 1s cadence.
  let loading = false
  for (let i = 0; i < 40 && !loading; i++) { loading = find('Refreshing providers'); if (!loading) await sleep(250) }
  await until(() => !find('Refreshing providers'), 90) // provider refresh can take a while
  const refilled = pickerItems().length > 0
  // The dialog Close is AutomationId "CloseButton" — an inspect slug, not a searchable name.
  // A bare "Close" search can hit the window's caption button first, so be explicit.
  const close = ui('inspect', '-i').match(/\bCloseButton\b/)?.[0]
  if (close) ui('invoke', close)
  await sleep(800)
  return loading && refilled
})

await test('an html block renders preview-first and Source toggles the code', async () => {
  await newChat()
  type('Reply with ONE fenced html code block: a minimal page containing only a button labelled TestCard. No other text.')
  enter()
  // Preview-first: the Source action row appears under the live card instead of a code box.
  if (!(await until(() => !!slug('Source', 'btn-source'), 90))) return 'no Source action (no preview?)'
  ui('invoke', slug('Source', 'btn-source'))
  if (!(await until(() => !!slug('Hide source', 'btn-'), 10))) return 'Source did not open the code block'
  ui('invoke', slug('Hide source', 'btn-'))
  return await until(() => !slug('Hide source', 'btn-') && !!slug('Source', 'btn-'), 10)
})

await test('right-click a conversation and Delete removes it', async () => {
  // A sacrificial conversation with a unique marker: fuzzy search could otherwise match a
  // real conversation, and this test deletes what it finds. Narrow first: virtualised rows
  // scrolled out of view report zero size and refuse the click.
  await newChat()
  type('Reply with exactly: DELETEME-5521'); enter()
  if (!(await until(() => !!slug('copy', 'btn-copy'), 60))) return 'no finished reply'
  await newChat() // a different chat is open while deleting
  ui('set-value', 'SearchBox', 'DELETEME-5521'); await sleep(3000)
  foreground()
  // The row is re-created when its generated title lands; resolve the slug fresh each try.
  let clicked = false
  for (let i = 0; i < 4 && !clicked; i++) {
    const row = slug('DELETEME')
    if (!row) { if (i === 3) { ui('set-value', 'SearchBox', ''); return 'row not found' } await sleep(2000); continue }
    try { ui('click', row, '--right'); clicked = true } catch { await sleep(1500) }
  }
  if (!clicked) { ui('set-value', 'SearchBox', ''); return 'right-click failed (row kept re-rendering)' }
  await sleep(1500)
  const item = slug('Delete conversation', 'mnu-') ?? slug('Delete conversation'); if (!item) return 'no context menu item'
  ui('invoke', item); await sleep(1500)
  // The confirm dialog's primary button is the semantic slug "PrimaryButton", name "Delete".
  const confirm = ui('inspect', '-i').match(/\bPrimaryButton\b/)?.[0] ?? slug('Delete', 'btn-'); if (!confirm) return 'no confirm dialog'
  ui('invoke', confirm); await sleep(1500)
  ui('set-value', 'SearchBox', ''); await sleep(2500)
  return !slug('DELETEME')
})

await test('Settings opens (connection, sounds, notifications, jobs, skills) and Back returns', async () => {
  ui('invoke', 'Settings'); await sleep(2500)
  const ok = find('CONNECTION') && find('SOUNDS') && find('NOTIFICATIONS') && find('SKILLS')
  ui('invoke', 'Back'); await sleep(1500)
  return ok && find('Search conversations')
})

await test('narrow window collapses the sidebar', async () => {
  // Physical pixels: the display is 200%-scaled, so 900 DIP is 1800 px.
  ps(`Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class W{[DllImport("user32.dll")]public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int ht,bool r);}'; $p=Get-Process Hermes | Where-Object { $_.MainWindowTitle -eq 'Interfrange' } | Select-Object -First 1; [W]::MoveWindow($p.MainWindowHandle,50,50,700,800,$true)`)
  await sleep(2500)
  const narrow = !find('Search conversations')
  ps(`Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class W2{[DllImport("user32.dll")]public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int ht,bool r);}'; $p=Get-Process Hermes | Where-Object { $_.MainWindowTitle -eq 'Interfrange' } | Select-Object -First 1; [W2]::MoveWindow($p.MainWindowHandle,50,50,2000,1200,$true)`)
  await sleep(2500)
  return narrow && find('Search conversations')
})

// ---------------------------------------------------------------- failure and recovery
// These two kill the bridge; the suite's normal mode keeps the user's detached bridge alive.
if (KEEP_BRIDGE) {
  skip('dead bridge: sending gives a plain message, not a crash')
  skip('after the bridge comes back, the same app sends again')
} else {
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
}

await cleanupSessions()
const failed = results.filter(r => !r.ok)
const skipped = results.filter(r => r.skipped).length
console.log(`\n${results.length - failed.length}/${results.length} passed${skipped ? ` (${skipped} skipped)` : ''}`)
if (failed.length) console.log('failed:', failed.map(f => f.name).join('; '))
process.exit(failed.length ? 1 : 0)
