/** Local attach: `hermes gateway attach --start --json` mints a single-use WebSocket ticket. */
import { execFile } from 'node:child_process'
import type { GatewayConnection } from '@hermes-companion/gateway/client'

/** `profile` other than the default attaches as that Hermes profile (`hermes -p <profile> gateway attach`). */
export function attachGateway(profile?: string): Promise<GatewayConnection> {
  const scope = profile && profile !== 'default' ? ['-p', profile] : []
  return new Promise((resolve, reject) => {
    execFile(
      'hermes',
      [...scope, 'gateway', 'attach', '--start', '--json'],
      { timeout: 120_000, windowsHide: true, maxBuffer: 1024 * 1024 },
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
