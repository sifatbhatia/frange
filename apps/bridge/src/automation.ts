/**
 * Automation & workflows HTTP routes (`/api/automation*`).
 *
 * Unifies gateway-backed cron jobs (`cron.manage`) with local read-only kanban
 * boards (`automation-kanban.ts`) into a single list-first response without
 * faking state, hiding partial failures, or writing to kanban.db.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { CronJobRow, CronManageResult } from '@hermes-companion/gateway/contract'
import {
  readKanbanAutomation,
  readKanbanTaskDetail,
  type AutomationGroup,
  type KanbanAutomationItem,
  type KanbanBoardSummary,
} from './automation-kanban.js'

export interface AutomationRpcGateway {
  rpc<T = unknown>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T>
}

export interface AutomationDeps {
  core: {
    gateway: AutomationRpcGateway
    readCache?: {
      get<T>(key: string, freshMs: number, staleMs: number, load: () => Promise<T>): Promise<T>
      invalidate(prefix: string): void
    }
  }
  readBody: (req: IncomingMessage, maxBytes?: number) => Promise<string>
  json: (res: ServerResponse, status: number, body: unknown) => void
  hermesHome?: string
}

export interface AutomationSourceStatus {
  available: boolean
  mode: 'gateway' | 'local-readonly'
  scoped?: string | null
  gatewayRunning?: boolean | null
  error: string | null
}

export interface CronAutomationItem {
  kind: 'cron'
  id: string
  jobId: string
  title: string
  group: AutomationGroup
  needsAttention: boolean
  enabled: boolean
  state: string
  schedule: string
  repeat: string | null
  deliver: string | null
  nextRunAt: string | null
  lastRunAt: string | null
  lastStatus: string | null
  lastError: string | null
  promptPreview: string | null
  skills: string[]
  continuity: boolean
  scopedProfile: string | null
  actions: Array<'pause' | 'resume' | 'remove'>
}

export type AutomationItem = CronAutomationItem | KanbanAutomationItem

export interface AutomationListResponse {
  items: AutomationItem[]
  sources: {
    cron: AutomationSourceStatus
    kanban: AutomationSourceStatus
  }
  boards: KanbanBoardSummary[]
}

const CRON_ALLOWED_KEYS: Record<string, string[]> = {
  list: ['action', 'include_disabled', 'profile'],
  add: ['action', 'name', 'schedule', 'prompt', 'repeat', 'continuity', 'deliver', 'profile'],
  remove: ['action', 'job_id', 'name', 'profile'],
  pause: ['action', 'job_id', 'name', 'profile'],
  resume: ['action', 'job_id', 'name', 'profile'],
}

function nonEmptyString(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null
}

export function projectCronRow(row: CronJobRow, scopedProfile: string | null): CronAutomationItem {
  const jobId = String(row.job_id ?? '')
  const paused = row.enabled === false || String(row.state ?? '').toLowerCase() === 'paused'
  const lastError =
    nonEmptyString(row.last_error) ??
    nonEmptyString(row.last_fire_error) ??
    nonEmptyString(row.last_delivery_error)
  const group: AutomationGroup = paused ? 'paused' : 'scheduled'
  const skills = Array.isArray(row.skills)
    ? row.skills.filter((s): s is string => typeof s === 'string' && s.length > 0)
    : nonEmptyString(row.skill)
      ? [nonEmptyString(row.skill)!]
      : []

  return {
    kind: 'cron',
    id: `cron:${jobId}`,
    jobId,
    title: nonEmptyString(row.name) ?? jobId,
    group,
    needsAttention: lastError !== null,
    enabled: !paused,
    state: nonEmptyString(row.state) ?? (paused ? 'paused' : 'active'),
    schedule: nonEmptyString(row.schedule) ?? '',
    repeat: row.repeat != null ? String(row.repeat) : null,
    deliver: nonEmptyString(row.deliver),
    nextRunAt: nonEmptyString(row.next_run_at),
    lastRunAt: nonEmptyString(row.last_run_at),
    lastStatus: nonEmptyString(row.last_status),
    lastError,
    promptPreview: nonEmptyString(row.prompt_preview),
    skills,
    continuity: Boolean(row.continuity),
    scopedProfile,
    actions: [paused ? 'resume' : 'pause', 'remove'],
  }
}

async function listCronSafe(
  gateway: AutomationRpcGateway,
  profile: string | null,
): Promise<{
  status: AutomationSourceStatus
  jobs: CronJobRow[]
  items: CronAutomationItem[]
  raw: CronManageResult | null
}> {
  const baseParams: Record<string, unknown> = { action: 'list', include_disabled: true }
  try {
    let result: CronManageResult
    if (profile) {
      try {
        result = await gateway.rpc<CronManageResult>('cron.manage', { ...baseParams, profile }, 60_000)
      } catch (e) {
        if ((e as Error).message.toLowerCase().includes('profile_mismatch')) {
          result = await gateway.rpc<CronManageResult>('cron.manage', baseParams, 60_000)
        } else {
          throw e
        }
      }
    } else {
      result = await gateway.rpc<CronManageResult>('cron.manage', baseParams, 60_000)
    }

    if (result.error || result.success === false) {
      return {
        status: {
          available: false,
          mode: 'gateway',
          scoped: nonEmptyString(result.scoped),
          gatewayRunning: typeof result.gateway_running === 'boolean' ? result.gateway_running : null,
          error: nonEmptyString(result.error) ?? 'cron list failed',
        },
        jobs: [],
        items: [],
        raw: result,
      }
    }

    const scoped = nonEmptyString(result.scoped)
    const jobs = Array.isArray(result.jobs) ? result.jobs : []
    return {
      status: {
        available: true,
        mode: 'gateway',
        scoped,
        gatewayRunning: typeof result.gateway_running === 'boolean' ? result.gateway_running : null,
        error: null,
      },
      jobs,
      items: jobs.map(j => projectCronRow(j, scoped)),
      raw: result,
    }
  } catch (e) {
    return {
      status: {
        available: false,
        mode: 'gateway',
        scoped: null,
        gatewayRunning: null,
        error: (e as Error).message,
      },
      jobs: [],
      items: [],
      raw: null,
    }
  }
}

export async function handleAutomation(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  deps: AutomationDeps,
): Promise<boolean> {
  const { core, readBody, json, hermesHome } = deps

  if (path === '/api/automation' && req.method === 'GET') {
    const url = new URL(req.url ?? path, 'http://localhost')
    const profile = nonEmptyString(url.searchParams.get('profile'))
    const includeArchivedParam = url.searchParams.get('includeArchived')
    const includeArchived = includeArchivedParam === '1' || includeArchivedParam === 'true'

    const load = async (): Promise<AutomationListResponse> => {
      const [cron, kanban] = await Promise.all([
        listCronSafe(core.gateway, profile),
        Promise.resolve(readKanbanAutomation({ hermesHome, includeArchived })),
      ])
      return {
        items: [...cron.items, ...kanban.items],
        sources: {
          cron: cron.status,
          kanban: {
            available: kanban.available,
            mode: 'local-readonly',
            error: kanban.error,
          },
        },
        boards: kanban.boards,
      }
    }
    // Poll-heavy list: serve sub-ms from SWR while revalidating in the background;
    // cron mutations invalidate immediately.
    const key = `automation:${profile ?? ''}:${includeArchived}`
    const response = core.readCache
      ? await core.readCache.get(key, 5_000, 30_000, load)
      : await load()
    json(res, 200, response)
    return true
  }

  if (path === '/api/automation/cron' && (req.method === 'GET' || req.method === 'POST')) {
    try {
      const url = new URL(req.url ?? path, 'http://localhost')
      let input: Record<string, unknown>
      if (req.method === 'GET') {
        const profile = nonEmptyString(url.searchParams.get('profile'))
        input = profile
          ? { action: 'list', include_disabled: true, profile }
          : { action: 'list', include_disabled: true }
      } else {
        const parsed = JSON.parse(await readBody(req, 65536))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          json(res, 400, { error: 'invalid request' })
          return true
        }
        input = parsed as Record<string, unknown>
      }

      const action = typeof input.action === 'string' ? input.action : ''
      const keys = CRON_ALLOWED_KEYS[action]
      if (
        !keys ||
        Object.keys(input).some(k => !keys.includes(k)) ||
        ((action === 'remove' || action === 'pause' || action === 'resume') && !nonEmptyString(input.job_id) && !nonEmptyString(input.name)) ||
        (action === 'add' && (!nonEmptyString(input.schedule) || !nonEmptyString(input.prompt)))
      ) {
        json(res, 400, { error: 'invalid cron action or parameters' })
        return true
      }

      const rpcInput = { ...input }
      const jobId = nonEmptyString(rpcInput.job_id) ?? nonEmptyString(rpcInput.name)
      if (action === 'remove' || action === 'pause' || action === 'resume') {
        rpcInput.name = jobId
        delete rpcInput.job_id
      }
      const result = await core.gateway.rpc<CronManageResult>('cron.manage', rpcInput, 60_000)
      if (result.error || result.success === false) {
        json(res, 502, { error: result.error ?? 'cron action failed' })
        return true
      }

      const scoped = nonEmptyString(result.scoped)
      const jobs = Array.isArray(result.jobs) ? result.jobs : undefined
      core.readCache?.invalidate('automation')
      json(res, 200, {
        source: 'cron',
        scoped,
        gatewayRunning: typeof result.gateway_running === 'boolean' ? result.gateway_running : null,
        jobs,
        items: jobs ? jobs.map(j => projectCronRow(j, scoped)) : undefined,
        result,
      })
    } catch (e) {
      json(res, 502, { error: (e as Error).message })
    }
    return true
  }

  const taskPrefix = '/api/automation/kanban/tasks/'
  if (path.startsWith(taskPrefix) && req.method === 'GET') {
    const rest = path.slice(taskPrefix.length)
    const slash = rest.indexOf('/')
    if (slash <= 0 || slash === rest.length - 1) {
      json(res, 400, { error: 'expected /api/automation/kanban/tasks/<boardSlug>/<taskId>' })
      return true
    }
    const boardSlug = decodeURIComponent(rest.slice(0, slash))
    const taskId = decodeURIComponent(rest.slice(slash + 1))
    const outcome = readKanbanTaskDetail(boardSlug, taskId, { hermesHome })
    if (outcome.status === 200) {
      json(res, 200, outcome.detail)
    } else {
      json(res, outcome.status, { error: outcome.error })
    }
    return true
  }

  return false
}
