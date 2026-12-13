/**
 * Shared transcript fixtures (tests-shared/transcript) — the canonical data every platform's
 * rendering tests run against. This test is the shape contract: every file parses, every message
 * is a valid AguiHistoryMessage the bridge could have produced, references are intact, and the
 * expectations are well-formed. Run: npx tsx scripts/shared-fixtures.test.ts
 *
 * The documented shape lives in tests-shared/transcript/README.md — keep them in sync.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../tests-shared/transcript')

let pass = 0, fail = 0
const t = (name: string, cond: boolean, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; console.log(`FAIL  ${name}  ${extra}`) }
}

type Obj = Record<string, unknown>
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)
const isStr = (x: unknown): x is string => typeof x === 'string'
const isNum = (x: unknown): x is number => typeof x === 'number'

/* Keys toAguiMessages can emit — a fixture using anything else is drift from what the bridge produces. */
const MESSAGE_KEYS = new Set(['id', 'role', 'content', 'ts', 'toolCalls', 'toolCallId', 'activityType', 'activityContent', 'contentPending', 'reactions', 'tone', 'summary', 'detail'])
const ROLES = new Set(['user', 'assistant', 'reasoning', 'tool', 'activity', 'system'])
const ACTIVITY_STATUSES = new Set(['building', 'ready', 'error'])
const ITEM_KINDS = new Set(['user', 'assistant', 'work', 'activity', 'system'])
const PLATFORMS = new Set(['windows', 'android', 'apple'])

function checkMessage(m: unknown, where: string): string[] {
  const problems: string[] = []
  if (!isObj(m)) return [`${where}: not an object`]
  for (const key of Object.keys(m)) if (!MESSAGE_KEYS.has(key)) problems.push(`${where}: unknown key "${key}"`)
  if (!isStr(m.id) || !/^h-\d+(-r|-p\d+|-ui\d+|-res)?$/.test(m.id)) problems.push(`${where}: id ${JSON.stringify(m.id)} is not an h-<rowId> id`)
  if (!isStr(m.role) || !ROLES.has(m.role)) problems.push(`${where}: bad role ${JSON.stringify(m.role)}`)
  if ('content' in m && !isStr(m.content)) problems.push(`${where}: content is not a string`)
  if ('ts' in m && !isNum(m.ts)) problems.push(`${where}: ts is not a number`)
  if ('toolCalls' in m) {
    const calls = m.toolCalls
    if (!Array.isArray(calls)) problems.push(`${where}: toolCalls is not an array`)
    else for (const [i, call] of calls.entries()) {
      if (!isObj(call) || !isStr(call.id) || !isObj(call.function) || !isStr((call.function as Obj).name) || !isStr((call.function as Obj).arguments))
        problems.push(`${where}: toolCalls[${i}] is not {id, function:{name, arguments}}`)
    }
  }
  if ('toolCallId' in m && !isStr(m.toolCallId)) problems.push(`${where}: toolCallId is not a string`)
  if (m.role === 'activity') {
    if (m.activityType !== 'open-generative-ui') problems.push(`${where}: activity without open-generative-ui type`)
    if (!isObj(m.activityContent)) problems.push(`${where}: activity without content`)
    else if (!isStr(m.activityContent.status) || !ACTIVITY_STATUSES.has(m.activityContent.status as string))
      problems.push(`${where}: activity status ${JSON.stringify(m.activityContent.status)}`)
  }
  if (m.role === 'system') {
    if (m.tone !== 'machinery') problems.push(`${where}: system row with tone ${JSON.stringify(m.tone)}`)
    if (!isStr(m.summary) || m.summary.length === 0) problems.push(`${where}: system row without a summary`)
    if ('detail' in m && !isStr(m.detail)) problems.push(`${where}: detail is not a string`)
  } else if ('tone' in m || 'summary' in m || 'detail' in m) problems.push(`${where}: tone/summary/detail on a non-system row`)
  if ('contentPending' in m && typeof m.contentPending !== 'boolean') problems.push(`${where}: contentPending is not a boolean`)
  if ('reactions' in m) {
    const reactions = m.reactions
    if (!Array.isArray(reactions)) problems.push(`${where}: reactions is not an array`)
    else for (const [i, r] of reactions.entries())
      if (!isObj(r) || !isStr(r.emoji) || !isStr(r.author)) problems.push(`${where}: reactions[${i}] is not {emoji, author}`)
  }
  return problems
}

/** Referential integrity: tool rows reference a call an earlier assistant row made. */
function checkReferences(messages: Obj[], where: string): string[] {
  const problems: string[] = []
  const ids = new Set<string>()
  for (const m of messages) {
    if (ids.has(m.id as string)) problems.push(`${where}: duplicate id ${m.id}`)
    ids.add(m.id as string)
  }
  const calls = new Set<string>()
  for (const m of messages) {
    for (const call of (m.toolCalls as Obj[] | undefined) ?? []) calls.add(call.id as string)
    if (m.role === 'tool') {
      if (!isStr(m.toolCallId)) problems.push(`${where}: tool row ${m.id} has no toolCallId`)
      else if (!calls.has(m.toolCallId)) problems.push(`${where}: tool row ${m.id} answers unknown call ${m.toolCallId}`)
    }
  }
  return problems
}

function checkOutline(entries: unknown, where: string): string[] {
  const problems: string[] = []
  if (!Array.isArray(entries)) return [`${where}: outline is not an array`]
  for (const [i, entry] of entries.entries()) {
    const at = `${where}[${i}]`
    if (!isObj(entry) || !isStr(entry.kind) || !ITEM_KINDS.has(entry.kind)) { problems.push(`${at}: bad kind`); continue }
    if (entry.kind === 'work') {
      if (!Array.isArray(entry.entries)) problems.push(`${at}: work without entries array`)
      else for (const [j, e] of (entry.entries as unknown[]).entries()) {
        if (!isObj(e) || (e.kind !== 'reasoning' && e.kind !== 'tool')) problems.push(`${at}.entries[${j}]: bad entry kind`)
      }
    }
    if (entry.kind === 'system') {
      if ('summary' in entry && !isStr(entry.summary)) problems.push(`${at}: system summary is not a string`)
      if ('detail' in entry && !isStr(entry.detail)) problems.push(`${at}: system detail is not a string`)
    }
    if (entry.kind !== 'system' && ('summary' in entry || 'detail' in entry)) problems.push(`${at}: summary/detail on a non-system item`)
    if (entry.kind !== 'work' && 'entries' in entry) problems.push(`${at}: entries on a non-work item`)
  }
  return problems
}

const fixtureDirs = ['history', 'scenarios']
const files: { dir: string; file: string; json: Obj }[] = []
for (const dir of fixtureDirs) {
  for (const file of readdirSync(path.join(root, dir)).filter(f => f.endsWith('.json')).sort()) {
    const text = readFileSync(path.join(root, dir, file), 'utf8')
    try {
      const json = JSON.parse(text)
      files.push({ dir, file, json })
      t(`${dir}/${file}: parses as JSON`, true)
    } catch (e) {
      t(`${dir}/${file}: parses as JSON`, false, String(e))
    }
  }
}
t('fixture set is not empty', files.length >= 10, `${files.length} files`)

for (const { file, json } of files.filter(f => f.dir === 'history')) {
  const base = file.replace('.json', '')
  t(`${file}: name matches filename`, json.name === base, JSON.stringify(json.name))
  const messages = json.messages
  if (!Array.isArray(messages) || messages.length === 0) { t(`${file}: has messages`, false); continue }
  const problems = messages.flatMap((m, i) => checkMessage(m, `${file} messages[${i}]`))
  problems.push(...checkReferences(messages as Obj[], file))
  t(`${file}: messages conform to the canonical shape`, problems.length === 0, problems.slice(0, 3).join(' | '))

  const expect = json.expect
  const outlineProblems: string[] = []
  if (!isObj(expect)) outlineProblems.push('expect missing')
  else {
    const hasFull = 'items' in expect
    const hasWindowed = 'itemCount' in expect || 'head' in expect || 'tail' in expect
    if (hasFull === hasWindowed) outlineProblems.push('expect needs exactly one of items or itemCount+head+tail')
    if ('items' in expect) outlineProblems.push(...checkOutline(expect.items, `${file} expect.items`))
    if ('head' in expect) outlineProblems.push(...checkOutline(expect.head, `${file} expect.head`))
    if ('tail' in expect) outlineProblems.push(...checkOutline(expect.tail, `${file} expect.tail`))
    if ('itemCount' in expect && !isNum(expect.itemCount)) outlineProblems.push('itemCount is not a number')
    // The outline cannot invent ids: every id it asserts must exist in the messages.
    const known = new Set((messages as Obj[]).map(m => m.id as string))
    for (const listName of ['items', 'head', 'tail'] as const)
      for (const entry of (expect[listName] as Obj[] | undefined) ?? [])
        if (isObj(entry) && 'id' in entry && !known.has(entry.id as string)) outlineProblems.push(`outline id ${entry.id} is not in messages`)
  }
  t(`${file}: expectations are well-formed`, outlineProblems.length === 0, outlineProblems.slice(0, 3).join(' | '))
}

for (const { file, json } of files.filter(f => f.dir === 'scenarios')) {
  const base = file.replace('.json', '')
  t(`${file}: name matches filename`, json.name === base, JSON.stringify(json.name))
  const problems: string[] = []
  const seed = isObj(json.seed) ? json.seed : {}
  const seedHistory = Array.isArray(seed.history) ? (seed.history as Obj[]) : []
  if ('history' in seed) for (const [i, m] of seedHistory.entries()) problems.push(...checkMessage(m, `${file} seed.history[${i}]`))
  if ('history' in seed) problems.push(...checkReferences(seedHistory, `${file} seed`))
  const liveUser = Array.isArray(seed.liveUser) ? seed.liveUser : []
  if ('liveUser' in seed && !liveUser.every(isStr)) problems.push(`${file}: liveUser entries must be strings`)

  if (!Array.isArray(json.events) || json.events.length === 0) problems.push(`${file}: events missing`)
  else for (const [i, ev] of (json.events as unknown[]).entries()) {
    if (!isObj(ev) || !isStr(ev.type)) { problems.push(`${file} events[${i}]: no type`); continue }
    if (ev.type === 'CUSTOM' && !isStr(ev.name)) problems.push(`${file} events[${i}]: CUSTOM without a name`)
    if (ev.name === 'hermes.reaction') {
      const value = ev.value
      if (!isObj(value) || !Array.isArray(value.reactions)) problems.push(`${file} events[${i}]: reaction without reactions array`)
    }
  }

  // Expectation keys reference a seeded history id or a live:N within range.
  const expect = isObj(json.expect) ? json.expect : {}
  const seededIds = new Set(seedHistory.map(m => m.id as string))
  const reactionKeys = (reactions: unknown, where: string) => {
    if (!isObj(reactions)) { problems.push(`${where}: not an object`); return }
    for (const [key, value] of Object.entries(reactions)) {
      const live = /^live:(\d+)$/.exec(key)
      if (live) { if (Number(live[1]) >= liveUser.length) problems.push(`${where}: ${key} but only ${liveUser.length} live messages`) }
      else if (!seededIds.has(key)) problems.push(`${where}: ${key} is not a seeded history id`)
      if (!Array.isArray(value) || !value.every(isStr)) problems.push(`${where}: ${key} must be a string array`)
    }
  }
  if ('reactions' in expect) reactionKeys(expect.reactions, `${file} expect.reactions`)
  if ('system' in expect) {
    const systems = expect.system
    if (!Array.isArray(systems)) problems.push(`${file}: expect.system not an array`)
    else for (const [i, entry] of systems.entries()) {
      if (!isObj(entry) || !isStr(entry.summary) || entry.summary.length === 0) problems.push(`${file}: expect.system[${i}] needs a summary string`)
      else {
        if ('detail' in entry && !isStr(entry.detail)) problems.push(`${file}: expect.system[${i}] detail is not a string`)
        if ('beforeAssistant' in entry && !isStr(entry.beforeAssistant)) problems.push(`${file}: expect.system[${i}] beforeAssistant is not a string`)
      }
    }
  }
  if ('assistant' in expect) {
    if (!isObj(expect.assistant)) problems.push(`${file}: expect.assistant not an object`)
    else for (const [id, want] of Object.entries(expect.assistant as Obj))
      if (!isObj(want) || ('text' in want && !isStr(want.text)) || ('streaming' in want && typeof want.streaming !== 'boolean'))
        problems.push(`${file}: expect.assistant.${id} malformed`)
  }
  if ('itemCount' in expect && !isNum(expect.itemCount)) problems.push(`${file}: itemCount not a number`)
  if ('platforms' in expect) {
    if (!isObj(expect.platforms)) problems.push(`${file}: platforms not an object`)
    else for (const [platform, override] of Object.entries(expect.platforms as Obj)) {
      if (!PLATFORMS.has(platform)) problems.push(`${file}: unknown platform ${platform}`)
      if (!isObj(override)) continue
      for (const key of Object.keys(override)) if (!['reactions', 'assistant', 'itemCount', 'system'].includes(key)) problems.push(`${file}: platform override key ${key} is not overridable`)
      if ('reactions' in override) reactionKeys(override.reactions, `${file} platforms.${platform}.reactions`)
      // A divergence must be documented, not silent.
      if (!isStr(json.description) || !json.description.toLowerCase().includes('diverge')) problems.push(`${file}: platform overrides need 'diverge' documented in the description`)
    }
  }
  t(`${file}: scenario is well-formed`, problems.length === 0, problems.slice(0, 3).join(' | '))
}

/* ── Shared pure-contract fixtures (tests-shared/contracts) ───────────────────
 * Shape contract for the platform-neutral cases ContractFixtureTests run on Windows,
 * Android and Apple: cron payloads, frange-media parsing and the reconnect ladder.
 * The documented shape lives in tests-shared/contracts/README.md — keep them in sync. */

const contractsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../tests-shared/contracts')
const readContract = (file: string): Obj | null => {
  try {
    const json = JSON.parse(readFileSync(path.join(contractsRoot, file), 'utf8')) as Obj
    t(`contracts/${file}: parses as JSON`, true)
    return json
  } catch (e) {
    t(`contracts/${file}: parses as JSON`, false, String(e))
    return null
  }
}

{
  const CRON_OPS = new Set(['create', 'pause', 'resume', 'remove', 'toggle', 'mutation'])
  const CREATE_KEYS = new Set(['action', 'name', 'schedule', 'prompt', 'deliver'])
  const MUTATION_KEYS = new Set(['action', 'job_id', 'profile'])
  const cron = readContract('cron.json')
  if (cron) {
    const problems: string[] = []
    if (cron.name !== 'cron') problems.push(`name ${JSON.stringify(cron.name)} is not "cron"`)
    const cases = Array.isArray(cron.cases) ? (cron.cases as Obj[]) : []
    if (cases.length === 0) problems.push('cases missing or empty')
    const seen = new Set<string>()
    for (const [i, c] of cases.entries()) {
      const at = `cron.json cases[${i}]`
      if (!isObj(c)) { problems.push(`${at}: not an object`); continue }
      if (!isStr(c.name) || c.name.length === 0) problems.push(`${at}: no name`)
      else if (seen.has(c.name)) problems.push(`${at}: duplicate case name ${c.name}`)
      else seen.add(c.name)
      if (!isStr(c.op) || !CRON_OPS.has(c.op)) problems.push(`${at}: bad op ${JSON.stringify(c.op)}`)
      if (!isObj(c.input)) problems.push(`${at}: input missing`)
      const hasExpect = 'expect' in c
      const hasError = 'expectError' in c
      if (hasExpect === hasError) problems.push(`${at}: exactly one of expect/expectError required`)
      if (hasError && (!isStr(c.expectError) || (c.expectError as string).length === 0)) problems.push(`${at}: expectError is not a non-empty string`)
      if (hasExpect) {
        if (!isObj(c.expect)) problems.push(`${at}: expect is not an object`)
        else {
          const expect = c.expect as Obj
          for (const [key, value] of Object.entries(expect))
            if (!isStr(value)) problems.push(`${at}: expect.${key} is not a string`)
          const allowed = c.op === 'create' ? CREATE_KEYS : MUTATION_KEYS
          for (const key of Object.keys(expect)) if (!allowed.has(key)) problems.push(`${at}: expect key ${key} not allowed for op ${c.op}`)
          if (c.op === 'create' && expect.action !== 'add') problems.push(`${at}: create expect.action is not "add"`)
          if (c.op !== 'create') {
            if (!isStr(expect.job_id) || (expect.job_id as string).length === 0) problems.push(`${at}: mutation expect needs a job_id`)
            if ('name' in expect) problems.push(`${at}: mutation payloads must use job_id, never name`)
            if (expect.action !== 'pause' && expect.action !== 'resume' && expect.action !== 'remove')
              problems.push(`${at}: mutation expect.action ${JSON.stringify(expect.action)} is not pause/resume/remove`)
          }
        }
      }
      if (c.op === 'mutation' && (!isObj(c.input) || !isStr((c.input as Obj).action))) problems.push(`${at}: mutation op needs input.action`)
    }
    t('cron.json: cases conform to the canonical shape', problems.length === 0, problems.slice(0, 3).join(' | '))
  }
}

{
  const media = readContract('media.json')
  if (media) {
    const problems: string[] = []
    if (media.name !== 'media') problems.push(`name ${JSON.stringify(media.name)} is not "media"`)
    const cases = Array.isArray(media.cases) ? (media.cases as Obj[]) : []
    if (cases.length === 0) problems.push('cases missing or empty')
    const seen = new Set<string>()
    for (const [i, c] of cases.entries()) {
      const at = `media.json cases[${i}]`
      if (!isObj(c)) { problems.push(`${at}: not an object`); continue }
      if (!isStr(c.name) || c.name.length === 0) problems.push(`${at}: no name`)
      else if (seen.has(c.name)) problems.push(`${at}: duplicate case name ${c.name}`)
      else seen.add(c.name)
      if (!isStr(c.url)) problems.push(`${at}: url is not a string`)
      if (!('expect' in c)) problems.push(`${at}: expect missing (use null for a rejected parse)`)
      else if (c.expect === null) {
        if (c.roundTrip === true) problems.push(`${at}: a rejected parse cannot roundTrip`)
      } else if (!isObj(c.expect)) problems.push(`${at}: expect is neither null nor an object`)
      else {
        const expect = c.expect as Obj
        for (const key of ['id', 'name', 'mime']) if (!isStr(expect[key])) problems.push(`${at}: expect.${key} is not a string`)
        if (isStr(expect.id) && (expect.id as string).length === 0) problems.push(`${at}: expect.id is empty`)
        if ('size' in expect && (!isNum(expect.size) || !Number.isInteger(expect.size as number))) problems.push(`${at}: expect.size is not an integer`)
        for (const key of ['isImage', 'isAudio']) if (key in expect && typeof expect[key] !== 'boolean') problems.push(`${at}: expect.${key} is not a boolean`)
      }
      if ('roundTrip' in c && typeof c.roundTrip !== 'boolean') problems.push(`${at}: roundTrip is not a boolean`)
    }
    t('media.json: cases conform to the canonical shape', problems.length === 0, problems.slice(0, 3).join(' | '))
  }
}

{
  const reconnect = readContract('reconnect.json')
  if (reconnect) {
    const problems: string[] = []
    if (reconnect.name !== 'reconnect') problems.push(`name ${JSON.stringify(reconnect.name)} is not "reconnect"`)
    const ladder = reconnect.backoffSeconds
    if (!Array.isArray(ladder) || ladder.length === 0) problems.push('backoffSeconds missing or empty')
    else {
      for (const [i, value] of ladder.entries()) {
        if (!isNum(value) || !Number.isInteger(value) || (value as number) <= 0) problems.push(`backoffSeconds[${i}] is not a positive integer`)
        else if (i > 0 && (value as number) < (ladder[i - 1] as number)) problems.push(`backoffSeconds[${i}] breaks the non-decreasing ladder`)
      }
    }
    t('reconnect.json: conforms to the canonical shape', problems.length === 0, problems.slice(0, 3).join(' | '))
  }
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
