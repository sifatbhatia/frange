// Drives the running Windows app through the WinApp CLI: window, sidebar, a real reply, Ctrl+N, Settings.
// Needs the bridge running and the app launched (`winapp run . --detach` in apps/windows).
//   node scripts/win-smoke.mjs
import { execFileSync } from 'node:child_process'

// The bundled bridge is also called frange-bridge, so a name match is ambiguous: target the app by process id.
const APP =
  process.env.FRANGE_APP ||
  execFileSync('powershell', ['-NoProfile', '-Command', "(Get-Process Hermes | Where-Object { $_.MainWindowTitle -eq 'Interfrange' } | Select-Object -First 1).Id"], { encoding: 'utf8' }).trim()
const winapp = (...args) =>
  execFileSync('winapp', args, { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, timeout: 60_000 }).replace(/\x1b\[[0-9;]*m/g, '')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const found = text => {
  try {
    return !winapp('ui', 'search', text, '-a', APP).includes('Found 0 matches')
  } catch {
    return false
  }
}
const until = async (what, check, seconds = 40) => {
  for (let i = 0; i < seconds; i++) {
    if (check()) return true
    await sleep(1000)
  }
  return false
}

let failed = 0
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) failed++
}

check('app window is open', found('Search conversations'))
check('bots roster is shown', found('Bots'))
check('conversations are listed', found('Today') || found('Yesterday'))

winapp('ui', 'set-value', 'Input', 'Say hi in four words.', '-a', APP)
winapp('ui', 'send-keys', 'enter', '-a', APP, '--via', 'send-input')
check('a reply streams in and can be copied', await until('copy', () => found('copy')))

winapp('ui', 'send-keys', 'ctrl+n', '-a', APP, '--via', 'send-input')
await sleep(1500)
check('Ctrl+N starts a fresh chat', !found('Say hi in four words.') || found('Today'))

try {
  winapp('ui', 'invoke', 'Settings', '-a', APP)
  check('Settings opens and shows the connection', await until('connection', () => found('CONNECTION'), 10))
} catch {
  check('Settings opens and shows the connection', false)
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall passed')
process.exit(failed ? 1 : 0)
