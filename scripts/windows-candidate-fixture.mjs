import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'

const token = 'synthetic-windows-candidate'
const file = String.raw`C:\My Project Notes\scene script.ts`
const pathText = '"' + file + '":2'
const prompt = 'Copy this entire synthetic prompt, including the last line.\n' + 'Long text with Unicode café and 雪. '.repeat(14) + '\nEnd of prompt.'
const args = JSON.stringify({ aspect_ratio: 'landscape', prompt })
const image = String.raw`C:\My Project Notes\vision sample.png`
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNQbroGAAJHAXz7PJJxAAAAAElFTkSuQmCC', 'base64')
const question = 'Describe this synthetic image.\n' + 'Keep this Unicode wording café and 雪. '.repeat(14) + '\nEnd of question.'
const vision = {
  id: 'fixture-vision',
  function: { name: 'vision_analyze', arguments: JSON.stringify({ image_url: image, question }) },
}
const analysis = JSON.stringify({ success: true, analysis: '## Image overview\n\nOne synthetic pixel.' })
const threadId = 'fixture-thread'
const sessionId = 'fixture-session'
const content = 'alpha\nfixture target line\nomega'
const stored = [
  ...Array.from({ length: 35 }, (_, index) => ({ role: 'assistant', id: 'earlier-' + index,
    content: 'Earlier fixture message ' + index + '. '.repeat(5) })),
  { role: 'reasoning', id: 'history-reason', content: 'See ' + pathText },
]
const server = createServer(async (req, res) => {
  const { pathname: path, searchParams } = new URL(req.url, 'http://127.0.0.1')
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
    if (input.threadId !== threadId) return send({}, 403)
    if (input.path === file && input.line === 2)
      return send({ name: 'scene script.ts', displayPath: file, content, line: 2, kind: 'code' })
    if (input.path === image)
      return send({ name: 'vision sample.png', displayPath: image, fileRef: 'fixture-image', mimeType: 'image/png', size: png.length })
    return send({}, 403)
  }
  if (path === '/api/media/fixture-image') {
    res.writeHead(200, { 'content-type': 'image/png' })
    res.end(png)
    return
  }
  if (path === '/api/threads/tool-result' && searchParams.get('sessionId') === sessionId && searchParams.get('toolCallId') === vision.id)
    return send({ content: analysis })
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
    event('TOOL_CALL_START', { toolCallId: vision.id, toolCallName: vision.function.name })
    const visionArgs = vision.function.arguments
    event('TOOL_CALL_ARGS', { toolCallId: vision.id, delta: visionArgs.slice(0, -4) })
    event('TOOL_CALL_ARGS', { toolCallId: vision.id, delta: visionArgs.slice(-4) })
    event('TOOL_CALL_END', { toolCallId: vision.id })
    event('TOOL_CALL_RESULT', { toolCallId: vision.id, content: analysis })
    stored.push({ role: 'assistant', toolCalls: [vision] }, { role: 'tool', toolCallId: vision.id, contentPending: true })
    event('RUN_FINISHED')
    res.end()
    return
  }
  send({ bots: [], threads: [], rooms: [], agents: [], ok: true })
})
server.listen(0, '127.0.0.1', () => {
  writeFileSync(process.argv[2], JSON.stringify({ port: server.address().port, token, prompt, question }), { flag: 'wx' })
})
