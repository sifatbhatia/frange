import { reconnectDelay, type BridgeClient, type OpenedThread, type PendingPrompt } from '../data/index.js'
import { retriableOpen } from './reopen.js'

// Decides what a dead run stream means. Once the bridge accepted the run
// (RUN_STARTED), the turn lives server-side: a dropped connection or premature
// EOF is a transport loss, not a failed turn, so the UI rehydrates from history
// and keeps watching instead of failing. Before acceptance — or when the bridge
// itself answered with an HTTP error — the send was rejected and stays terminal.
export function runStreamOutcome(accepted: boolean, error: unknown): 'recover' | 'fail' {
  const status = (error as { status?: unknown } | null)?.status
  if (typeof status === 'number') return 'fail'
  return accepted ? 'recover' : 'fail'
}

interface TurnWatch {
  admissionId?: string
  threadId: string
  profile?: string
  recovering: boolean
  current: () => boolean
  prompts: (pending: PendingPrompt[]) => void
  ready: (snapshot: OpenedThread) => void
  failed: () => void
}

// A dropped reader does not end the run. Keep the partial reply in place until
// a live, matching, finished transcript is available, including for bot aliases.
export function watchTurn(client: Pick<BridgeClient, 'openThread' | 'openBot'>, watch: TurnWatch) {
  let stopped = false
  let failures = 0
  const current = () => !stopped && watch.current()
  const read = async (opts: { statusOnly?: boolean; lazyTools?: boolean; admissionId?: string }) => {
    const snapshot = watch.profile
      ? await client.openBot(watch.profile, opts)
      : await client.openThread(watch.threadId, opts)
    if (snapshot?.offlineFallback || snapshot?.threadId !== watch.threadId || typeof snapshot.running !== 'boolean') {
      throw new Error('Live conversation unavailable')
    }
    return snapshot
  }
  const poll = async () => {
    if (!current()) return
    try {
      const admissionId = watch.recovering && !watch.profile ? watch.admissionId : undefined
      const status = await read(admissionId ? { statusOnly: true, admissionId } : { statusOnly: true })
      if (!current()) return
      if (admissionId && status.admissionId !== admissionId) throw new Error('Turn status unavailable')
      if (Array.isArray(status.prompts)) watch.prompts(status.prompts)
      if (!status.running) {
        const full = await read({ lazyTools: true })
        if (!current()) return
        if (!full.running) {
          if (!Array.isArray(full.messages) || !full.messages.length) throw new Error('History is not ready')
          watch.ready(full)
          return
        }
      }
      failures = 0
      timer = setTimeout(poll, 3000)
    } catch (error) {
      if (!current()) return
      if (!retriableOpen(error) || ++failures >= 6) {
        watch.failed()
        return
      }
      timer = setTimeout(poll, reconnectDelay(failures))
    }
  }
  let timer = setTimeout(poll, watch.recovering ? reconnectDelay(0) : 3000)
  return () => { stopped = true; clearTimeout(timer) }
}
