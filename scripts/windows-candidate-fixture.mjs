import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'

const token = 'synthetic-windows-candidate'
const file = String.raw`C:\My Project Notes\scene script.ts`
const pathText = '"' + file + '":2'
const prompt = 'Copy this entire synthetic prompt, including the last line.\n' + 'Long text with Unicode café and 雪. '.repeat(14) + '\nEnd of prompt.'
const args = JSON.stringify({ aspect_ratio: 'landscape', prompt })
const threadId = 'fixture-thread'
const sessionId = 'fixture-session'
const content = 'alpha\nfixture target line\nomega'
const stored = [
  ...Array.from({ length: 35 }, (_, index) => ({ role: 'assistant', id: 'earlier-' + index,
    content: 'Earlier fixture message ' + index + '. '.repeat(5) })),
  { role: 'reasoning', id: 'history-reason', content: 'See ' + pathText },
]
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname
  const send = (data, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(data))
  }
  if (path === '/health') return send({ ok: true, gateway: true, service: 'hermes-edge' })
  if (req.headers.authorization !== 'Bearer ' + token) return send({}, 401)
  if (path === '/api/frange/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(': ready\n\n')
    return
  }
  let raw = ''
  for await (const block of req) raw += block
  const input = raw ? JSON.parse(raw) : {}
  if (path === '/api/sessions') return send({ sessions: [{ id: sessionId, title: 'Fixture history', message_count: 36 }] })
  if (path === '/api/threads/open') return send({ threadId, sessionId, running: false, messages: input.statusOnly ? [] : stored, info: {} })
  if (path === '/api/files/read') {
    if (input.threadId !== threadId || input.path !== file || input.line !== 2) return send({}, 403)
    return send({ name: 'scene script.ts', displayPath: file, content, line: 2, kind: 'code' })
  }
  if (path === '/copilotkit/agent/hermes/run') {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const event = (type, fields = {}) => res.write('data: ' + JSON.stringify({ type, ...fields }) + '\n\n')
    event('RUN_STARTED', { admissionId: 'fixture-admission' })
    event('REASONING_MESSAGE_START', { messageId: 'fixture-reason' })
    event('REASONING_MESSAGE_CONTENT', { delta: 'See ' + pathText.slice(0, -2) })
    await new Promise(resolve => setTimeout(resolve, 650))
    event('REASONING_MESSAGE_CONTENT', { delta: ':2' })
    event('REASONING_MESSAGE_END')
    event('TOOL_CALL_START', { toolCallId: 'fixture-tool', toolCallName: 'image_generate' })
    event('TOOL_CALL_ARGS', { toolCallId: 'fixture-tool', delta: args })
    event('TOOL_CALL_END', { toolCallId: 'fixture-tool' })
    event('TOOL_CALL_RESULT', { toolCallId: 'fixture-tool', content: '{"success":true}' })
    event('RUN_FINISHED')
    res.end()
    return
  }
  send({ bots: [], threads: [], rooms: [], agents: [], ok: true })
})
server.listen(0, '127.0.0.1', () => {
  writeFileSync(process.argv[2], JSON.stringify({ port: server.address().port, token, prompt }), { flag: 'wx' })
})
