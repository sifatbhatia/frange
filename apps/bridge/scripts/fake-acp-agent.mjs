// A tiny ACP agent for testing the bridge without a real coding agent (stdio, JSON-RPC lines).
//   prompt "ask ..."   -> announces a tool call, asks permission, then reports what was chosen
//   prompt "slow ..."  -> works until session/cancel arrives, then stops with "cancelled"
//   anything else      -> echoes the prompt
import readline from 'node:readline'

const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } })
const waiting = new Map() // request id -> resolve
const cancels = new Map() // session id -> resolve
const cwds = new Map() // session id -> cwd
let nextId = 1000

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', async line => {
  const msg = JSON.parse(line)
  if (msg.method === undefined && msg.id !== undefined) return waiting.get(msg.id)?.(msg.result) // reply to our permission request
  const { id, method, params } = msg
  if (method === 'initialize') return send({ id, result: { protocolVersion: 1, agentInfo: { name: 'fake', version: '0' }, agentCapabilities: { loadSession: false }, authMethods: [] } })
  if (method === 'session/new') { cwds.set(params.sessionId ?? '', '') ; const sid = 'fake-' + Math.random().toString(36).slice(2, 8); cwds.set(sid, params.cwd ?? ''); return send({ id, result: { sessionId: sid } }) }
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

  if (text.startsWith('media')) {
    // Exercises the bridge's agent-media pipeline: real files in the cwd, a relative
    // markdown link split across chunks, image + resource content blocks, a tool result
    // carrying an image, and a resource_link.
    const fs = await import('node:fs')
    const path = await import('node:path')
    const cwd = cwds.get(sessionId) || process.cwd()
    const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452000000080000000808020000004b6d29dc0000003049444154789c6dc2a11100200003b10e8646a3d168f46ba6eb582cf0b964509d497516d5d954e7509d4b75a03a8fea0f27b167c147e018c90000000049454e44ae426082', 'hex')
    fs.writeFileSync(path.join(cwd, 'chart.png'), pngBytes)
    // a real minimal PDF (valid xref) so Open-in-viewer can be tested end to end
    fs.writeFileSync(path.join(cwd, 'report.pdf'), Buffer.from('JVBERi0xLjQKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFnZXMgMiAwIFI+PgplbmRvYmoKMiAwIG9iago8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PgplbmRvYmoKMyAwIG9iago8PC9UeXBlL1BhZ2UvUGFyZW50IDIgMCBSL01lZGlhQm94WzAgMCA2MTIgNzkyXS9Db250ZW50cyA0IDAgUi9SZXNvdXJjZXM8PC9Gb250PDwvRjEgNSAwIFI+Pj4+Pj4KZW5kb2JqCjQgMCBvYmoKPDwvTGVuZ3RoIDUyPj5zdHJlYW0KQlQgL0YxIDI0IFRmIDEwMCA3MDAgVGQgKEZyYW5nZSBQREYgb3BlbiB0ZXN0KSBUaiBFVAplbmRzdHJlYW0KZW5kb2JqCjUgMCBvYmoKPDwvVHlwZS9Gb250L1N1YnR5cGUvVHlwZTEvQmFzZUZvbnQvSGVsdmV0aWNhPj4KZW5kb2JqCnhyZWYKMCA2CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAwOSAwMDAwMCBuIAowMDAwMDAwMDU0IDAwMDAwIG4gCjAwMDAwMDAxMDUgMDAwMDAgbiAKMDAwMDAwMDIxNyAwMDAwMCBuIAowMDAwMDAwMzE2IDAwMDAwIG4gCnRyYWlsZXIKPDwvU2l6ZSA2L1Jvb3QgMSAwIFI+PgpzdGFydHhyZWYKMzc5CiUlRU9GCg==', 'base64'))
    say('Here is the chart you asked for: ')
    say('![chart](char')   // split across chunks on purpose
    say('t.png)')
    say(' and the report: [report.pdf](report.pdf) done.\n')
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'image', data: pngBytes.toString('base64'), mimeType: 'image/png' } })
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'tc-media', title: 'Take screenshot', kind: 'execute', status: 'completed', rawInput: { command: 'shot' }, content: [{ type: 'content', content: { type: 'image', data: pngBytes.toString('base64'), mimeType: 'image/png' } }] })
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'resource_link', uri: path.join(cwd, 'report.pdf'), name: 'report.pdf', mimeType: 'application/pdf' } })
    return send({ id, result: { stopReason: 'end_turn' } })
  }
  if (text.startsWith('echo-prompt')) {
    // Answers with the exact prompt it received, so tests can check what the bridge sent.
    say('prompt was: ' + text)
    return send({ id, result: { stopReason: 'end_turn' } })
  }

  if (text.startsWith('card')) {
    // A ui-spec block streamed in pieces, the opening fence split across two chunks.
    const spec = JSON.stringify({
      initialHeight: 200,
      placeholderMessages: ['Drawing chart…'],
      css: '.chart{color:var(--frange-accent)}',
      html: '<div class="chart">trend</div>',
      jsExpressions: { boot: '(function(){})()' },
    })
    say('Here is the chart.\n\n```ui-')
    say('spec\n' + spec.slice(0, 40))
    say(spec.slice(40) + '\n```')
    say('\n\nThat is the trend.')
    return send({ id, result: { stopReason: 'end_turn' } })
  }

  say('echo: ' + text)
  send({ id, result: { stopReason: 'end_turn' } })
})
