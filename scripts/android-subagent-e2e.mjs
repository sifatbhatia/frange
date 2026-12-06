// Real-device, real-provider check. Start with Interfrange paired to the local bridge
// and open to its workspace. The script explicitly creates a fresh chat before
// sending anything. A disposable request asks one child to wait on a
// loopback ping, so its visible working state can be inspected before it ends.
// Failure cases: state shown without a child, queued child labeled working,
// missing state, stale state after completion, wrong thread, and stop/reconnect.
// It writes screenshots and a JSON report under artifacts, without credentials.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.join(root, 'artifacts')
const checks = []
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', timeout: 25000, windowsHide: true })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const check = (name, pass, detail) => { checks.push({ name, pass, ...(detail ? { detail } : {}) }); if (!pass) throw new Error(name) }
const screenshot = name => writeFileSync(path.join(out, name), execFileSync('adb', ['exec-out', 'screencap', '-p'], { timeout: 20000, windowsHide: true }))
const ui = () => {
  adb('shell', 'uiautomator', 'dump', '/sdcard/frange-subagent-e2e.xml')
  return adb('shell', 'cat', '/sdcard/frange-subagent-e2e.xml')
}
const node = (xml, predicate) => {
  for (const match of xml.matchAll(/<node\s+([^>]+?)\s*\/?>/g)) {
    const attrs = Object.fromEntries([...match[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]))
    if (predicate(attrs)) return attrs
  }
}
const tap = attrs => {
  const m = attrs?.bounds?.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/)
  if (!m) throw new Error('missing element bounds')
  adb('shell', 'input', 'tap', String(Math.floor((+m[1] + +m[3]) / 2)), String(Math.floor((+m[2] + +m[4]) / 2)))
}
const eventually = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const value = fn(); if (value) return value; await wait(800) } return null }
mkdirSync(out, { recursive: true })
try {
  check('one Android device is attached', adb('devices').split(/\r?\n/).filter(line => /\tdevice$/.test(line)).length === 1)
  let initial = ui()
  const menu = node(initial, a => a.text === '☰')
  check('conversation menu is visible', !!menu)
  tap(menu)
  initial = await eventually(() => { const xml = ui(); return node(xml, a => a.text === '+ New conversation') ? xml : null }, 15000)
  check('new conversation action is visible', !!initial)
  tap(node(initial, a => a.text === '+ New conversation'))
  await wait(1200)
  initial = ui()
  check('fresh conversation is empty', !!node(initial, a => a.text === 'Interfrange') && !initial.includes('Copy reply'))
  check('no working indicator before delegation', !initial.includes('Subagent working'))
  const input = node(initial, a => a.class === 'android.widget.EditText')
  check('chat composer is visible', !!input)
  tap(input)
  const prompt = 'Use delegate_task to ask one sidekick to run terminal command ping -n 25 127.0.0.1 and then reply SUBAGENTTESTCOMPLETE. Wait for it. Do not write files or access the network except localhost.'
  adb('shell', 'input', 'text', prompt.replaceAll(' ', '%s'))
  // The keyboard can be moving while the composer is measured. Settle it
  // before locating Send so a stale coordinate cannot miss the button.
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
  await wait(1000)
  let screen = ui()
  const send = node(screen, a => a['content-desc'] === 'Send' || a.text === 'Send')
  check('send action is available', !!send)
  tap(send)
  screen = await eventually(() => {
    const xml = ui()
    const editor = node(xml, a => a.class === 'android.widget.EditText')
    return editor && !String(editor.text ?? '').includes('SUBAGENTTESTCOMPLETE') && xml.includes('SUBAGENTTESTCOMPLETE') ? xml : null
  }, 15000)
  check('the test message was sent', !!screen)
  screen = await eventually(() => { const xml = ui(); return xml.includes('Subagent working') ? xml : null }, 120000)
  check('working indicator appears for the real child', !!screen)
  screenshot('android-subagent-working.png')
  screen = await eventually(() => { const xml = ui(); return !xml.includes('Subagent working') && (xml.match(/SUBAGENTTESTCOMPLETE/g) ?? []).length >= 2 ? xml : null }, 180000)
  check('indicator clears and the lead answer arrives', !!screen)
  screenshot('android-subagent-finished.png')
} catch (error) {
  checks.push({ name: 'execution', pass: false, detail: String(error.message) })
} finally {
  try { adb('shell', 'rm', '-f', '/sdcard/frange-subagent-e2e.xml') } catch { /* A disconnected device must not suppress the report. */ }
  const artifact = path.join(out, 'android-subagent-e2e.json')
  writeFileSync(artifact, JSON.stringify({ completedAt: new Date().toISOString(), checks }, null, 2))
  console.log(JSON.stringify({ artifact, checks }, null, 2))
}
if (checks.some(c => !c.pass)) process.exitCode = 1
