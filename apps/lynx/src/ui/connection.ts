import type { BridgePhase } from '../brand/motion-state.js'
import { verifyPairing, type BridgeClient, type BridgeConfig } from '../data/index.js'
import { remoteDevice } from '../data/remote.js'

export interface Connection {
  address: string
  phase: BridgePhase
  error: string | null
  reconnect: () => void
  change: () => void
  diagnostics: () => void
  disconnect: () => void
}

// A reconnect supersedes a slow probe, never the running turn or its reader.
export function monitorBridge(client: Pick<BridgeClient, 'health'>, config: BridgeConfig,
  report: (phase: BridgePhase, error: string | null) => void, revoked: () => void) {
  let generation = 0
  let timer: ReturnType<typeof setTimeout>
  let established = false
  let stopped = false
  async function probe(verify: boolean, manual = false) {
    if (stopped) return
    const id = ++generation
    clearTimeout(timer)
    if (verify) report(established || manual ? 'reconnecting' : 'connecting', null)
    try {
      if (verify) await verifyPairing(config)
      else await Promise.race([client.health(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Bridge timed out')), 6000)
      })])
      if (id !== generation) return
      clearTimeout(timer)
      established = true
      report('connected', null)
      timer = setTimeout(() => void probe(false), 10000)
      return true
    } catch (error) {
      if (id !== generation) return
      clearTimeout(timer)
      const status = (error as { status?: number })?.status
      if (status === 401 && remoteDevice(config.token)) {
        stopped = true
        revoked()
        return
      }
      report('disconnected', status === 401 || status === 403
        ? 'Access denied. Check your pairing or change bridge.'
        : 'Cannot reach Hermes. Check the PC and your network.')
      if (status !== 401 && status !== 403) timer = setTimeout(() => void probe(true), 3000)
    }
  }
  void probe(true)
  return {
    reconnect: () => probe(true, true),
    stop() { stopped = true; generation++; clearTimeout(timer) },
  }
}
