/**
 * Read-only local Kanban projection for the Automation surface.
 *
 * Interim host-specific capability until the Hermes gateway exposes a canonical
 * kanban.* RPC facade. Never writes to kanban.db, never migrates schemas, never
 * accepts client-supplied filesystem paths, and never exposes raw host paths.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export type AutomationGroup =
  | 'scheduled'
  | 'running'
  | 'needs_you'
  | 'review'
  | 'done'
  | 'paused'

export interface KanbanBoardSummary {
  slug: string
  name: string
  description: string
  archived: boolean
  taskCount: number
  archivedCount: number
  error: string | null
}

export interface KanbanAutomationItem {
  kind: 'kanban'
  id: string
  boardSlug: string
  boardName: string
  taskId: string
  title: string
  group: AutomationGroup
  needsAttention: boolean
  status: string
  assignee: string | null
  priority: number
  createdAt: number
  startedAt: number | null
  completedAt: number | null
  consecutiveFailures: number
  lastFailureError: string | null
  blockKind: string | null
  parentIds: string[]
  childIds: string[]
  sessionId: string | null
  actions: []
}

export interface KanbanTaskRunSummary {
  id: number
  profile: string | null
  status: string
  outcome: string | null
  startedAt: number
  endedAt: number | null
  summary: string | null
  error: string | null
}

export interface KanbanTaskDetail extends KanbanAutomationItem {
  body: string | null
  result: string | null
  createdBy: string | null
  workspaceKind: string
  branchName: string | null
  modelOverride: string | null
  providerOverride: string | null
  skills: string[]
  runs: KanbanTaskRunSummary[]
}

export interface KanbanReadResult {
  available: boolean
  error: string | null
  boards: KanbanBoardSummary[]
  items: KanbanAutomationItem[]
}

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/

export function isValidBoardSlug(slug: string): boolean {
  return slug === 'default' || SLUG_RE.test(slug)
}

export function resolveHermesHome(override?: string): string {
  if (override && override.trim()) return override.trim()
  if (process.env.FRANGE_HERMES_HOME?.trim()) return process.env.FRANGE_HERMES_HOME.trim()
  if (process.env.HERMES_HOME?.trim()) return process.env.HERMES_HOME.trim()
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
    return path.join(localAppData, 'hermes')
  }
  return path.join(os.homedir(), '.hermes')
}

export function mapKanbanStatusToGroup(status: string): AutomationGroup {
  switch (status.toLowerCase()) {
    case 'scheduled':
      return 'scheduled'
    case 'running':
      return 'running'
    case 'blocked':
    case 'triage':
      return 'needs_you'
    case 'review':
      return 'review'
    case 'done':
    case 'archived':
      return 'done'
    case 'todo':
    case 'ready':
    default:
      return 'paused'
  }
}

interface DiscoveredBoard {
  slug: string
  name: string
  description: string
  archived: boolean
  dbPath: string
}

function discoverBoards(hermesHome: string): DiscoveredBoard[] {
  const boards: DiscoveredBoard[] = []
  const defaultDb = path.join(hermesHome, 'kanban.db')
  if (fs.existsSync(defaultDb)) {
    boards.push({
      slug: 'default',
      name: 'Default',
      description: '',
      archived: false,
      dbPath: defaultDb,
    })
  }
  const boardsDir = path.join(hermesHome, 'kanban', 'boards')
  if (fs.existsSync(boardsDir)) {
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(boardsDir, { withFileTypes: true })
    } catch {
      entries = []
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const slug = entry.name
      if (!SLUG_RE.test(slug) || slug === 'default') continue
      const dir = path.join(boardsDir, slug)
      const dbPath = path.join(dir, 'kanban.db')
      if (!fs.existsSync(dbPath)) continue
      let name = slug
      let description = ''
      let archived = false
      const metaPath = path.join(dir, 'board.json')
      if (fs.existsSync(metaPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>
          if (typeof meta.name === 'string' && meta.name.trim()) name = meta.name.trim()
          if (typeof meta.description === 'string') description = meta.description
          if (typeof meta.archived === 'boolean') archived = meta.archived
        } catch {
          // Malformed board.json should not block reading the board DB.
        }
      }
      boards.push({ slug, name, description, archived, dbPath })
    }
  }
  return boards
}

function tableNames(db: DatabaseSync): Set<string> {
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name?: unknown }>
  return new Set(rows.map(r => String(r.name ?? '')))
}

function columnNames(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: unknown }>
  return new Set(rows.map(r => String(r.name ?? '')))
}

function strOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function parseSkills(v: unknown): string[] {
  if (typeof v !== 'string' || !v.trim()) return []
  try {
    const parsed = JSON.parse(v)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function loadLinks(db: DatabaseSync, tables: Set<string>): { parents: Map<string, string[]>; children: Map<string, string[]> } {
  const parents = new Map<string, string[]>()
  const children = new Map<string, string[]>()
  if (!tables.has('task_links')) return { parents, children }
  const cols = columnNames(db, 'task_links')
  if (!cols.has('parent_id') || !cols.has('child_id')) return { parents, children }
  const rows = db.prepare('SELECT parent_id, child_id FROM task_links').all() as Array<{ parent_id?: unknown; child_id?: unknown }>
  for (const r of rows) {
    const p = strOrNull(r.parent_id)
    const c = strOrNull(r.child_id)
    if (!p || !c) continue
    const pList = parents.get(c) ?? []
    pList.push(p)
    parents.set(c, pList)
    const cList = children.get(p) ?? []
    cList.push(c)
    children.set(p, cList)
  }
  return { parents, children }
}

const LIST_TASK_COLUMNS = [
  'id', 'title', 'assignee', 'status', 'priority',
  'created_at', 'started_at', 'completed_at',
  'consecutive_failures', 'last_failure_error', 'block_kind', 'session_id',
] as const

const DETAIL_TASK_COLUMNS = [
  ...LIST_TASK_COLUMNS,
  'body', 'result', 'created_by', 'workspace_kind', 'branch_name',
  'model_override', 'provider_override', 'skills',
] as const

function projectTaskRow(
  board: DiscoveredBoard,
  row: Record<string, unknown>,
  parents: Map<string, string[]>,
  children: Map<string, string[]>,
): KanbanAutomationItem {
  const taskId = String(row.id ?? '')
  const status = String(row.status ?? 'todo')
  const group = mapKanbanStatusToGroup(status)
  const consecutiveFailures = numOrNull(row.consecutive_failures) ?? 0
  const lastFailureError = strOrNull(row.last_failure_error)
  const needsAttention =
    group === 'needs_you' ||
    group === 'review' ||
    consecutiveFailures > 0 ||
    lastFailureError !== null

  return {
    kind: 'kanban',
    id: `kanban:${board.slug}:${taskId}`,
    boardSlug: board.slug,
    boardName: board.name,
    taskId,
    title: String(row.title ?? taskId),
    group,
    needsAttention,
    status,
    assignee: strOrNull(row.assignee),
    priority: numOrNull(row.priority) ?? 0,
    createdAt: numOrNull(row.created_at) ?? 0,
    startedAt: numOrNull(row.started_at),
    completedAt: numOrNull(row.completed_at),
    consecutiveFailures,
    lastFailureError,
    blockKind: strOrNull(row.block_kind),
    parentIds: parents.get(taskId) ?? [],
    childIds: children.get(taskId) ?? [],
    sessionId: strOrNull(row.session_id),
    actions: [],
  }
}

export function readKanbanAutomation(options?: {
  hermesHome?: string
  includeArchived?: boolean
}): KanbanReadResult {
  const hermesHome = resolveHermesHome(options?.hermesHome)
  const includeArchived = Boolean(options?.includeArchived)

  if (!fs.existsSync(hermesHome)) {
    return {
      available: false,
      error: 'Hermes data directory not found on this host.',
      boards: [],
      items: [],
    }
  }

  const discovered = discoverBoards(hermesHome)
  const boards: KanbanBoardSummary[] = []
  const items: KanbanAutomationItem[] = []
  let readableBoards = 0

  for (const board of discovered) {
    let db: DatabaseSync | null = null
    try {
      db = new DatabaseSync(board.dbPath, { readOnly: true })
      const tables = tableNames(db)
      if (!tables.has('tasks')) {
        boards.push({
          slug: board.slug,
          name: board.name,
          description: board.description,
          archived: board.archived,
          taskCount: 0,
          archivedCount: 0,
          error: 'tasks table not found',
        })
        continue
      }
      const cols = columnNames(db, 'tasks')
      const selectCols = LIST_TASK_COLUMNS.filter(c => cols.has(c))
      if (!selectCols.includes('id') || !selectCols.includes('title') || !selectCols.includes('status')) {
        boards.push({
          slug: board.slug,
          name: board.name,
          description: board.description,
          archived: board.archived,
          taskCount: 0,
          archivedCount: 0,
          error: 'incompatible kanban schema',
        })
        continue
      }

      const { parents, children } = loadLinks(db, tables)
      const orderBy = cols.has('created_at') ? ' ORDER BY created_at DESC' : ''
      const rows = db.prepare(`SELECT ${selectCols.join(', ')} FROM tasks${orderBy}`).all() as Record<string, unknown>[]

      let taskCount = 0
      let archivedCount = 0
      for (const row of rows) {
        const isArchived = String(row.status ?? '').toLowerCase() === 'archived'
        if (isArchived) archivedCount++
        else taskCount++
        if (!isArchived || includeArchived) {
          items.push(projectTaskRow(board, row, parents, children))
        }
      }

      readableBoards++
      boards.push({
        slug: board.slug,
        name: board.name,
        description: board.description,
        archived: board.archived,
        taskCount,
        archivedCount,
        error: null,
      })
    } catch (e) {
      boards.push({
        slug: board.slug,
        name: board.name,
        description: board.description,
        archived: board.archived,
        taskCount: 0,
        archivedCount: 0,
        error: (e as Error).message,
      })
    } finally {
      try {
        db?.close()
      } catch {
        // ignore close error
      }
    }
  }

  return {
    available: discovered.length === 0 || readableBoards > 0,
    error: discovered.length > 0 && readableBoards === 0 ? 'No kanban databases could be read.' : null,
    boards,
    items,
  }
}

export function readKanbanTaskDetail(
  boardSlug: string,
  taskId: string,
  options?: { hermesHome?: string },
): { status: 200; detail: KanbanTaskDetail } | { status: 400 | 404 | 502; error: string } {
  if (!isValidBoardSlug(boardSlug)) {
    return { status: 400, error: 'invalid board slug' }
  }
  if (!taskId || taskId.length > 128) {
    return { status: 400, error: 'invalid task id' }
  }

  const hermesHome = resolveHermesHome(options?.hermesHome)
  const board = discoverBoards(hermesHome).find(b => b.slug === boardSlug)
  if (!board) {
    return { status: 404, error: `board "${boardSlug}" not found` }
  }

  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(board.dbPath, { readOnly: true })
    const tables = tableNames(db)
    if (!tables.has('tasks')) {
      return { status: 502, error: 'tasks table not found' }
    }
    const cols = columnNames(db, 'tasks')
    const selectCols = DETAIL_TASK_COLUMNS.filter(c => cols.has(c))
    const row = db.prepare(`SELECT ${selectCols.join(', ')} FROM tasks WHERE id = ?`).get(taskId) as Record<string, unknown> | undefined
    if (!row) {
      return { status: 404, error: `task "${taskId}" not found` }
    }

    const { parents, children } = loadLinks(db, tables)
    const base = projectTaskRow(board, row, parents, children)

    const runs: KanbanTaskRunSummary[] = []
    if (tables.has('task_runs')) {
      const rCols = columnNames(db, 'task_runs')
      const wanted = ['id', 'profile', 'status', 'outcome', 'started_at', 'ended_at', 'summary', 'error'].filter(c => rCols.has(c))
      if (wanted.includes('id') && wanted.includes('status') && rCols.has('task_id')) {
        const runRows = db
          .prepare(`SELECT ${wanted.join(', ')} FROM task_runs WHERE task_id = ? ORDER BY id DESC LIMIT 20`)
          .all(taskId) as Record<string, unknown>[]
        for (const r of runRows) {
          runs.push({
            id: numOrNull(r.id) ?? 0,
            profile: strOrNull(r.profile),
            status: String(r.status ?? ''),
            outcome: strOrNull(r.outcome),
            startedAt: numOrNull(r.started_at) ?? 0,
            endedAt: numOrNull(r.ended_at),
            summary: strOrNull(r.summary),
            error: strOrNull(r.error),
          })
        }
      }
    }

    return {
      status: 200,
      detail: {
        ...base,
        body: strOrNull(row.body),
        result: strOrNull(row.result),
        createdBy: strOrNull(row.created_by),
        workspaceKind: strOrNull(row.workspace_kind) ?? 'scratch',
        branchName: strOrNull(row.branch_name),
        modelOverride: strOrNull(row.model_override),
        providerOverride: strOrNull(row.provider_override),
        skills: parseSkills(row.skills),
        runs,
      },
    }
  } catch (e) {
    return { status: 502, error: (e as Error).message }
  } finally {
    try {
      db?.close()
    } catch {
      // ignore
    }
  }
}
