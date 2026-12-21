import type { SubagentRow } from '../data/index.js'

export function isActive(row: SubagentRow): boolean {
  return row.status === 'running' || row.status === 'queued'
}

export function elapsedLabel(seconds: number): string {
  seconds = Math.max(0, Math.floor(seconds))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
}

/** Sequential polling: the next tick is scheduled only after the previous
 *  task settles, so slow bridges never see overlapping requests. */
export function startPolling(task: () => Promise<unknown>, interval = 3000): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const tick = () => {
    void task().finally(() => {
      if (!stopped) timer = setTimeout(tick, interval)
    })
  }
  tick()
  return () => {
    stopped = true
    if (timer !== undefined) clearTimeout(timer)
  }
}
