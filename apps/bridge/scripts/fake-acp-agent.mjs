// A tiny ACP agent for testing the bridge without a real coding agent (stdio, JSON-RPC lines).
//   prompt "ask ..."   -> announces a tool call, asks permission, then reports what was chosen
//   prompt "slow ..."  -> works until session/cancel arrives, then stops with "cancelled"
//   anything else      -> echoes the prompt
import readline from 'node:readline'

const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } })
const waiting = new Map() // request id -> resolve
const cancels = new Map() // session id -> resolve
let nextId = 1000

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', async line => {
  const msg = JSON.parse(line)
  if (msg.method === undefined && msg.id !== undefined) return waiting.get(msg.id)?.(msg.result) // reply to our permission request
  const { id, method, params } = msg
  if (method === 'initialize') return send({ id, result: { protocolVersion: 1, agentInfo: { name: 'fake', version: '0' }, agentCapabilities: { loadSession: false }, authMethods: [] } })
  if (method === 'session/new') return send({ id, result: { sessionId: 'fake-' + Math.random().toString(36).slice(2, 8) } })
  if (method === 'session/cancel') return cancels.get(params.sessionId)?.()
  if (method !== 'session/prompt') return send({ id, error: { code: -32601, message: 'no such method' } })

  const sessionId = params.sessionId
  const text = params.prompt.map(p => p.text ?? '').join(' ')
  const say = t => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } })

  if (text.startsWith('slow')) {
    say('working... ')
    await new Promise(resolve => cancels.set(sessionId, resolve))
    return send({ id, result: { stopReason: 'cancelled' } })
  }
  if (text.startsWith('ask')) {
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'tc1', title: 'Run rm -rf build', kind: 'execute', status: 'pending', rawInput: { command: 'rm -rf build' } })
    const reqId = nextId++
    const answer = new Promise(resolve => waiting.set(reqId, resolve))
    send({
      id: reqId,
      method: 'session/request_permission',
      params: {
        sessionId,
        toolCall: { toolCallId: 'tc1', title: 'Run rm -rf build', kind: 'execute', rawInput: { command: 'rm -rf build' } },
        options: [
          { optionId: 'o-once', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'o-always', name: 'Always allow', kind: 'allow_always' },
          { optionId: 'o-no', name: 'Reject', kind: 'reject_once' },
        ],
      },
    })
    const outcome = (await answer).outcome
    if (outcome.outcome === 'selected' && outcome.optionId !== 'o-no') {
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'tc1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'ran it' } }] })
      say(`allowed (${outcome.optionId})`)
    } else {
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'tc1', status: 'failed' })
      say(outcome.outcome === 'cancelled' ? 'cancelled' : 'denied')
    }
    return send({ id, result: { stopReason: 'end_turn' } })
  }
  say('echo: ' + text)
  send({ id, result: { stopReason: 'end_turn' } })
})
