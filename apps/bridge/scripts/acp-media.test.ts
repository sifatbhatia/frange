/**
 * End-to-end agent-media test: the fake ACP agent (scripts/fake-acp-agent.mjs) is driven
 * through the real connection, translation and storage path, and its files must come out
 * as frange-media links — in the streamed events and in the stored transcript.
 * Run: npx tsx scripts/acp-media.test.ts
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runAcp } from '../src/acp-run.js'
import { AgentCatalog, AcpHost } from '../src/agents.js'
import { configureMedia, mediaEntry } from '../src/media.js'
import { SessionRegistry } from '../src/sessions.js'
import { AcpTranscripts } from '../src/transcripts.js'

let pass = 0, fail = 0
const t = (name: string, cond: boolean, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; console.log(`FAIL  ${name}  ${extra}`) }
}

const dataDir = mkdtempSync(path.join(tmpdir(), 'frange-acptest-'))
const cwd = mkdtempSync(path.join(tmpdir(), 'frange-acpcwd-'))
configureMedia('test-secret', dataDir)

// Register the fake agent in the temp data dir.
writeFileSync(path.join(dataDir, 'agents.json'), JSON.stringify({
  agents: [{ id: 'fake', name: 'Fake', command: 'node', args: [path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fake-acp-agent.mjs')] }],
}))

const catalog = new AgentCatalog(dataDir)
const acp = new AcpHost(catalog)
const registry = new SessionRegistry(dataDir)
const transcripts = new AcpTranscripts(path.join(dataDir, 'acp'))
const core = { acp, agents: catalog, registry, transcripts } as never

const threadId = randomUUID().replace(/-/g, '').slice(0, 16)
registry.put({ threadId, sessionId: `acp:${threadId}`, createdAt: Date.now(), updatedAt: Date.now(), agent: 'fake', cwd })

const events: { type: string; delta?: string; messageId?: string }[] = []
const emit = (ev: never) => {
  const e = ev as { type: string; delta?: string; messageId?: string }
  events.push(e)
}

const input = {
  threadId,
  runId: randomUUID(),
  messages: [{ id: randomUUID(), role: 'user', content: 'media please' }],
  tools: [], context: [], forwardedProps: {},
} as never

const result = await runAcp(core, registry.get(threadId)!, input, emit)

t('run completes without failure', !result.failed, result.failed ?? '')

// ── Streamed events ──────────────────────────────────────────────────────────

const textDeltas = events.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta ?? '').join('')
t('stream: relative markdown image rewritten to frange-media',
  textDeltas.includes('![chart](frange-media:'), textDeltas.slice(0, 400))
t('stream: no half-written split link left over',
  !textDeltas.includes('](char') && !textDeltas.includes('[report.pdf](report.pdf)'), textDeltas.slice(0, 400))
t('stream: report file link rewritten',
  textDeltas.includes('[report.pdf](frange-media:'), textDeltas.slice(0, 400))
const imageCount = (textDeltas.match(/!\[[^\]]*\]\(frange-media:/g) ?? []).length
t('stream: image content block + tool-result image both render inline', imageCount >= 2, `count=${imageCount}`)
t('stream: image embedded in prose becomes a standalone block',
  /(?:^|\n)\s*!\[chart\]\(frange-media:[^)]+\)\s*(?:\n|$)/.test(textDeltas))

// ── Stored transcript ────────────────────────────────────────────────────────

const rows = transcripts.read(threadId)
const assistantText = rows.filter(r => r.role === 'assistant').map(r => String(r.content ?? '')).join('\n')
t('stored: media links present', assistantText.includes('frange-media:'), assistantText.slice(0, 300))
t('stored: no raw relative links remain',
  !assistantText.includes('[report.pdf](report.pdf)') && !assistantText.includes('![chart](chart.png)'), assistantText.slice(0, 300))
t('stored: image embedded in prose becomes a standalone block',
  /(?:^|\n)\s*!\[chart\]\(frange-media:[^)]+\)\s*(?:\n|$)/.test(assistantText))

// ── The media itself ─────────────────────────────────────────────────────────

const ids = [...assistantText.matchAll(/frange-media:([A-Za-z0-9_-]{22})/g)].map(m => m[1])
t('stored: at least three distinct media items', new Set(ids).size >= 3, `ids=${new Set(ids).size}`)
const kinds = ids.map(id => mediaEntry(id)?.mime ?? '?')
t('media entries resolve with png + pdf', kinds.includes('image/png') && kinds.includes('application/pdf'), kinds.join(','))
const blobEntry = ids.map(id => mediaEntry(id)).find(e => e?.path.includes('media-cache'))
t('content-block image landed in the media cache', !!blobEntry && existsSync(blobEntry.path), blobEntry?.path ?? 'none')
if (blobEntry) {
  const bytes = readFileSync(blobEntry.path)
  t('cached bytes are the png the agent sent', bytes.length > 60 && bytes[0] === 0x89 && bytes[1] === 0x50, `len=${bytes.length}`)
}
const pdfEntry = ids.map(id => mediaEntry(id)).find(e => e?.mime === 'application/pdf')
t('pdf entry validates for serving', !!pdfEntry && readFileSync(pdfEntry.path, 'utf8').startsWith('%PDF'), pdfEntry?.path ?? 'none')

// ── Saner corners ────────────────────────────────────────────────────────────

t('user row stored', rows.some(r => r.role === 'user' && String(r.content).includes('media please')))
mkdirSync(path.join(cwd), { recursive: true }) // noop, cwd exists

console.log(`\n${pass} passed, ${fail} failed`)
const artifactDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../artifacts')
mkdirSync(artifactDir, { recursive: true })
writeFileSync(path.join(artifactDir, 'acp-media-e2e-result.json'), JSON.stringify({ pass, fail, stream: textDeltas, stored: assistantText }, null, 2))
process.exit(fail ? 1 : 0)
