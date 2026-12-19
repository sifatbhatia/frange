import type { BridgeClient } from '../data/index.js'
import { retriableOpen } from './reopen.js'

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Attach a note to the running turn. Anything but an explicit queue ack is a failure. */
export async function queueSteer(client: Pick<BridgeClient, 'steer'>, id: string, text: string): Promise<void> {
  const response = await client.steer(id, text)
  if (response?.status !== 'queued') {
    throw new Error(response?.reason || 'This turn cannot take a note. Stop it, then send again.')
  }
}

/**
 * Interrupt once, then watch the thread until it actually stops. No mutation is ever
 * retried. Resolves true only when the thread is confirmed stopped and the caller is
 * still current; false when the conversation changed underneath. Throws on timeout.
 */
export async function interruptAndWait(
  client: Pick<BridgeClient, 'interrupt' | 'openThread'>,
  id: string,
  current: () => boolean,
): Promise<boolean> {
  const ack = await client.interrupt(id)
  if (ack?.ok !== true) throw new Error('The bridge did not confirm the interruption.')
  for (let check = 0; check < 15; check++) {
    if (!current()) return false
    if (check) await sleep(200)
    if (!current()) return false
    try {
      const status = await client.openThread(id, { statusOnly: true })
      if (status?.threadId === id && status.running === false && !status.offlineFallback) return current()
    } catch (error) {
      // A transient read failure is not a refused interrupt. Retry the read only.
      if (!retriableOpen(error)) throw error
    }
  }
  throw new Error('The turn did not stop in time. Try again.')
}
