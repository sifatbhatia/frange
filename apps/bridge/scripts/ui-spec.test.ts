/**
 * ui-spec pipeline test: parser behaviour, translator segment wiring, coding-agent
 * integration through the fake ACP agent, and the pairing QR matrix/API.
 * Run: npx tsx scripts/ui-spec.test.ts
 */
import { randomUUID } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { UiSpecParser, parseSpec, splitStoredText, expandStoredRows, type UiPiece as UiPieceT } from '../src/ui-spec.js'
import { AGENT_SURFACE_NOTE, HERMES_SURFACE_NOTE } from '../src/ui-brief.js'
import { newTurnState, emitUiPieces, translateGatewayEvent, type Emit } from '../src/translate.js'
import { runAcp } from '../src/acp-run.js'
import { AgentCatalog, AcpHost } from '../src/agents.js'
import { configureMedia } from '../src/media.js'
import { SessionRegistry } from '../src/sessions.js'
import { AcpTranscripts } from '../src/transcripts.js'
import { pairLink, qrMatrix } from '../src/pairing.js'
import jsQR from 'jsqr'
import { startServer } from '../src/server.js'

let pass = 0, fail = 0
const t = (name: string, cond: boolean, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; console.log(`FAIL  ${name}  ${extra}`) }
}

const VALID = JSON.stringify({
  initialHeight: 200,
  placeholderMessages: ['Drawing chart…'],
  css: '.c{color:red}',
  html: '<div>x</div>',
  jsExpressions: { boot: '(function(){})()' },
})

// ── Parser ───────────────────────────────────────────────────────────────────

{
  const p = new UiSpecParser()
  const pieces = p.feed(`Before\n\`\`\`ui-spec\n${VALID}\n\`\`\`\nAfter`)
  const kinds = pieces.map(x => x.kind)
  const acts = pieces.filter(x => x.kind === 'activity')
  t('1: prose+block+prose in one chunk → text, building, ready, text',
    kinds.join(',') === 'text,activity,activity,text' &&
    acts[0].kind === 'activity' && acts[0].content.status === 'building' && acts[0].index === 1 &&
    acts[1].kind === 'activity' && acts[1].content.status === 'ready' && acts[1].index === 1,
    kinds.join(','))
}

{
  const p = new UiSpecParser()
  const a = p.feed('intro\n```ui')
  const b = p.feed('-spec\n{"html":"<div')
  const building = [...a, ...b].filter(x => x.kind === 'activity' && x.content.status === 'building')
  const textOut = [...a, ...b].filter(x => x.kind === 'text').map(x => x.kind === 'text' ? x.text : '').join('')
  t('2: fence split across chunks → no "```ui" in text, exactly one building piece',
    !textOut.includes('```ui') && building.length === 1,
    `building=${building.length} text=${JSON.stringify(textOut)}`)
}

{
  const p = new UiSpecParser()
  p.feed('```ui-spec\n{"initialHeight": 320, "placeholderMessages": ["Drawing chart…"], "css": "')
  const pieces = p.feed('more css')
  const hinted = pieces.filter(x => x.kind === 'activity')
  t('3: hints arrive once and do not repeat',
    hinted.length === 0, `extra building pieces: ${hinted.length}`)
  // re-feed in a fresh parser to check the hint piece itself
  const q = new UiSpecParser()
  const first = q.feed('```ui-spec\n{"initialHeight": 320, "placeholderMessages": ["Drawing chart…"], "css": "')
  const hintPieces = first.filter(x => x.kind === 'activity' && x.content.status === 'building' && (x.content.initialHeight != null || x.content.placeholderMessages))
  const ok = hintPieces.length === 1 && hintPieces[0].content.initialHeight === 320 &&
    hintPieces[0].content.placeholderMessages?.[0] === 'Drawing chart…'
  t('3b: building piece carries initialHeight + placeholderMessages', ok, JSON.stringify(hintPieces[0]?.content ?? null))
}

{
  const withTrailing = VALID.replace('}', ',}').replace('"(function(){})()"', '"(function(){})()",')
  const r = parseSpec(withTrailing)
  t('4: trailing-comma JSON repairs to ready', r.status === 'ready', JSON.stringify(r).slice(0, 120))
}

{
  const wrapped = `Here is the card:\n${VALID}\nHope that helps`
  const r = parseSpec(wrapped)
  t('5: prose-wrapped JSON repairs to ready', r.status === 'ready', JSON.stringify(r).slice(0, 120))
}

{
  const r = parseSpec('total garbage no json at all')
  t('6: garbage → malformed error message',
    r.status === 'error' && r.error === "The card's data was malformed, so it can't be shown.", r.error ?? '')
}

{
  const mixed = JSON.stringify({ html: '<div>x</div>', jsFunctions: { good: 'function(){}', bad: 42, worse: null } })
  const r = parseSpec(mixed)
  t('7: non-string jsFunctions values dropped',
    r.status === 'ready' && r.jsFunctions !== undefined && Object.keys(r.jsFunctions).join(',') === 'good',
    JSON.stringify(r.jsFunctions))
}

{
  const big = parseSpec(JSON.stringify({ initialHeight: 99999, html: '<div>x</div>' }))
  const small = parseSpec(JSON.stringify({ initialHeight: -5, html: '<div>x</div>' }))
  t('8: initialHeight clamped 99999→1600, -5→60', big.initialHeight === 1600 && small.initialHeight === 60,
    `${big.initialHeight}/${small.initialHeight}`)
}

{
  const r = parseSpec(JSON.stringify({ initialHeight: 200 }))
  t('9: no html/css → nothing-to-show error', r.status === 'error' && r.error === 'The card had nothing to show.', r.error ?? String(r.status))
}

{
  const p = new UiSpecParser()
  p.feed('text\n```ui-spec\n{"html":"<div')
  const pieces = p.flush()
  const err = pieces.find(x => x.kind === 'activity')
  const textPieces = pieces.filter(x => x.kind === 'text').map(x => x.kind === 'text' ? x.text : '').join('')
  t('10: flush mid-block → cut-off error, no raw fence text',
    pieces.length === 1 && err?.kind === 'activity' && err.content.status === 'error' &&
    err.content.error === 'This card was cut off before it finished.' && !textPieces.includes('```ui-spec'),
    JSON.stringify(pieces).slice(0, 200))
}

{
  const p = new UiSpecParser()
  const pieces = [...p.feed(`\`\`\`ui-spec\n${VALID}\n\`\`\`\nmiddle\n\`\`\`ui-spec\n${VALID}\n\`\`\`\n`), ...p.flush()]
  const idx = pieces.filter(x => x.kind === 'activity' && x.content.status === 'ready').map(x => x.kind === 'activity' ? x.index : 0)
  t('11: two blocks → indexes 1 and 2', idx.join(',') === '1,2', idx.join(','))
}

{
  const pieces = splitStoredText(`Before\n\`\`\`ui-spec\n${VALID}\n\`\`\`\nAfter`)
  t('12: splitStoredText has no building pieces, order kept',
    pieces.every(x => x.kind === 'text' || x.content.status !== 'building') &&
    pieces[0].kind === 'text' && pieces[0].text.includes('Before') &&
    pieces[pieces.length - 1].kind === 'text' && (pieces[pieces.length - 1] as { text: string }).text.includes('After'),
    pieces.map(x => x.kind).join(','))
}

{
  const mention = 'You can ask me for a chart: I answer with a ```ui-spec block.'
  const collectPieces = (chunks: string[]) => {
    const p = new UiSpecParser()
    const pieces: UiPieceT[] = []
    for (const c of chunks) pieces.push(...p.feed(c))
    pieces.push(...p.flush())
    return pieces
  }
  const whole = collectPieces([mention])
  const textOut = whole.filter(x => x.kind === 'text').map(x => x.kind === 'text' ? x.text : '').join('')
  const charwise = collectPieces(mention.split(''))
  const charText = charwise.filter(x => x.kind === 'text').map(x => x.kind === 'text' ? x.text : '').join('')
  t('19: mid-sentence ```ui-spec mention passes through unchanged (whole + charwise)',
    textOut === mention && charText === mention &&
    !whole.some(x => x.kind === 'activity') && !charwise.some(x => x.kind === 'activity'),
    JSON.stringify(textOut).slice(0, 120))
}

{
  const input = '```ui-spec\nnot json at all\n```\nafter'
  const p = new UiSpecParser()
  const pieces = [...p.feed(input), ...p.flush()]
  const textOut = pieces.filter(x => x.kind === 'text').map(x => x.kind === 'text' ? x.text : '').join('')
  t('20: fence with non-JSON body is plain text, exactly as written',
    textOut === input && !pieces.some(x => x.kind === 'activity'), JSON.stringify(textOut).slice(0, 120))
}

{
  const input = `Before\n\`\`\`ui-spec\n${VALID}\n\`\`\`\nAfter`
  const p = new UiSpecParser()
  const pieces: UiPieceT[] = []
  for (const c of input) pieces.push(...p.feed(c))
  pieces.push(...p.flush())
  const acts = pieces.filter(x => x.kind === 'activity')
  const ready = acts.filter(x => x.kind === 'activity' && x.content.status === 'ready')
  const texts = pieces.filter(x => x.kind === 'text').map(x => x.kind === 'text' ? x.text : '')
  t('21: case-1 input one character at a time settles the same, no "```ui" in any text piece',
    ready.length === 1 && acts.every(x => x.kind === 'activity' && x.index === 1) &&
    texts.join('').includes('Before') && texts.join('').includes('After') &&
    texts.every(x => !x.includes('```ui')),
    `acts=${acts.length} texts=${texts.length}`)
}

{
  const htmlCard = JSON.stringify({ html: '<div><pre>```js</pre></div>' })
  const p = new UiSpecParser()
  const pieces = [...p.feed(`\`\`\`ui-spec\n${htmlCard}\n\`\`\`\n`), ...p.flush()]
  const ready = pieces.find(x => x.kind === 'activity' && x.content.status === 'ready')
  t('22: html containing a mid-line "```" does not close the block',
    !!ready && ready.kind === 'activity' && ready.content.html === '<div><pre>```js</pre></div>',
    JSON.stringify(pieces.filter(x => x.kind === 'activity').map(x => x.kind === 'activity' ? x.content.status : '')))
}

{
  const q = new UiSpecParser()
  const out = [...q.feed('```ui-spec\n' + VALID + '```\n'), ...q.flush()]
  const ready = out.find(x => x.kind === 'activity' && x.content.status === 'ready')
  t('23: closing fence on the same line as the final brace ("}```") → ready',
    !!ready, JSON.stringify(out.map(x => x.kind)))
}

{
  const q = new UiSpecParser()
  const out = [...q.feed('  ```ui-spec\n' + VALID + '\n```\n'), ...q.flush()]
  const ready = out.find(x => x.kind === 'activity' && x.content.status === 'ready')
  t('24: fence indented by two spaces at a line start → ready', !!ready, JSON.stringify(out.map(x => x.kind)))
}

{
  const q = new UiSpecParser()
  const out = [...q.feed('```ui-spec\r\n' + VALID + '\r\n```\r\n'), ...q.flush()]
  const ready = out.find(x => x.kind === 'activity' && x.content.status === 'ready')
  t('25: CRLF line endings throughout → ready', !!ready, JSON.stringify(out.map(x => x.kind)))
}

{
  for (const [label, note] of [['AGENT_SURFACE_NOTE', AGENT_SURFACE_NOTE], ['HERMES_SURFACE_NOTE', HERMES_SURFACE_NOTE]] as const) {
    const p = new UiSpecParser()
    const pieces = [...p.feed(note), ...p.flush()]
    const textOut = pieces.filter(x => x.kind === 'text').map(x => x.kind === 'text' ? x.text : '').join('')
    t(`26: ${label} passes through unchanged`,
      textOut === note && !pieces.some(x => x.kind === 'activity'), JSON.stringify(textOut).slice(0, 100))
  }
}

// ── Translator ───────────────────────────────────────────────────────────────

const NL = String.fromCharCode(10)

function collect() {
  const events: { type: string; messageId?: string; delta?: string; content?: { status?: string } }[] = []
  const emit: Emit = ev => events.push(ev as never)
  return { events, emit }
}

{
  const state = newTurnState(() => 'base')
  const { events, emit } = collect()
  for (const ev of [
    { type: 'message.delta', payload: { text: 'Before\n```ui-spec\n' }, admission_id: 'a1' },
    { type: 'message.delta', payload: { text: VALID + NL + '```' + NL + 'After' }, admission_id: 'a1' },
  ]) {
    translateGatewayEvent(ev as never, state, emit, { admissionId: 'a1' })
  }
  const types = events.map(e => e.type)
  const starts = events.filter(e => e.type === 'TEXT_MESSAGE_START')
  const snaps = events.filter(e => e.type === 'ACTIVITY_SNAPSHOT')
  const beforeContent = events.find(e => e.type === 'TEXT_MESSAGE_CONTENT' && (e.delta ?? '').includes('Before'))
  const afterContent = events.find(e => e.type === 'TEXT_MESSAGE_CONTENT' && (e.delta ?? '').includes('After'))
  const endIdx = types.indexOf('TEXT_MESSAGE_END')
  const firstSnapIdx = types.indexOf('ACTIVITY_SNAPSHOT')
  t('13: full event ordering and message id wiring',
    starts.length === 2 && snaps.length === 2 &&
    snaps[0].content?.status === 'building' && snaps[1].content?.status === 'ready' &&
    snaps[0].messageId === snaps[1].messageId &&
    starts[0].messageId !== starts[1].messageId &&
    beforeContent?.messageId === starts[0].messageId &&
    afterContent?.messageId === starts[1].messageId &&
    endIdx !== -1 && endIdx < firstSnapIdx,
    types.join(','))
}

{
  const state = newTurnState(() => 'base')
  const { events, emit } = collect()
  translateGatewayEvent({ type: 'message.delta', payload: { text: '```ui-spec\n' + VALID }, admission_id: 'a1' } as never, state, emit, { admissionId: 'a1' })
  const firstStart = events.findIndex(e => e.type === 'TEXT_MESSAGE_START')
  const firstSnap = events.findIndex(e => e.type === 'ACTIVITY_SNAPSHOT')
  t('14: reply starting with a block emits no TEXT_MESSAGE_START before the first snapshot',
    firstSnap !== -1 && (firstStart === -1 || firstStart > firstSnap), `start=${firstStart} snap=${firstSnap}`)
}

// ── Coding agent through the fake ACP agent ──────────────────────────────────

const dataDir = mkdtempSync(path.join(tmpdir(), 'frange-uitest-'))
const cwd = mkdtempSync(path.join(tmpdir(), 'frange-uicwd-'))
configureMedia('test-secret', dataDir)
writeFileSync(path.join(dataDir, 'agents.json'), JSON.stringify({
  agents: [{ id: 'fake', name: 'Fake', command: 'node', args: [path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fake-acp-agent.mjs')] }],
}))
const catalog = new AgentCatalog(dataDir)
const acp = new AcpHost(catalog)
const registry = new SessionRegistry(dataDir)
const transcripts = new AcpTranscripts(path.join(dataDir, 'acp'))
const core = { acp, agents: catalog, registry, transcripts } as never

async function runAgentPrompt(threadId: string, prompt: string) {
  const events: { type: string; messageId?: string; delta?: string; content?: { status?: string } }[] = []
  const emit: Emit = ev => events.push(ev as never)
  const input = {
    threadId, runId: randomUUID(),
    messages: [{ id: randomUUID(), role: 'user', content: prompt }],
    tools: [], context: [], forwardedProps: {},
  } as never
  const result = await runAcp(core, registry.get(threadId)!, input, emit)
  return { events, result }
}

{
  const threadId = randomUUID().replace(/-/g, '').slice(0, 16)
  registry.put({ threadId, sessionId: `acp:${threadId}`, createdAt: Date.now(), updatedAt: Date.now(), agent: 'fake', cwd })
  const { events, result } = await runAgentPrompt(threadId, 'card please')
  const snaps = events.filter(e => e.type === 'ACTIVITY_SNAPSHOT')
  const textBefore = events.find(e => e.type === 'TEXT_MESSAGE_CONTENT' && (e.delta ?? '').includes('Here is the chart'))
  const textAfter = events.find(e => e.type === 'TEXT_MESSAGE_CONTENT' && (e.delta ?? '').includes('That is the trend'))
  const deltas = events.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta ?? '').join('')
  t('15: agent card → building then ready with one messageId',
    !result.failed && snaps.length >= 2 &&
    snaps[0].content?.status === 'building' && snaps.some(s => s.content?.status === 'ready') &&
    new Set(snaps.map(s => s.messageId)).size === 1,
    `failed=${result.failed ?? '-'} snaps=${snaps.map(s => s.content?.status).join(',')}`)
  t('15b: no text delta contains ui-spec', !deltas.includes('ui-spec'), deltas.slice(0, 200))
  t('15c: text after the card has a different messageId than text before',
    !!textBefore && !!textAfter && textBefore.messageId !== textAfter.messageId,
    `${textBefore?.messageId} vs ${textAfter?.messageId}`)
  const rows = transcripts.read(threadId)
  const assistantRows = rows.filter(r => r.role === 'assistant' && typeof r.content === 'string' && r.content)
  const stored = assistantRows.map(r => String(r.content)).join('')
  t('15d: stored transcript row still holds the raw block', stored.includes('```ui-spec'), stored.slice(0, 200))
  const expanded = expandStoredRows(rows.filter(r => typeof r.content !== 'string' || r.content.length > 0))
  const expRow = expanded.find(r => r.role === 'activity')
  const kinds = expanded.filter(r => r.role !== 'user' && r.role !== 'tool' && !(r as { toolCalls?: unknown }).toolCalls).map(r => r.role)
  t('15e: expandStoredRows gives text/activity/text in order',
    !!expRow && kinds.join(',').includes('assistant,activity,assistant') &&
    (expRow as { activityContent?: { status?: string } }).activityContent?.status === 'ready',
    kinds.join(','))
}

{
  const threadId = randomUUID().replace(/-/g, '').slice(0, 16)
  registry.put({ threadId, sessionId: `acp:${threadId}`, createdAt: Date.now(), updatedAt: Date.now(), agent: 'fake', cwd })
  const first = await runAgentPrompt(threadId, 'echo-prompt one')
  const firstDeltas = first.events.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta ?? '').join('')
  const rows = transcripts.read(threadId)
  const userRow = rows.find(r => r.role === 'user')
  t('16: fresh session — agent received AGENT_SURFACE_NOTE',
    firstDeltas.includes('[Companion app]'), firstDeltas.slice(0, 200))
  t('16b: stored user row has no companion note',
    !!userRow && !String(userRow.content).includes('[Companion app]'), String(userRow?.content).slice(0, 120))
  const second = await runAgentPrompt(threadId, 'echo-prompt two')
  const secondDeltas = second.events.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta ?? '').join('')
  t('16c: second prompt in the same session is sent without the note',
    !secondDeltas.includes('[Companion app]') && secondDeltas.includes('echo-prompt two'),
    secondDeltas.slice(0, 200))
}

// ── Pairing ──────────────────────────────────────────────────────────────────

{
  const matrix = qrMatrix(pairLink('192.168.1.20', 8787, randomUUID()))
  const size = matrix.length
  const square = matrix.every(r => r.length === size)
  const binary = matrix.every(r => /^[01]+$/.test(r))
  const versioned = (size - 21) % 4 === 0
  t('17: qrMatrix square, 21+4k sized, binary rows, finder patterns intact',
    square && binary && versioned &&
    matrix[0].startsWith('1111111') && matrix[6].startsWith('1111111') && matrix[1].startsWith('1000001'),
    `size=${size} row0=${matrix[0]?.slice(0, 10)} row1=${matrix[1]?.slice(0, 10)}`)
}

{
  // The matrix must decode back to the exact link: render it as a phone camera would
  // see it (8px modules, 4-module white quiet zone) and decode with jsQR.
  const link = pairLink('192.168.1.20', 8787, randomUUID())
  const matrix = qrMatrix(link)
  const scale = 8
  const quiet = 4
  const n = matrix.length
  const dim = (n + quiet * 2) * scale
  const rgba = new Uint8ClampedArray(dim * dim * 4).fill(255)
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c] !== '1') continue
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const px = ((r + quiet) * scale + dy) * dim + ((c + quiet) * scale + dx)
          rgba[px * 4] = 0
          rgba[px * 4 + 1] = 0
          rgba[px * 4 + 2] = 0
        }
      }
    }
  }
  const decoded = jsQR(rgba, dim, dim)
  t('17b: qrMatrix decodes back to the exact pairing link',
    decoded?.data === link, decoded ? `len=${decoded.data.length}` : 'jsQR returned null')
}

{
  const pDir = mkdtempSync(path.join(tmpdir(), 'frange-pairtest-'))
  const token = randomUUID()
  const { server } = startServer({ port: 0, token, host: '127.0.0.1', dataDir: pDir })
  await new Promise<void>(resolve => server.once('listening', resolve))
  const port = (server.address() as { port: number }).port
  try {
    const noAuth = await fetch(`http://127.0.0.1:${port}/api/pairing`)
    const withAuth = await fetch(`http://127.0.0.1:${port}/api/pairing`, { headers: { authorization: `Bearer ${token}` } })
    const body = await withAuth.json() as { port: number; links: { address: string; link: string; qr: string[] }[] }
    const linksOk = body.links.length > 0 && body.links.every(l => {
      const host = l.address.split(':')[0]
      return l.link === pairLink(host, body.port, token) && l.qr.length > 20
    })
    t('18: /api/pairing 401s without the token and returns correct links with it',
      noAuth.status === 401 && withAuth.status === 200 && typeof body.port === 'number' && linksOk,
      `noAuth=${noAuth.status} auth=${withAuth.status} links=${body.links?.length}`)
  } finally {
    server.close()
  }
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
