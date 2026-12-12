import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { handleAutomation, projectCronRow, type AutomationRpcGateway } from '../src/automation.js'
import { mapKanbanStatusToGroup, readKanbanAutomation, readKanbanTaskDetail } from '../src/automation-kanban.js'

let passed = 0
async function test(name: string, fn: () => void | Promise<void>) {
  await fn()
  console.log(`PASS  ${name}`)
  passed++
}

function makeFakeReq(method: string, url: string, body?: unknown): {
  req: IncomingMessage
  readBody: () => Promise<string>
} {
  return {
    req: { method, url } as IncomingMessage,
    readBody: async () => (body === undefined ? '' : JSON.stringify(body)),
  }
}

async function invoke(
  method: string,
  url: string,
  gateway: AutomationRpcGateway,
  options?: { body?: unknown; hermesHome?: string },
): Promise<{ handled: boolean; status: number; body: any }> {
  const { req, readBody } = makeFakeReq(method, url, options?.body)
  let status = 0
  let out: any = null
  const res = {} as ServerResponse
  const pathname = new URL(url, 'http://localhost').pathname
  const handled = await handleAutomation(req, res, pathname, {
    core: { gateway },
    readBody,
    json: (_r, s, b) => {
      status = s
      out = b
    },
    hermesHome: options?.hermesHome,
  })
  return { handled, status, body: out }
}

function createTempHermesHome(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'frange-auto-test-'))

  // Default board with full schema
  const defaultDb = new DatabaseSync(path.join(root, 'kanban.db'))
  defaultDb.exec(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT,
      assignee TEXT,
      status TEXT NOT NULL,
      priority INTEGER DEFAULT 0,
      created_by TEXT,
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      completed_at INTEGER,
      workspace_kind TEXT DEFAULT 'dir',
      workspace_path TEXT,
      branch_name TEXT,
      result TEXT,
      consecutive_failures INTEGER DEFAULT 0,
      last_failure_error TEXT,
      block_kind TEXT,
      session_id TEXT,
      skills TEXT
    );
    CREATE TABLE task_links (parent_id TEXT NOT NULL, child_id TEXT NOT NULL, PRIMARY KEY (parent_id, child_id));
    CREATE TABLE task_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      profile TEXT,
      status TEXT NOT NULL,
      outcome TEXT,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      summary TEXT,
      error TEXT
    );
  `)
  defaultDb.prepare(
    `INSERT INTO tasks (id, title, body, assignee, status, priority, created_by, created_at, workspace_kind, workspace_path, consecutive_failures, last_failure_error, skills)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('t_parent', 'Research topic', 'Full body text', 'strategist', 'running', 2, 'user', 1700000001, 'dir', 'C:\\secret\\path', 0, null, '["web"]')
  defaultDb.prepare(
    `INSERT INTO tasks (id, title, body, assignee, status, priority, created_by, created_at, workspace_kind, workspace_path)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('t_child', 'Write draft', 'Draft body', 'copywriter', 'blocked', 1, 'user', 1700000002, 'scratch', null)
  defaultDb.prepare(
    `INSERT INTO tasks (id, title, status, created_at) VALUES (?, ?, ?, ?)`,
  ).run('t_arch', 'Old archived task', 'archived', 1699999000)
  defaultDb.prepare(`INSERT INTO task_links (parent_id, child_id) VALUES (?, ?)`).run('t_parent', 't_child')
  defaultDb.prepare(
    `INSERT INTO task_runs (task_id, profile, status, outcome, started_at, ended_at, summary)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run('t_parent', 'strategist', 'running', null, 1700000010, null, 'Gathering sources')
  defaultDb.close()

  // Named board with minimal legacy schema (version-tolerance check)
  const boardDir = path.join(root, 'kanban', 'boards', 'legacy-board')
  fs.mkdirSync(boardDir, { recursive: true })
  fs.writeFileSync(path.join(boardDir, 'board.json'), JSON.stringify({
    slug: 'legacy-board',
    name: 'Legacy Board',
    description: 'Minimal columns',
    archived: false,
  }))
  const legacyDb = new DatabaseSync(path.join(boardDir, 'kanban.db'))
  legacyDb.exec(`CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL);`)
  legacyDb.prepare(`INSERT INTO tasks (id, title, status) VALUES (?, ?, ?)`).run('t_leg', 'Minimal row', 'review')
  legacyDb.close()

  // Corrupt board DB (per-board error isolation check)
  const badDir = path.join(root, 'kanban', 'boards', 'corrupt-board')
  fs.mkdirSync(badDir, { recursive: true })
  fs.writeFileSync(path.join(badDir, 'kanban.db'), 'not a sqlite file')

  return root
}

async function run() {
  const hermesHome = createTempHermesHome()
  try {
    await test('mapKanbanStatusToGroup maps columns honestly', () => {
      assert.equal(mapKanbanStatusToGroup('scheduled'), 'scheduled')
      assert.equal(mapKanbanStatusToGroup('running'), 'running')
      assert.equal(mapKanbanStatusToGroup('blocked'), 'needs_you')
      assert.equal(mapKanbanStatusToGroup('triage'), 'needs_you')
      assert.equal(mapKanbanStatusToGroup('review'), 'review')
      assert.equal(mapKanbanStatusToGroup('done'), 'done')
      assert.equal(mapKanbanStatusToGroup('archived'), 'done')
      assert.equal(mapKanbanStatusToGroup('todo'), 'paused')
      assert.equal(mapKanbanStatusToGroup('ready'), 'paused')
    })

    await test('readKanbanAutomation projects boards, DAG links, legacy schemas, and isolates corrupt DB', () => {
      const res = readKanbanAutomation({ hermesHome, includeArchived: false })
      assert.equal(res.available, true)
      assert.equal(res.error, null)
      assert.equal(res.boards.length, 3)

      const defBoard = res.boards.find(b => b.slug === 'default')!
      assert.equal(defBoard.taskCount, 2)
      assert.equal(defBoard.archivedCount, 1)
      assert.equal(defBoard.error, null)

      const corrupt = res.boards.find(b => b.slug === 'corrupt-board')!
      assert.ok(corrupt.error && corrupt.error.length > 0)

      const parent = res.items.find(i => i.taskId === 't_parent')!
      assert.deepEqual(parent.childIds, ['t_child'])
      assert.equal(parent.group, 'running')
      assert.equal('workspacePath' in (parent as any), false)

      const child = res.items.find(i => i.taskId === 't_child')!
      assert.deepEqual(child.parentIds, ['t_parent'])
      assert.equal(child.group, 'needs_you')
      assert.equal(child.needsAttention, true)

      const leg = res.items.find(i => i.taskId === 't_leg')!
      assert.equal(leg.boardName, 'Legacy Board')
      assert.equal(leg.group, 'review')

      // includeArchived=true surfaces archived task
      const withArch = readKanbanAutomation({ hermesHome, includeArchived: true })
      assert.ok(withArch.items.some(i => i.taskId === 't_arch'))
    })

    await test('readKanbanTaskDetail returns body, runs, and rejects path traversal', () => {
      const bad = readKanbanTaskDetail('../escape', 't_parent', { hermesHome })
      assert.equal(bad.status, 400)

      const missing = readKanbanTaskDetail('default', 'no_such', { hermesHome })
      assert.equal(missing.status, 404)

      const ok = readKanbanTaskDetail('default', 't_parent', { hermesHome })
      assert.equal(ok.status, 200)
      if (ok.status === 200) {
        assert.equal(ok.detail.body, 'Full body text')
        assert.deepEqual(ok.detail.skills, ['web'])
        assert.equal(ok.detail.runs.length, 1)
        assert.equal(ok.detail.runs[0].summary, 'Gathering sources')
        assert.equal('workspacePath' in (ok.detail as any), false)
      }
    })

    await test('projectCronRow maps active/paused/error states and actions', () => {
      const paused = projectCronRow({
        job_id: 'j1',
        name: 'morning',
        schedule: '0 6 * * *',
        enabled: false,
        state: 'paused',
        prompt_preview: 'Short preview...',
        last_error: 'timeout',
      }, null)
      assert.equal(paused.group, 'paused')
      assert.equal(paused.needsAttention, true)
      assert.deepEqual(paused.actions, ['resume', 'remove'])
      assert.equal(paused.scopedProfile, null)

      const active = projectCronRow({
        job_id: 'j2',
        name: 'hourly',
        schedule: '0 * * * *',
        enabled: true,
        state: 'active',
      }, 'strategist')
      assert.equal(active.group, 'scheduled')
      assert.equal(active.needsAttention, false)
      assert.deepEqual(active.actions, ['pause', 'remove'])
      assert.equal(active.scopedProfile, 'strategist')
    })

    await test('GET /api/automation falls back on profile_mismatch and keeps kanban when gateway fails', async () => {
      const calls: Array<Record<string, unknown>> = []
      const gwFallback: AutomationRpcGateway = {
        async rpc(_m, params) {
          calls.push(params ?? {})
          if (params?.profile) throw new Error('profile_mismatch: launch profile only')
          return {
            success: true,
            gateway_running: true,
            jobs: [{ job_id: 'j1', name: 'pulse', schedule: '0 6 * * *', enabled: false, state: 'paused' }],
          } as any
        },
      }
      const res1 = await invoke('GET', '/api/automation?profile=strategist', gwFallback, { hermesHome })
      assert.equal(res1.status, 200)
      assert.equal(calls.length, 2)
      assert.equal(res1.body.sources.cron.available, true)
      assert.equal(res1.body.sources.cron.scoped, null)
      assert.equal(res1.body.sources.kanban.available, true)
      assert.ok(res1.body.items.some((i: any) => i.kind === 'cron' && i.jobId === 'j1'))
      assert.ok(res1.body.items.some((i: any) => i.kind === 'kanban' && i.taskId === 't_parent'))

      // Partial failure: gateway down, kanban still returned
      const gwDown: AutomationRpcGateway = {
        async rpc() {
          throw new Error('gateway offline')
        },
      }
      const res2 = await invoke('GET', '/api/automation', gwDown, { hermesHome })
      assert.equal(res2.status, 200)
      assert.equal(res2.body.sources.cron.available, false)
      assert.equal(res2.body.sources.cron.error, 'gateway offline')
      assert.equal(res2.body.sources.kanban.available, true)
      assert.ok(res2.body.items.some((i: any) => i.kind === 'kanban'))
    })

    await test('POST /api/automation/cron validates allowlist and surfaces tool-level errors as 502', async () => {
      const gw: AutomationRpcGateway = {
        async rpc(_m, params) {
          if (params?.action === 'remove' && params?.name === 'missing') {
            return { success: false, error: 'job not found' } as any
          }
          return { success: true, job_id: 'j_new', job: { job_id: 'j_new', name: params?.name, schedule: params?.schedule, enabled: true } } as any
        },
      }

      const badAction = await invoke('POST', '/api/automation/cron', gw, { body: { action: 'update', name: 'j1' } })
      assert.equal(badAction.status, 400)

      const extraField = await invoke('POST', '/api/automation/cron', gw, { body: { action: 'pause', name: 'j1', cmd: 'rm -rf' } })
      assert.equal(extraField.status, 400)

      const missingPrompt = await invoke('POST', '/api/automation/cron', gw, { body: { action: 'add', schedule: '0 * * * *' } })
      assert.equal(missingPrompt.status, 400)

      const toolErr = await invoke('POST', '/api/automation/cron', gw, { body: { action: 'remove', name: 'missing' } })
      assert.equal(toolErr.status, 502)
      assert.equal(toolErr.body.error, 'job not found')

      const calls: Array<Record<string, unknown>> = []
      const canonicalGw: AutomationRpcGateway = {
        async rpc(_m, params) {
          calls.push(params ?? {})
          return { success: true } as any
        },
      }
      const canonicalRemove = await invoke('POST', '/api/automation/cron', canonicalGw, {
        body: { action: 'remove', job_id: 'j_real', profile: 'ops' },
      })
      assert.equal(canonicalRemove.status, 200)
      assert.deepEqual(calls[0], { action: 'remove', name: 'j_real', profile: 'ops' })
      const missingJob = await invoke('POST', '/api/automation/cron', canonicalGw, { body: { action: 'remove' } })
      assert.equal(missingJob.status, 400)

      const okAdd = await invoke('POST', '/api/automation/cron', gw, {
        body: { action: 'add', name: 'smoke', schedule: '0 9 * * *', prompt: 'Say hello' },
      })
      assert.equal(okAdd.status, 200)
      assert.equal(okAdd.body.result.job_id, 'j_new')
    })

    console.log(`\nall ${passed} automation tests passed`)
  } finally {
    fs.rmSync(hermesHome, { recursive: true, force: true })
  }
}

run().catch(e => {
  console.error(e)
  process.exit(1)
})
