import { execFile } from 'node:child_process'

export interface GatewayRestartCommand {
  command: string
  args: string[]
}

/** Build the platform-specific `hermes gateway restart` invocation. */
export function gatewayRestartCommand(
  platform: NodeJS.Platform = process.platform,
  comSpec = process.env.ComSpec ?? 'cmd.exe',
): GatewayRestartCommand {
  if (platform === 'win32') {
    // pnpm and npm expose `hermes` as a .cmd shim on Windows. Route through
    // cmd.exe with its /c form instead of relying on Node's POSIX executor.
    return { command: comSpec, args: ['/d', '/s', '/c', 'hermes', 'gateway', 'restart'] }
  }
  return { command: 'hermes', args: ['gateway', 'restart'] }
}

async function runGatewayRestart(timeoutMs = 120_000): Promise<void> {
  const { command, args } = gatewayRestartCommand()
  await new Promise<void>((resolve, reject) => {
    execFile(command, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, _stdout, _stderr) => {
      if (err) {
        reject(new Error(`hermes gateway restart failed: ${err.message}`))
        return
      }
      resolve()
    })
  })
}

/** Restart Hermes and wait until the bridge has re-attached. */
export async function restartGateway(gateway: {
  ready: boolean
  onEvent: (handler: (event: { type: string }) => void) => () => void
  client: { on: (event: 'exit', handler: () => void) => unknown; off: (event: 'exit', handler: () => void) => unknown }
}, timeoutMs = 120_000): Promise<void> {
  // Subscribe before launching: reconnection may complete before the CLI exits.
  let ready = false
  let disconnected = !gateway.ready
  const onExit = () => { disconnected = true; ready = false }
  gateway.client.on('exit', onExit)
  const unsubscribe = gateway.onEvent(event => { if (event.type === 'gateway.ready' && disconnected) ready = true })
  const deadline = Date.now() + timeoutMs
  try {
    await runGatewayRestart(timeoutMs)
    while (!ready) {
      if (Date.now() >= deadline) throw new Error('hermes gateway restart timed out waiting for the gateway to reconnect')
      await new Promise(resolve => setTimeout(resolve, Math.min(250, Math.max(1, deadline - Date.now()))))
    }
  } finally {
    unsubscribe()
    gateway.client.off('exit', onExit)
  }
}
