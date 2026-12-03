/**
 * MEDIA tag rewrite + validation tests. Run: npx tsx scripts/media.test.ts
 * Uses real temp files (validation requires the file to exist on disk).
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import path from 'node:path'
import { configureMedia, rewriteMedia, validateMediaPath, mediaEmitWindow, mediaEntry } from '../src/media.js'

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

out = rewriteMedia(`MEDIA:${path.join(homedir(), '.hermes-companion', 'bridge.json')}`)
t('denied path stays as text', !out.includes('frange-media:'), out)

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

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
