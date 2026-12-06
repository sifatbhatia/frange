/**
 * Writes the Expo card document (apps/mobile/src/lib/card-document.ts) for the same two
 * samples the Windows test emits, so scripts/card-shell-check.mjs can prove the Expo host
 * script parses and runs in a real browser shell too.
 * Run: npx tsx scripts/card-shell-expo.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildDocument } from '../apps/mobile/src/lib/card-document'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'artifacts', 'card-shell')
mkdirSync(dir, { recursive: true })

const sample = {
  html: '<div id="out">static</div><button onclick="bump()">Go</button>',
  css: '#out{color:var(--frange-accent)}',
  jsFunctions: { bump: "function () { document.getElementById('out').textContent = 'clicked' }" },
  jsExpressions: { boot: "(function(){ document.getElementById('out').textContent = 'ran' })()" },
}
writeFileSync(join(dir, 'expo-sample.html'), buildDocument(sample))

const throwing = {
  html: '<div id="out">static</div>',
  jsExpressions: { boot: "(function(){ throw new Error('boom') })()" },
}
writeFileSync(join(dir, 'expo-sample-throws.html'), buildDocument(throwing))

console.log('wrote expo-sample.html and expo-sample-throws.html to', dir)
