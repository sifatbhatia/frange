/**
 * MEDIA tag rewrite + validation tests. Run: npx tsx scripts/media.test.ts
 * Uses real temp files (validation requires the file to exist on disk).
 */
import { mkdtempSync, writeFileSync, readFileSync, existsSync, unlinkSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import path from 'node:path'
import { configureMedia, rewriteMedia, rewriteLocalMarkdownLinks, rewriteAgentMedia, saveMediaBlob, validateMediaPath, mediaEmitWindow, mediaEntry } from '../src/media.js'

configureMedia('test-secret')
let pass = 0, fail = 0
const t = (name: string, cond: boolean, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; console.log(`FAIL  ${name}  ${extra}`) }
}

const dir = mkdtempSync(path.join(tmpdir(), 'frange-media-'))
const png = path.join(dir, 'chart.png'); writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
const pdf = path.join(dir, 'report.pdf'); writeFileSync(pdf, Buffer.from('%PDF-1.4 test'))
const spaced = path.join(dir, 'my doc.pdf'); writeFileSync(spaced, Buffer.from('%PDF-1.4'))
const weird = path.join(dir, 'file.xyz'); writeFileSync(weird, Buffer.from('x'))
const ghost = path.join(dir, 'nope.png')   // never created

// ── rewriteMedia ─────────────────────────────────────────────────────────────

let out = rewriteMedia(`Here is the chart\nMEDIA:${png}\ndone`)
t('bare path tag → frange-media image link',
  out.includes('![') && out.includes('frange-media:') && !out.includes(`MEDIA:${png}`), out)

out = rewriteMedia(`MEDIA:"${spaced}"`)
t('quoted path with spaces', out.includes('frange-media:') && !out.includes('MEDIA:'), out)

out = rewriteMedia(`check **MEDIA:${pdf}** end`)
t('**MEDIA:…** emphasis tag', out.includes(`[report.pdf](frange-media:`) && !out.includes('MEDIA:'), out)

out = rewriteMedia(`example:\n\`\`\`\nMEDIA:${png}\n\`\`\`\nafter`)
t('tag inside code fence stays literal', out.includes(`MEDIA:${png}`), out)

out = rewriteMedia(`MEDIA:${ghost}`)
t('nonexistent file stays as text', out === `MEDIA:${ghost}`, out)

// Denied-but-real file: write a fixture into the denied data dir so the case
// holds on any machine, then expect the quiet note — never the raw tag.
const deniedFile = path.join(homedir(), '.hermes-companion', 'media-test-denied.json')
writeFileSync(deniedFile, '{}')
out = rewriteMedia(`MEDIA:${deniedFile}`)
t('denied real file becomes not-shared note',
  !out.includes('frange-media:') && !out.includes('MEDIA:') && out.includes('protected file, not shared') && out.includes('media-test-denied.json'), out)
const deniedExtless = path.join(homedir(), '.hermes-companion', 'media-test-denied.tmp')
writeFileSync(deniedExtless, 'x')
out = rewriteMedia(`MEDIA:${deniedExtless}`)
t('denied unknown-ext file becomes not-shared note',
  !out.includes('frange-media:') && !out.includes('MEDIA:') && out.includes('protected file, not shared'), out)
try { unlinkSync(deniedFile); unlinkSync(deniedExtless) } catch { /* best effort */ }

out = rewriteMedia(`MEDIA:${png}MEDIA:${pdf}`)
t('two glued tags both rewrite',
  (out.match(/frange-media:/g) ?? []).length === 2, out)

out = rewriteMedia(`MEDIA:${weird}`)
t('unknown-ext existing file delivers (validated pass)',
  out.includes('frange-media:'), out)

out = rewriteMedia(`MEDIA:${ghost.replace('nope.png', 'nope.xyz')}`)
t('unknown-ext missing file stays as text', !out.includes('frange-media:'), out)

// registry entry is populated by the rewrite
out = rewriteMedia(`MEDIA:${pdf}`)
const m = /frange-media:([A-Za-z0-9_-]{22})\?/.exec(out)
t('link carries a registry id', !!m && mediaEntry(m[1])?.name === 'report.pdf', out)
t('link params carry mime+size',
  !!m && out.includes('t=application%2Fpdf') && out.includes('s='), out)

// ── validateMediaPath ────────────────────────────────────────────────────────

t('validate: existing file', validateMediaPath(pdf)?.path !== undefined)
t('validate: missing file → null', validateMediaPath(ghost) === null)
t('validate: relative path → null', validateMediaPath('foo/bar.png') === null)
t('validate: denied dir → null',
  validateMediaPath(path.join(homedir(), '.hermes-companion', 'bridge.json')) === null)
writeFileSync(path.join(dir, '.env'), 'K=V')
t('validate: .env basename → null', validateMediaPath(path.join(dir, '.env')) === null)

// ── mediaEmitWindow (streaming hold-back) ────────────────────────────────────

let [safe, hold] = mediaEmitWindow(`partial text MEDIA:${png}`)
t('holds unterminated tag tail', safe === 'partial text ' && hold === `MEDIA:${png}`);

[safe, hold] = mediaEmitWindow(`MEDIA:${png}\ntrailing text`)
t('newline releases the tag', safe.includes('MEDIA:') && hold === '');

[safe, hold] = mediaEmitWindow(`**MEDIA:${png}`)
t('holds emphasis prefix with tag', hold === `**MEDIA:${png}`);

[safe, hold] = mediaEmitWindow(`no tags here`)
t('no tag → all safe', safe === 'no tags here' && hold === '');

// ── rewriteLocalMarkdownLinks ────────────────────────────────────────────────

const winPng = png.replace(/\\/g, '/')
let link = rewriteLocalMarkdownLinks(`see ![chart](${winPng}) here`)
t('markdown image with abs path → frange-media',
  link.includes(`![chart](frange-media:`) && !link.includes(winPng), link)

link = rewriteLocalMarkdownLinks(`get [the report](${winPng.replace('chart.png', 'report.pdf')}) now`)
t('markdown file link with abs path → frange-media',
  link.includes(`[the report](frange-media:`), link)

link = rewriteLocalMarkdownLinks(`![chart](file:///${winPng})`)
t('file:// uri rewrites', link.includes('frange-media:'), link)

link = rewriteLocalMarkdownLinks(`![chart](chart.png)`, dir)
t('relative target resolves against cwd', link.includes('frange-media:'), link)

link = rewriteLocalMarkdownLinks(`![chart](chart.png)`)
t('relative target without cwd stays', link === `![chart](chart.png)`, link)

link = rewriteLocalMarkdownLinks(`[docs](https://example.com/x.png)`)
t('web link untouched', link === `[docs](https://example.com/x.png)`, link)

link = rewriteLocalMarkdownLinks(`![chart](${winPng.replace('chart.png', 'nope.png')})`)
t('missing file link untouched', !link.includes('frange-media:'), link)

link = rewriteLocalMarkdownLinks('```\n![chart](' + winPng + ')\n```')
t('link inside code fence stays literal', link.includes(winPng), link)

link = rewriteLocalMarkdownLinks(`![a](${winPng}) and ![b](${winPng})`)
t('two links in one line both rewrite', (link.match(/frange-media:/g) ?? []).length === 2, link)

const spacedLink = rewriteLocalMarkdownLinks(`![doc](<${spaced.replace(/\\/g, '/')}>)`)
t('angle-bracketed path with spaces rewrites', spacedLink.includes('frange-media:'), spacedLink)

// rewriteAgentMedia combines both passes and is idempotent
let combo = rewriteAgentMedia(`MEDIA:${pdf}\n![chart](${winPng})`)
t('agent combo: tag + link both rewrite', (combo.match(/frange-media:/g) ?? []).length === 2, combo)
t('agent combo idempotent', rewriteAgentMedia(combo) === combo, rewriteAgentMedia(combo))

// ── mediaEmitWindow: markdown link hold-back ─────────────────────────────────

;[safe, hold] = mediaEmitWindow(`text before [partial link`)
t('holds unclosed bracket', safe === 'text before ' && hold === '[partial link', `${JSON.stringify(safe)} / ${JSON.stringify(hold)}`);

;[safe, hold] = mediaEmitWindow(`text [link](C:/partial/pa`)
t('holds unclosed target', hold === '[link](C:/partial/pa', `${JSON.stringify(safe)} / ${JSON.stringify(hold)}`);

;[safe, hold] = mediaEmitWindow(`text [link](C:/done.png) after`)
t('complete link releases', hold === '', `${JSON.stringify(safe)} / ${JSON.stringify(hold)}`);

;[safe, hold] = mediaEmitWindow(`brackets in [prose] keep flowing`)
t('bracketed prose is not held', hold === '', `${JSON.stringify(safe)} / ${JSON.stringify(hold)}`);

;[safe, hold] = mediaEmitWindow(`ends at bracket [x]`)
t('buffer ending after ] holds (paren may come)', hold === '[x]', `${JSON.stringify(safe)} / ${JSON.stringify(hold)}`);

;[safe, hold] = mediaEmitWindow(`newline ends it [nope\nrest`)
t('newline inside brackets releases', hold === '', `${JSON.stringify(safe)} / ${JSON.stringify(hold)}`);

// ── blob cache + persistence ─────────────────────────────────────────────────

const dataDir = mkdtempSync(path.join(tmpdir(), 'frange-bridgetest-'))
configureMedia('test-secret', dataDir)

const blob = saveMediaBlob(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), 'shot', 'image/png')
t('blob saves and yields image markdown', !!blob && blob.md.startsWith('![') && blob.md.includes('shot.png'), blob?.md ?? 'null')

if (blob) {
  const id = /frange-media:([A-Za-z0-9_-]{22})/.exec(blob.md)?.[1] ?? ''
  const entry = mediaEntry(id)
  t('blob entry registered under media-cache', !!entry && entry.path.includes('media-cache'), entry?.path ?? 'none')
  t('blob cache file passes validation', !!entry && validateMediaPath(entry.path)?.path === entry.path, entry?.path ?? 'none')
}

t('oversize blob refused', saveMediaBlob(Buffer.alloc(101 * 1024 * 1024), 'big.bin', 'application/octet-stream') === null)

const regFile = path.join(dataDir, 'media-registry.json')
t('registry persisted to disk', existsSync(regFile) && readFileSync(regFile, 'utf8').includes('shot.png'),
  existsSync(regFile) ? 'file missing entry' : 'no file')

// A restart (fresh configure with the same dir) keeps serving stored links.
const persistedId = blob ? /frange-media:([A-Za-z0-9_-]{22})/.exec(blob.md)?.[1] ?? '' : ''
configureMedia('test-secret', dataDir)
t('registry survives reconfigure', !!persistedId && mediaEntry(persistedId)?.name === 'shot.png',
  mediaEntry(persistedId)?.name ?? 'missing')

// Inline data: images (Hermes embeds screenshots this way) become cached media.
const inlinePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const dataMd = 'look:\n\n![shot](data:image/png;base64,' + inlinePng.toString('base64') + ')\n\ndone'
const viaData = rewriteAgentMedia(dataMd)
t('data image becomes frange-media', /!\[shot\]\(frange-media:[A-Za-z0-9_-]{22}\?n=image-[0-9a-f]{16}\.png&t=image%2Fpng&s=\d+\)/.test(viaData) && !viaData.includes('base64,'), viaData.slice(0, 160))
t('data image keeps surrounding text', viaData.startsWith('look:') && viaData.trimEnd().endsWith('done'))
t('same data image reuses one id', rewriteAgentMedia(dataMd) === viaData)
t('svg data image left alone', rewriteAgentMedia('![x](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)').includes('data:image/svg+xml'))
t('data image inside code left alone', rewriteAgentMedia('`![shot](data:image/png;base64,' + inlinePng.toString('base64') + ')`').includes('base64,'))

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
