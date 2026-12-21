import { create, OpenTunnelStorage } from '@opentunnel/client'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import QRCode from 'qrcode'
import { Access } from './access.js'
import { gateway } from './gateway.js'
import { pairingMatrix } from './qr.js'

const desktop = process.argv[2] === '--desktop'
function display(message: string, extra = {}) {
  console.log(desktop ? JSON.stringify({ message, ...extra }) : message)
}

async function localBridge() {
  const port = 8788
  const base = `http://127.0.0.1:${port}`
  const root = process.env.HERMES_COMPANION_DIR || join(homedir(), '.hermes-companion')
  const token = process.env.HERMES_FRANGE_TOKEN || JSON.parse(await readFile(join(root, 'bridge.json'), 'utf8')).token
  if (typeof token !== 'string' || !token.trim()) throw Error()
  const options = { redirect: 'error', signal: AbortSignal.timeout(8000) } as const
  const health = await fetch(`${base}/health`, options)
  const state = await health.json()
  if (!health.ok || state.service !== 'hermes-native-frange' || !state.ok || !state.gateway) throw Error()
  const response = await fetch(`${base}/api/bots`, { ...options, headers: { authorization: `Bearer ${token}` } })
  if (!response.ok || !Array.isArray((await response.json()).bots)) throw Error()
  return { port, token }
}

function invite(origin: string, access: Access) {
  const url = `${origin}/#join=${access.invite()}`
  if (!desktop) {
    QRCode.toString(url, { type: 'terminal', small: true }, (error, qr) => {
      if (error) display('Could not draw the code.')
      else console.log(qr)
    })
    return
  }
  display('Scan within five minutes using the app or phone camera.', { qr: pairingMatrix(url), ...access.status })
}

async function main() {
  if (process.argv[2] === '--check') {
    const bridge = await localBridge()
    const service = await gateway(new Access(() => {}), bridge)
    const client = create({ store: OpenTunnelStorage.memory(), api: 'https://opentunnel.xyz' })
    try {
      // Initialize the packaged SDK without registering a tunnel or touching its real profile.
      await client.profile.list()
      const origin = service.bind(`http://${service.target}`)
      const page = await fetch(origin, { redirect: 'error' })
      if (!page.ok || !(await page.text()).includes('id="root"')) throw Error()
      const privateRead = await fetch(`${origin}/api/bots`, { redirect: 'error' })
      if (privateRead.status !== 401) throw Error()
      display('Local Hermes health, authenticated read, SDK and device gateway passed. No public route opened.')
    } finally {
      service.close()
      await client.dispose()
    }
    return
  }
  if (!desktop && (!process.stdin.isTTY || !process.stdout.isTTY)) throw Error()
  const input = createInterface({ input: process.stdin })
  const controller = new AbortController()
  input.on('close', () => controller.abort())
  input.on('SIGINT', () => input.close())
  process.once('SIGTERM', () => input.close())
  const lines = input[Symbol.asyncIterator]()
  display('Open a public OpenTunnel address for this PC? Approved devices can read chats, send prompts and approve work. Type enable to start.')
  if ((await lines.next()).value !== 'enable') { input.close(); return }
  const access = new Access(() => {
    const status = access.status
    const summary = status.waiting ? (desktop ? 'A phone is waiting for approval.' : 'Enter the six digits on your phone, or type deny.') :
      `Devices: ${status.devices.map(d => d.id).join(', ') || 'none'}.` + (desktop ? '' : ' Commands: pair, revoke NUMBER, stop.')
    display(summary, status)
  })
  display('Checking the local Hermes gateway...')
  const bridge = await localBridge()
  if (controller.signal.aborted) return
  const service = await gateway(access, bridge)
  const client = create({ api: 'https://opentunnel.xyz' })
  try {
    display('Connecting to OpenTunnel...')
    const name = `if-${randomBytes(10).toString('hex')}`
    const connection = await client.tunnel.connect({
      profile: 'interfrange', routes: { [name]: service.target }, signal: controller.signal,
      onRouteConflict: 'fail',
      onEvent(event) {
        if (event.type === 'disconnected') display('Tunnel disconnected. Reconnecting...')
        if (event.type === 'connected') display('Tunnel connected.')
      },
    })
    void connection.closed.then(() => input.close(), () => input.close())
    const origin = service.bind(connection.urls[name])
    invite(origin, access)
    while (!controller.signal.aborted) {
      const line = await lines.next()
      if (line.done || line.value === 'stop') break
      const command = line.value.trim()
      if (command === 'pair') {
        if (access.status.devices.length < 8) invite(origin, access)
        else display('Revoke a device first.')
      } else if (command === 'deny' || /^\d{6}$/.test(command)) {
        display(access.decide(command) ? 'Code matched. Waiting for phone.' : 'Not approved. Request a fresh code.')
      } else if (/^revoke [0-9]+$/.test(command)) {
        if (!access.revoke(Number(command.slice(7)))) display('Device not found.')
      } else display('Commands: pair, deny, revoke NUMBER, stop.')
    }
  } finally {
    service.close()
    controller.abort()
    input.close()
    await client.dispose()
  }
}

main().catch(() => {
  display('Remote connection failed. Check Node, the local gateway and OpenTunnel availability.')
  process.exit(1)
})
