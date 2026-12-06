// Renders card documents in a real Chromium-engine browser and verifies each card's
// boot expression actually ran inside the shell — and that nothing in the page errored.
// The engine is Microsoft Edge (channel: 'msedge'), which is WebView2's engine. NOTE: the
// CLI form (`--headless=new --dump-dom`) prints nothing with the Edge builds on this
// machine (headless output moved to the separate headless-shell binary upstream), so
// this drives the same Edge over CDP through playwright-core instead.
// Usage: node scripts/card-shell-check.mjs <file.html>[:expectText] ...
//   expectText defaults to 'ran'; use 'static' for the throwing sample.
import { existsSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const jobs = process.argv.slice(2).map(arg => {
  const sep = arg.lastIndexOf(':')
  // file names end in .html; anything after that colon is the expectation
  const isExpect = sep > 0 && !arg.slice(sep + 1).includes('\\') && !arg.slice(sep + 1).includes('/') && arg.slice(0, sep).endsWith('.html')
  return isExpect
    ? { file: resolve(arg.slice(0, sep)), expect: arg.slice(sep + 1) }
    : { file: resolve(arg), expect: 'ran' }
})
if (!jobs.length) { console.error('usage: card-shell-check.mjs <file.html>[:expect] ...'); process.exit(1) }
for (const { file } of jobs) {
  if (!existsSync(file)) { console.error(`no such file: ${file}`); process.exit(1) }
}

let failed = 0
const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  for (const { file, expect } of jobs) {
    const outPng = file.replace(/\.html$/, '') + '.png'
    const page = await browser.newPage({ viewport: { width: 700, height: 500 } })
    const errors = []
    page.on('pageerror', err => errors.push(`pageerror: ${err.message}`))
    page.on('console', msg => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`) })
    await page.goto('file:///' + file.split(String.fromCharCode(92)).join('/'))
    await page.waitForTimeout(700)
    const dom = await page.content()
    const helpers = await page.evaluate(() => ({
      sendPrompt: typeof window.sendPrompt,
      reportHeight: typeof window.reportHeight,
    }))
    await page.screenshot({ path: outPng })
    await page.close()

    const problems = []
    if (!dom.includes(expect)) problems.push(`"${expect}" not in DOM`)
    if (helpers.sendPrompt !== 'function') problems.push(`window.sendPrompt is ${helpers.sendPrompt}`)
    if (helpers.reportHeight !== 'function') problems.push(`window.reportHeight is ${helpers.reportHeight}`)
    // CDN library imports may fail offline; those are environment noise, not shell errors.
    const realErrors = errors.filter(e => !/net::|Failed to load resource|import/.test(e))
    if (realErrors.length) problems.push(...realErrors)

    if (!problems.length) {
      console.log(`PASS  ${basename(file)}: DOM shows "${expect}", helpers present, no page errors — ${outPng}`)
    } else {
      failed++
      console.error(`FAIL  ${basename(file)}: ${problems.join('; ')}`)
    }
  }
} finally {
  await browser.close()
}
process.exit(failed ? 1 : 0)
