/** Local attach: `hermes gateway attach --start --json` mints a single-use WebSocket ticket. */
import { execFile } from 'node:child_process'
import type { GatewayConnection } from '@hermes-companion/gateway/client'

export function attachGateway(): Promise<GatewayConnection> {
  return new Promise((resolve, reject) => {
    execFile(
      'hermes',
      ['gateway', 'attach', '--start', '--json'],
      { timeout: 30_000, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(`hermes gateway attach failed: ${err.message}\n${stderr.slice(0, 400)}`))
        try {
          const line = stdout.trim().split('\n').pop()!
          const data = JSON.parse(line)
          if (data.state !== 'ready') {
            return reject(new Error(`gateway not attachable: state=${data.state} reason=${data.reason_code ?? 'none'} detail=${data.detail ?? ''}`))
          }
          resolve({
            url: data.url,
            protocols: data.protocols,
            profile_id: data.endpoint.profile_id,
            instance_id: data.endpoint.instance_id,
          })
        } catch (e) {
          reject(new Error(`attach output parse failed: ${(e as Error).message}`))
        }
      },
    )
  })
}
