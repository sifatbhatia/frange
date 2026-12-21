// UI test, not headless. Use an isolated instance paired to a mock bridge.
//   $env:FRANGE_APP = '<test PID>'; node scripts/win-smoke.mjs --background
import { execFileSync } from 'node:child_process'

// Never rediscover a different window if the test process exits.
const APP = process.env.FRANGE_APP
if (!APP || !/^[1-9]\d*$/.test(APP)) throw new Error('Set FRANGE_APP to the PID of an isolated test instance.')
const winapp = (...args) =>
  execFileSync('winapp', args, { windowsHide: true, encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, timeout: 60_000 }).replace(/\x1b\[[0-9;]*m/g, '')
const invoke = id => winapp('ui', 'invoke', id, '--type', 'Button', '--action', 'invoke', '-a', APP)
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

if (!found('SearchBox') || !found('NewChatButton')) throw new Error('Test instance unavailable or sidebar closed.')
check('app window is open', true)
check('bots roster is shown', found('Bots'))
check('conversation list is available', found('SessionList'))

invoke('NewChatButton')
if (!await until('composer', () => found('Input') && !found('copy') && !found('StopMessageButton'), 10)) {
  throw new Error('Could not confirm an empty test conversation.')
}
winapp('ui', 'set-value', 'Input', 'Say hi in four words.', '-a', APP)
invoke('SendMessageButton')
check('a reply streams in and can be copied', await until('copy', () => found('copy') && !found('StopMessageButton')))

invoke('NewChatButton')
check('New chat starts a fresh chat', await until('composer', () => found('Input') && !found('Say hi in four words.') && !found('copy'), 10))

try {
  invoke('OpenSettingsButton')
  check('Settings opens and shows the connection', await until('connection', () => found('SettingsConnectionHeading'), 10))
} catch (error) {
  console.error(error.message)
  check('Settings opens and shows the connection', false)
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall passed')
process.exit(failed ? 1 : 0)
