// Disposable bridge for fusion-e2e.mjs. Its registry is never the user's registry.
import { startServer } from '../apps/bridge/src/server.js'
import { appendFileSync } from 'node:fs'

const { FUSION_E2E_PORT, FUSION_E2E_TOKEN, FUSION_E2E_DIR } = process.env
if (!FUSION_E2E_PORT || !FUSION_E2E_TOKEN || !FUSION_E2E_DIR) throw new Error('missing e2e server configuration')
const { core } = startServer({ port: Number(FUSION_E2E_PORT), token: FUSION_E2E_TOKEN, host: process.env.FUSION_E2E_HOST || '127.0.0.1', dataDir: FUSION_E2E_DIR })
core.gateway.onEvent(ev => {
  if (!ev.session_id || !core.registry.bySession(ev.session_id)?.threadId.startsWith('fusion-e2e-')) return
  if (!/^(subagent\.|message\.|tool\.|agent\.step)/.test(ev.type)) return
  const payload = (ev.payload ?? {}) as Record<string, unknown>
  appendFileSync(`${FUSION_E2E_DIR}/event-timeline.jsonl`, JSON.stringify({ type: ev.type, session: ev.session_id, admission: ev.admission_id, child: payload.subagent_id, status: payload.status }) + '\n')
  if (ev.type === 'message.start') {
    const sid = ev.session_id
    void core.gateway.rpc<{ rows?: { role?: string; display_kind?: string }[] }>('session.transcript', { session_id: sid, order: 'latest', limit: 20 }).then(history => {
      const row = [...(history.rows ?? [])].reverse().find(r => r.role === 'user')
      appendFileSync(`${FUSION_E2E_DIR}/event-timeline.jsonl`, JSON.stringify({ type: 'test.last_user_kind', admission: ev.admission_id, kind: row?.display_kind ?? null }) + '\n')
    }).catch(() => undefined)
  }
})
