import type { BridgeClient, SessionRow } from '../data/index.js'

export function activityTime(row: SessionRow) {
  return Math.max(...[row.last_active_at, row.last_activity_at, row.last_active, row.started_at].map(value =>
    !value || !Number.isFinite(value) ? 0 : value < 1e12 ? value * 1000 : value))
}

export function activityLabel(row: SessionRow, now = Date.now()) {
  const time = activityTime(row)
  if (!time) return ''
  const minutes = Math.floor((now - time) / 60000)
  if (minutes < 1) return 'Now'
  if (minutes < 60) return `${minutes}m`
  const date = new Date(time)
  const today = new Date(now)
  if (date.toDateString() === today.toDateString()) return `${Math.floor(minutes / 60)}h`
  today.setDate(today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return 'Yesterday'
  const month = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[date.getMonth()]
  return `${month} ${date.getDate()}` + (date.getFullYear() === new Date(now).getFullYear() ? '' : ` ${date.getFullYear()}`)
}

// A bridge page can be older than the turn just accepted. Keep local activity
// until the stored row catches up, without bumping threads just for opening them.
export function recentSessions(page: SessionRow[], recent: SessionRow[], query = '') {
  const rows = new Map(page.map(row => [row.id, row]))
  for (const item of recent) {
    const stored = rows.get(item.id)
    if (!stored && query) continue
    if (stored && activityTime(stored) >= activityTime(item)) continue
    rows.set(item.id, { ...item, ...stored, title: stored?.title || item.title, last_active_at: activityTime(item) })
  }
  return [...rows.values()].sort((a, b) => activityTime(b) - activityTime(a))
}

// Inserting a thread at the top moves the page boundary. Refresh the same
// number of pages with fresh cursors instead of splicing at a fixed offset.
export async function sessionRange(client: Pick<BridgeClient, 'sessions'>, pages: number, query: string, current: () => boolean) {
  const rows = new Map<string, SessionRow>()
  let cursor: string | undefined
  let loaded = 0
  do {
    const page = await client.sessions(50, cursor, query || undefined)
    if (!current()) return
    for (const row of page.sessions) if (row.id) rows.set(row.id, row)
    cursor = page.next_cursor
    loaded++
  } while (cursor && loaded < pages)
  return { sessions: [...rows.values()], cursor, pages: loaded }
}
