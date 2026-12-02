/**
 * Talk to an ACP agent from the terminal: prints what it advertises, then streams one prompt.
 *   npx tsx scripts/acp-probe.ts opencode acp -- "say hi in five words"
 *   npx tsx scripts/acp-probe.ts devin acp -- "list the files here"
 * Permission questions are answered "allow once" automatically (set DENY=1 to refuse them).
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AcpConnection, type Json } from '../src/acp.js'

const dash = process.argv.indexOf('--')
const [command, ...args] = process.argv.slice(2, dash < 0 ? undefined : dash)
const prompt = dash < 0 ? 'Say hello in five words.' : process.argv.slice(dash + 1).join(' ')

const brief = (v: unknown) => JSON.stringify(v).slice(0, 160)
const conn = await AcpConnection.start(
  { command, args },
  {
    onUpdate: (_session, update) => console.log('update  ', update.sessionUpdate, brief(update)),
    onPermission: async (_session, request) => {
      const options = (request.options ?? []) as Json[]
      console.log('permission', brief(request.toolCall), '->', options.map(o => `${o.kind}:${o.optionId}`).join(' '))
      const pick = options.find(o => o.kind === (process.env.DENY ? 'reject_once' : 'allow_once')) ?? options[0]
      return pick ? String(pick.optionId) : null
    },
    onExit: (code, stderr) => console.log('exit    ', code, stderr.trim().slice(-300)),
  },
)
console.log('agent   ', brief(conn.agentInfo), 'protocol', conn.protocolVersion)
console.log('caps    ', brief(conn.capabilities))
console.log('auth    ', brief(conn.authMethods))

const cwd = mkdtempSync(join(tmpdir(), 'acp-probe-'))
const session = await conn.request<Json>('session/new', { cwd, mcpServers: [] }, 60_000)
console.log('session ', brief({ id: session.sessionId, modes: session.modes, models: session.models }))
const done = await conn.request<Json>('session/prompt', { sessionId: session.sessionId, prompt: [{ type: 'text', text: prompt }] })
console.log('done    ', brief(done))
conn.close()
setTimeout(() => process.exit(0), 2000)
