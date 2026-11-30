/**
 * End-to-end smoke test against a running bridge + live Hermes: pair via the #pair link, chat,
 * attach a file, switch model, open history, settings. Needs: bridge running (pnpm start),
 * web build present (pnpm build:web), and `npm i playwright-core` + a Chromium/Chrome/Edge.
 *
 *   BRIDGE=http://localhost:8787 TOKEN=<token> CHROME=<path-to-chrome> node e2e/smoke.mjs
 */
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const BRIDGE = process.env.BRIDGE ?? 'http://localhost:8787'
const TOKEN = process.env.TOKEN ?? JSON.parse(fs.readFileSync(path.join(os.homedir(), '.hermes-companion', 'bridge.json'), 'utf8')).token
const CHROME = process.env.CHROME
const failures = []
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); if (!ok) failures.push(name) }

const browser = await chromium.launch({ headless: true, ...(CHROME ? { executablePath: CHROME } : { channel: 'chrome' }) })
const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage()
const text = async () => (await page.innerText('body')).replace(/\n+/g, ' | ')
const box = () => page.locator('textarea').last()
const idle = async (ms = 150_000) => {
  await page.waitForTimeout(1500)
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { if (!/(^| \| )stop( \||$)/.test(await text())) return true; await page.waitForTimeout(1000) }
  return false
}
const say = async msg => { await box().fill(msg); await box().press('Enter'); await page.waitForTimeout(2500); return idle() }

await page.goto(`${BRIDGE}/#pair=${TOKEN}`)
await page.waitForTimeout(3500)
check('auto-pair opens the chat', (await text()).includes('What are we working on?'))
check('token removed from the URL', !page.url().includes('pair='))

check('plain reply', (await say('Reply with exactly: smoke ok')) && /smoke ok/i.test(await text()))

const file = path.join(os.tmpdir(), 'smoke-attach.txt')
fs.writeFileSync(file, 'the codeword is KUMQUAT-2291')
const chooser = page.waitForEvent('filechooser')
await page.getByLabel('Attach').click()
await page.getByText('File', { exact: true }).click()
await (await chooser).setFiles(file)
await page.waitForTimeout(600)
check('attachment chip shown', (await text()).includes('smoke-attach.txt'))
await say('What is the codeword in the attached file? Reply with the word only.')
check('agent read the attachment', (await text()).includes('KUMQUAT-2291'))

await page.getByLabel('Switch model').click()
await page.waitForTimeout(2500)
check('model picker lists models', (await page.locator('input').count()) > 0)
await page.getByText('close', { exact: true }).click()

await page.getByText('New chat', { exact: true }).click()
await page.waitForTimeout(800)
await say('Show me an interactive tip calculator with a bill slider and a tip percent slider.')
check('generated UI renders in a sandboxed frame', (await page.locator('iframe').count()) === 1)

await page.getByText('Settings', { exact: true }).last().click()
await page.waitForTimeout(3000)
check('settings shows connection + skills', /CONNECTION/.test(await text()) && /SKILLS/.test(await text()))

await browser.close()
if (failures.length) { console.error(`\n${failures.length} failed`); process.exit(1) }
console.log('\nall passed')
