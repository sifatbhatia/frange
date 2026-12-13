/**
 * Bridge ↔ edge drift guard. Run: pnpm exec tsx scripts/edge-contract.test.ts (in apps/bridge)
 *
 * The media denylist/allowlist/MIME rules in src/media.ts and the cron key
 * allowlist in src/automation.ts are mirrored (or, for cron, deliberately not
 * mirrored) by the Rust edge in apps/edge/src. This test parses both sides'
 * source text, compares the tables, and fails on any drift not listed below.
 * There is no shared source of truth, so this file is the pin: a deliberate
 * table change on either side must update the matching EXPECTED_* here.
 *
 * Documented exceptions (pinned exactly — changing one is a deliberate edit):
 *  E1 RESOLVED 2026-12-12: Rust home denies now include `.config` and
 *     `Library/Keychains`; both sides match exactly.
 *  E2 RESOLVED 2026-12-12: Rust env basenames now include exact `.envrc`;
 *     Rust keeps the extra `.env-` prefix superset (pinned).
 *  E3 RESOLVED 2026-12-12: Rust two-level cred list now includes
 *     `whatsapp/session` + `matrix/store`; `platforms/pairing` stays covered
 *     by Rust's generalized `platforms/<any>/{session,store,pairing}` rule,
 *     which also covers TS's `platforms/whatsapp/session` + `platforms/matrix/store`.
 *  E4 RESOLVED 2026-12-12: Rust denies the `home` subdir at each Hermes root.
 *  E5 RESOLVED 2026-12-12: Rust roots honour $HERMES_HOME and check
 *     profiles/<name>/ credential stores at any depth (flat + two-level).
 *  E6 `downloads/connectors` is a TS allowlist entry; Rust has no entry and
 *     reaches allow via default-allow. Rust CACHE_SUBS merges TS cache +
 *     legacy cache dirs but early-allows only cache/<sub>; legacy dirs at a
 *     root allow via default-allow instead of TS's explicit allowlist.
 *  E7 Windows system dir: TS denies the dynamic %WINDIR%; Rust denies the
 *     drive-relative `:/windows/` prefix.
 *  E8 Lossless WebP: Rust also accepts the `tif` extension; TS keys `tiff`.
 *  E9 MIME maps differ by role (TS registration/delivery vs Rust serve-time
 *     Content-Type): 4 differing exts, 22 TS-only (Rust serves octet-stream),
 *     22 Rust-only — all pinned below.
 * E10 TS EXT_FOR_MIME (blob filename inference) has no Rust counterpart;
 *     edge uploads preserve the caller's mimeType in the .meta.json sidecar.
 * E11 Cron: edge defines NO cron allowlist (zero `cron` in apps/edge/src).
 *     /api/automation* is SWR-cached/invalidated by path prefix in edge and
 *     proxied to Python; validation lives in src/automation.ts only. The TS
 *     table is pinned exactly, and edge gaining any cron handling fails here
 *     so the comparison can be written deliberately.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const bridgeSrcDir = path.join(here, '..', 'src')
const edgeSrcDir = path.join(here, '..', '..', 'edge', 'src')

function readChecked(file: string): string {
  assert.ok(existsSync(file), `edge-contract: expected file missing: ${file}`)
  return readFileSync(file, 'utf8')
}

const tsMedia = readChecked(path.join(bridgeSrcDir, 'media.ts'))
const tsAutomation = readChecked(path.join(bridgeSrcDir, 'automation.ts'))
const rsMedia = readChecked(path.join(edgeSrcDir, 'media.rs'))
const rsLib = readChecked(path.join(edgeSrcDir, 'lib.rs'))
const rsSwr = readChecked(path.join(edgeSrcDir, 'swr_cache.rs'))
const edgeRsFiles = readdirSync(edgeSrcDir).filter(f => f.endsWith('.rs')).sort()
assert.ok(edgeRsFiles.length > 0, 'edge-contract: no .rs files found under apps/edge/src')
const allRs = edgeRsFiles.map(f => readChecked(path.join(edgeSrcDir, f))).join('\n')

// ── Parsers ───────────────────────────────────────────────────────────────────

function sliceBetween(src: string, from: string, to: string, what: string): string {
  const a = src.indexOf(from)
  assert.ok(a >= 0, `${what}: start marker not found: ${from}`)
  const b = src.indexOf(to, a + from.length)
  assert.ok(b >= 0, `${what}: end marker not found after ${from}: ${to}`)
  return src.slice(a, b)
}

function quoted(block: string, q: "'" | '"'): string[] {
  const re = q === "'" ? /'([^']*)'/g : /"([^"]*)"/g
  return [...block.matchAll(re)].map(m => m[1])
}

/** `const NAME[: T] = [ ... ]` — strings inside the first bracket after `=`. */
function tsConstArray(src: string, name: string): string[] {
  const m = new RegExp(`const ${name}\\b[^=]*=\\s*\\[([\\s\\S]*?)\\]`).exec(src)
  assert.ok(m, `TS ${name}: const array not found in bridge source`)
  return quoted(m[1], "'")
}

/** `const NAME: &[&str] = &[ ... ];` in Rust. */
function rsConstArray(src: string, name: string): string[] {
  const m = new RegExp(`const ${name}\\b[^=]*= &\\[([\\s\\S]*?)\\];`).exec(src)
  assert.ok(m, `Rust ${name}: const array not found in edge source`)
  return quoted(m[1], '"')
}

function sorted(xs: Iterable<string>): string[] { return [...xs].sort() }

function assertSetEqual(actual: Iterable<string>, expected: Iterable<string>, label: string): void {
  const a = new Set(actual)
  const e = new Set(expected)
  const missing = [...e].filter(x => !a.has(x))
  const extra = [...a].filter(x => !e.has(x))
  assert.ok(
    missing.length === 0 && extra.length === 0,
    `${label} drift — missing: ${JSON.stringify(missing)} extra: ${JSON.stringify(extra)}`,
  )
}

function parseTsMimeMap(): Map<string, string> {
  const block = sliceBetween(tsMedia, 'const MIME_BY_EXT', '\n}\n', 'TS MIME_BY_EXT')
  const out = new Map<string, string>()
  for (const m of block.matchAll(/(?:'([^']+)'|([A-Za-z0-9_]+))\s*:\s*'([^']+)'/g)) {
    out.set(m[1] ?? m[2], m[3])
  }
  return out
}

function parseRsMimeMap(): Map<string, string> {
  const block = sliceBetween(rsMedia, 'fn mime_for', 'pub async fn serve_media_handler', 'Rust mime_for')
  const out = new Map<string, string>()
  for (const m of block.matchAll(/((?:"[^"]+"(?:\s*\|\s*"[^"]+")*))\s*=>\s*"([^"]+)"/g)) {
    for (const ext of quoted(m[1], '"')) out.set(ext, m[2])
  }
  return out
}

type NameRule = { kind: 'exact' | 'prefix'; value: string }

function parseTsEnvRules(): NameRule[] {
  const block = sliceBetween(tsMedia, 'function isEnvBasename', '\n}\n', 'TS isEnvBasename')
  return [...block.matchAll(/(===|startsWith\()\s*'([^']+)'/g)]
    .map(m => ({ kind: m[1] === '===' ? 'exact' as const : 'prefix' as const, value: m[2] }))
}

function parseRsEnvRules(): NameRule[] {
  const line = rsMedia.split(/\r?\n/).map(l => l.trim()).find(l => l.startsWith('if name =='))
  assert.ok(line, 'Rust env basename rule line not found (expected `if name == ".env" ...`)')
  return [...line.matchAll(/(==|starts_with\()\s*"([^"]+)"/g)]
    .map(m => ({ kind: m[1] === '==' ? 'exact' as const : 'prefix' as const, value: m[2] }))
}

function ruleKeys(rules: NameRule[]): string[] {
  return rules.map(r => `${r.kind}:${r.value}`).sort()
}

// ── Parsed tables ─────────────────────────────────────────────────────────────

const tsMime = parseTsMimeMap()
const rsMime = parseRsMimeMap()
const tsSystemPrefixes = tsConstArray(tsMedia, 'SYSTEM_DENIED_PREFIXES')
const tsHomeSubpaths = tsConstArray(tsMedia, 'DENIED_HOME_SUBPATHS')
const tsCredRels = tsConstArray(tsMedia, 'HERMES_CREDENTIAL_RELS')
const tsCacheSubdirs = tsConstArray(tsMedia, 'HERMES_CACHE_SUBDIRS')
const tsLegacyCacheDirs = tsConstArray(tsMedia, 'HERMES_LEGACY_CACHE_DIRS')

const rsSystemPrefixesRaw = (/for pfx in \[([^\]]*)\]/.exec(rsMedia)?.[1] ?? '')
assert.ok(rsSystemPrefixesRaw, 'Rust system denied prefixes: `for pfx in [...]` not found in media.rs')
const rsSystemPrefixes = quoted(rsSystemPrefixesRaw, '"')
const rsHomeSubpathsRaw = (/for sub in \[([^\]]*)\]/.exec(rsMedia)?.[1] ?? '')
assert.ok(rsHomeSubpathsRaw, 'Rust home denied subpaths: `for sub in [...]` not found in media.rs')
const rsHomeSubpaths = quoted(rsHomeSubpathsRaw, '"')
const rsCredFiles = rsConstArray(rsMedia, 'CRED_FILES')
const rsCredDirs = rsConstArray(rsMedia, 'CRED_DIRS')
const rsCacheSubs = rsConstArray(rsMedia, 'CACHE_SUBS')
const rsTwoLevelRaw = (/\[([^\]]*)\]\.contains\(&two\.as_str\(\)\)/.exec(rsMedia)?.[1] ?? '')
assert.ok(rsTwoLevelRaw, 'Rust two-level cred list not found (`[...].contains(&two.as_str())`)')
const rsTwoLevel = quoted(rsTwoLevelRaw, '"')
const rsPlatformsThirdRaw = (/comps\[0\] == "platforms" && \[([^\]]*)\]\.contains\(&comps\[2\]/.exec(rsMedia)?.[1] ?? '')
assert.ok(rsPlatformsThirdRaw, 'Rust platforms/<x>/<third> rule not found in media.rs')
const rsPlatformsThird = quoted(rsPlatformsThirdRaw, '"')

let passed = 0
let failed = 0
function test(name: string, fn: () => void): void {
  try {
    fn()
    passed++
    console.log(`PASS  ${name}`)
  } catch (e) {
    failed++
    console.log(`FAIL  ${name}\n      ${(e as Error).message}`)
  }
}

// ── Sanity: parsers actually found the tables (an empty parse must not pass) ──

test('parsers found non-trivial tables on both sides', () => {
  assert.ok(tsMime.size >= 50, `TS MIME_BY_EXT parsed only ${tsMime.size} entries (parser broken?)`)
  assert.ok(rsMime.size >= 50, `Rust mime_for parsed only ${rsMime.size} entries (parser broken?)`)
  assert.ok(tsCredRels.length >= 30, `TS HERMES_CREDENTIAL_RELS parsed only ${tsCredRels.length}`)
  assert.ok(rsCredFiles.length >= 20, `Rust CRED_FILES parsed only ${rsCredFiles.length}`)
  assert.ok(tsSystemPrefixes.length >= 9, `TS SYSTEM_DENIED_PREFIXES parsed only ${tsSystemPrefixes.length}`)
  assert.ok(rsSystemPrefixes.length >= 9, `Rust system prefixes parsed only ${rsSystemPrefixes.length}`)
})

// ── Media: system + home denylists ────────────────────────────────────────────

test('system denied prefixes match exactly (trailing slash normalized)', () => {
  assertSetEqual(
    rsSystemPrefixes.map(p => p.replace(/\/$/, '')),
    tsSystemPrefixes,
    'SYSTEM_DENIED_PREFIXES (bridge src/media.ts) vs Rust pfx list (edge media.rs)',
  )
})

test('E1 resolved: home denied subpaths match exactly (Rust aligned 2026-12-12)', () => {
  assertSetEqual(
    rsHomeSubpaths,
    tsHomeSubpaths,
    'DENIED_HOME_SUBPATHS vs Rust home sub list (E1 resolved)',
  )
})

// ── Media: env basenames ──────────────────────────────────────────────────────

test('E2 resolved: env basename rules — Rust adds .envrc and keeps the .env- prefix superset', () => {
  assert.deepEqual(ruleKeys(parseTsEnvRules()), ['exact:.env', 'exact:.envrc', 'prefix:.env.'], 'TS isEnvBasename rules changed')
  assertSetEqual(
    ruleKeys(parseRsEnvRules()),
    ['exact:.env', 'exact:.envrc', 'prefix:.env.', 'prefix:.env-'],
    'Rust env basename rules changed (E2 resolved)',
  )
})

// ── Media: Hermes credential rels ─────────────────────────────────────────────

test('credential top-level names match: TS flat rels = Rust CRED_FILES ∪ CRED_DIRS (disjoint)', () => {
  const tsFlat = tsCredRels.filter(r => !r.includes('/'))
  assertSetEqual([...rsCredFiles, ...rsCredDirs], tsFlat, 'TS HERMES_CREDENTIAL_RELS (no slash) vs Rust CRED_FILES+CRED_DIRS')
  assertSetEqual(rsCredFiles.filter(f => rsCredDirs.includes(f)), [], 'Rust CRED_FILES ∩ CRED_DIRS must be empty')
})

test('E3 resolved: two-level cred rels — Rust = TS two-level minus {platforms/pairing} (generalized platforms rule covers it)', () => {
  const tsTwoLevel = tsCredRels.filter(r => r.split('/').length === 2)
  const exception = ['platforms/pairing']
  assertSetEqual(rsTwoLevel, tsTwoLevel.filter(r => !exception.includes(r)), 'Rust two-level cred list vs TS two-level rels (E3 resolved)')
  for (const x of ['whatsapp/session', 'matrix/store']) {
    assert.ok(rsTwoLevel.includes(x), `E3 regression: Rust no longer denies ${x}`)
  }
  for (const x of exception) {
    assert.ok(tsTwoLevel.includes(x), `E3 stale: TS no longer lists ${x}`)
    assert.ok(!rsTwoLevel.includes(x), `E3: Rust now lists ${x} explicitly; drop it from the exception`)
  }
})

test('E3: Rust platforms/<any>/{session,store,pairing} is pinned and covers TS deeper rels', () => {
  assertSetEqual(rsPlatformsThird, ['pairing', 'session', 'store'], 'Rust platforms third-component set (E3)')
  const tsDeeper = tsCredRels.filter(r => r.split('/').length >= 3).sort()
  assert.deepEqual(tsDeeper, ['platforms/matrix/store', 'platforms/whatsapp/session'], 'TS deeper credential rels (len>=3) changed')
  for (const rel of tsDeeper) {
    const third = rel.split('/')[2]
    assert.ok(rsPlatformsThird.includes(third), `TS deeper rel ${rel} third component ${third} not covered by Rust platforms rule`)
  }
})

test('E4/E5 resolved: Rust denies hermes-root `home`, honours HERMES_HOME, and checks profiles at any depth', () => {
  assert.ok(/denied\.push\(path\.join\(r, 'home'\)\)/.test(tsMedia), 'TS no longer denies hermes-root `home` subdir; update E4')
  assert.ok(rsMedia.includes('comps[0] == "home"'), 'Rust media.rs lost the `home` deny; update E4')
  assert.ok(tsMedia.includes('HERMES_HOME') && tsMedia.includes("'profiles'"), 'TS hermesRoots() HERMES_HOME/profiles enumeration not found; update E5')
  assert.ok(rsMedia.includes('HERMES_HOME'), 'Rust media.rs no longer reads HERMES_HOME; update E5')
  assert.ok(rsMedia.includes('for c in &comps[1..]'), 'Rust profiles any-depth credential check not found; update E5')
})

test('cache subdirs match: Rust CACHE_SUBS = TS HERMES_CACHE_SUBDIRS ∪ HERMES_LEGACY_CACHE_DIRS', () => {
  assertSetEqual(rsCacheSubs, [...tsCacheSubdirs, ...tsLegacyCacheDirs], 'Rust CACHE_SUBS vs TS cache dir tables')
})

test('E6: downloads/connectors is a TS-only allowlist entry (Rust default-allows)', () => {
  assert.ok(tsMedia.includes("'downloads', 'connectors'"), 'TS downloads/connectors allowlist entry not found; update E6')
  assert.ok(!rsMedia.includes('downloads'), 'Rust media.rs gained a downloads rule; update E6')
})

test('companion data-dir carveouts exist on both sides (workspace + media-cache)', () => {
  assert.ok(tsMedia.includes("'.hermes-companion'"), 'TS companion-dir deny not found')
  assert.ok(tsMedia.includes("'workspace'") && tsMedia.includes('media-cache'), 'TS workspace/media-cache allowlist not found')
  assert.ok(rsMedia.includes('join("workspace")') && rsMedia.includes('join("media-cache")'), 'Rust workspace/media-cache carveout not found')
  assert.ok(rsMedia.includes('starts_with(&companion)'), 'Rust companion-dir deny (starts_with(&companion)) not found')
})

test('E7: Windows system dir — TS %WINDIR% vs Rust :/windows/', () => {
  assert.ok(tsMedia.includes('WINDIR'), 'TS WINDIR deny not found; update E7')
  assert.ok(rsMedia.includes(':/windows/'), 'Rust :/windows/ deny not found; update E7')
})

test('max media size matches (100 MiB)', () => {
  const tsMax = (/const MAX_BYTES = ([0-9][0-9 *]*)/.exec(tsMedia)?.[1] ?? '').replace(/\s+/g, '')
  const rsMax = (/meta\.len\(\) > ([0-9][0-9 *]*)/.exec(rsMedia)?.[1] ?? '').replace(/\s+/g, '')
  assert.ok(tsMax && rsMax, `MAX_BYTES parse failed (TS=${tsMax} Rust=${rsMax})`)
  assert.equal(rsMax, tsMax, 'MAX_BYTES drift between bridge media.ts and edge media.rs')
  assert.equal(tsMax, '100*1024*1024', 'MAX_BYTES pin changed; deliberate edit required')
})

// ── Media: lossless WebP ──────────────────────────────────────────────────────

test('E8: lossless transcode exts — Rust = TS (via MIME) ∪ {tif}', () => {
  const tsMimesRaw = (/LOSSLESS_TRANSCODE_MIMES = new Set\(\[([^\]]*)\]\)/.exec(tsMedia)?.[1] ?? '')
  assert.ok(tsMimesRaw, 'TS LOSSLESS_TRANSCODE_MIMES not found')
  const tsExts = quoted(tsMimesRaw, "'").map(mime => {
    const ext = [...tsMime].find(([, v]) => v === mime)?.[0]
    assert.ok(ext, `TS lossless mime ${mime} has no ext in MIME_BY_EXT`)
    return ext
  })
  const rsLine = rsMedia.split(/\r?\n/).find(l => l.includes('matches!(ext.as_str()'))
  assert.ok(rsLine, 'Rust lossless_webp ext match not found')
  const rsExts = quoted(rsLine, '"')
  assertSetEqual(rsExts, [...tsExts, 'tif'], 'lossless exts (E8: Rust-only tif)')
})

// ── Media: MIME maps ──────────────────────────────────────────────────────────

test('E9: MIME differing exts are exactly the documented four', () => {
  const differing: Record<string, { ts: string; rust: string }> = {}
  for (const ext of sorted([...tsMime.keys()].filter(k => rsMime.has(k)))) {
    const t = tsMime.get(ext)!
    const r = rsMime.get(ext)!
    if (t !== r) differing[ext] = { ts: t, rust: r }
  }
  assert.deepEqual(differing, {
    html: { ts: 'text/html', rust: 'text/plain; charset=utf-8' },
    md: { ts: 'text/markdown', rust: 'text/plain; charset=utf-8' },
    opus: { ts: 'audio/ogg', rust: 'audio/opus' },
    txt: { ts: 'text/plain', rust: 'text/plain; charset=utf-8' },
  }, 'MIME_BY_EXT vs mime_for differing exts drifted (E9) — update the exception deliberately')
})

test('E9: TS-only MIME exts are pinned (Rust serves them as octet-stream)', () => {
  const tsOnly = [...tsMime.keys()].filter(k => !rsMime.has(k))
  assertSetEqual(tsOnly, [
    '3gp', 'apk', 'avi', 'bz2', 'epub', 'geojson', 'gpx', 'htm', 'ipa', 'key',
    'kmz', 'kml', 'm2a', 'odp', 'ods', 'odt', 'ppt', 'rtf', 'tgz', 'tiff', 'tsv', 'xz',
  ], 'TS-only MIME exts (E9)')
  assert.ok(rsMedia.includes('_ => "application/octet-stream"'), 'Rust mime_for octet-stream default arm not found')
  assert.ok(tsMedia.includes("'application/octet-stream'"), 'TS octet-stream fallback not found')
})

test('E9: Rust-only MIME exts and their values are pinned', () => {
  const rustOnly: Record<string, string> = {}
  for (const ext of sorted([...rsMime.keys()].filter(k => !tsMime.has(k)))) rustOnly[ext] = rsMime.get(ext)!
  const plain = 'text/plain; charset=utf-8'
  assert.deepEqual(rustOnly, {
    avif: 'image/avif', c: plain, cpp: plain, cs: plain, css: plain, go: plain,
    h: plain, heic: 'image/heic', heif: 'image/heif', java: plain, js: plain,
    jsx: plain, kt: plain, log: plain, ps1: plain, py: plain, rb: plain,
    rs: plain, sh: plain, swift: plain, ts: plain, tsx: plain,
  }, 'Rust-only mime_for exts drifted (E9)')
})

test('E10: TS EXT_FOR_MIME has no Rust counterpart (sidecar keeps caller mime)', () => {
  assert.ok(tsMedia.includes('const EXT_FOR_MIME'), 'TS EXT_FOR_MIME not found; update E10')
  assert.ok(rsMedia.includes('"mimeType": mime_type'), 'Rust upload sidecar mimeType pin not found; update E10')
})

// ── Cron: TS table pinned, edge has no mirror (E11) ───────────────────────────

const EXPECTED_CRON: Record<string, string[]> = {
  list: ['action', 'include_disabled', 'profile'],
  add: ['action', 'name', 'schedule', 'prompt', 'repeat', 'continuity', 'deliver', 'profile'],
  remove: ['action', 'job_id', 'name', 'profile'],
  pause: ['action', 'job_id', 'name', 'profile'],
  resume: ['action', 'job_id', 'name', 'profile'],
}

test('E11: TS CRON_ALLOWED_KEYS is pinned exactly', () => {
  const block = sliceBetween(tsAutomation, 'const CRON_ALLOWED_KEYS', '\n}\n', 'TS CRON_ALLOWED_KEYS')
  const parsed: Record<string, string[]> = {}
  for (const m of block.matchAll(/(\w+):\s*\[([^\]]*)\]/g)) parsed[m[1]] = quoted(m[2], "'")
  assert.deepEqual(parsed, EXPECTED_CRON, 'CRON_ALLOWED_KEYS (src/automation.ts) changed — deliberate edit required')
  assert.ok(tsAutomation.includes('CRON_ALLOWED_KEYS[action]'), 'automation.ts no longer enforces CRON_ALLOWED_KEYS; update E11')
  assert.ok(tsAutomation.includes("'cron.manage'"), 'automation.ts cron.manage RPC call not found; update E11')
})

test('E11: edge defines no cron allowlist — it SWR-caches /api/automation and proxies the rest', () => {
  assert.ok(!/cron/i.test(allRs), 'apps/edge/src now mentions cron — write the Rust table comparison (E11)')
  assert.ok(!allRs.includes('include_disabled'), 'apps/edge/src now references include_disabled — write the Rust table comparison (E11)')
  assert.ok(!allRs.includes('CRON_ALLOWED'), 'apps/edge/src now defines CRON_ALLOWED* — write the Rust table comparison (E11)')
  // The automation behaviour edge DOES have: cached GET + mutation invalidation + fallback proxy.
  assert.ok(rsSwr.includes('"/api/automation"'), 'edge SWR policy for /api/automation not found; update E11')
  assert.ok(rsSwr.includes('path.starts_with("/api/automation")'), 'edge /api/automation mutation invalidation not found; update E11')
  assert.ok(rsLib.includes('.fallback(any(smart_proxy_handler))'), 'edge fallback proxy route not found; update E11')
})

console.log(`\nedge-contract: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
