import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

// Exercise only the built public site. Never contact a bridge or an external link.
let server, browser, origin
before(async () => {
  server = await preview({
    configFile: false, appType: 'mpa',
    build: { outDir: fileURLToPath(new URL('../../interfrange/dist/', import.meta.url)) },
    preview: { host: '127.0.0.1', port: 0 },
  })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true }).catch(() => chromium.launch({ channel: 'msedge', headless: true }))
})
after(async () => {
  await browser?.close()
  await server?.close()
})

async function visit(t, path, width, javaScriptEnabled = true) {
  const page = await browser.newPage({
    viewport: { width, height: 844 }, hasTouch: width < 800,
    reducedMotion: 'reduce', javaScriptEnabled, serviceWorkers: 'block',
  })
  t.after(() => page.close())
  page.setDefaultTimeout(4000)
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  await page.goto(origin + path)
  await page.evaluate(() => document.fonts.ready)
  return page
}

for (const width of [390, 1440]) {
  test(`guide search keeps focus, visible results and selection together at ${width}px`, async t => {
    const page = await visit(t, '/guide/', width)
    const phone = width === 390
    const menu = page.locator('.g-menu-btn:visible')
    if (phone) {
      await menu.press('Enter')
      assert.ok(await page.locator('.g-drawer .g-nav a:focus').count())
    }
    const search = page.getByRole('combobox', { name: 'Search the guide' })
    await page.keyboard.press('/')
    assert.ok(await search.evaluate(input => input === document.activeElement))
    await search.fill('color')
    await search.press('ArrowDown')
    const selected = page.getByRole('option', { selected: true })
    assert.match(await selected.textContent(), /Palette/)
    await search.press('Tab')
    assert.equal(await search.getAttribute('aria-expanded'), 'false')
    assert.equal(await search.getAttribute('aria-activedescendant'), null)
    assert.equal(await page.getByRole('listbox').count(), 0)
    assert.ok(await page.locator('.g-nav a:focus').count())
    await page.keyboard.press('Shift+Tab')
    assert.ok(await search.evaluate(input => input === document.activeElement))
    assert.ok(await selected.isVisible())
    assert.equal(await selected.getAttribute('id'), await search.getAttribute('aria-activedescendant'))
    await search.press('Escape')
    assert.equal(await search.inputValue(), '')
    assert.equal(await search.getAttribute('aria-expanded'), 'false')
    await page.keyboard.press('Enter')
    assert.equal(page.url(), origin + '/guide/')
    if (phone) {
      assert.equal(await menu.getAttribute('aria-expanded'), 'true')
      await page.keyboard.press('Escape')
      assert.equal(await menu.getAttribute('aria-expanded'), 'false')
      assert.ok(await menu.evaluate(button => button === document.activeElement))
      await menu.press('Enter')
    }
    await page.setViewportSize({ width, height: 480 })
    await search.fill('color')
    for (let i = 0; i < 7; i++) await search.press('ArrowDown')
    assert.ok(await page.getByRole('listbox').evaluate(list => list.scrollTop > 0))
    assert.ok(await selected.evaluate(item => {
      const list = item.parentElement.getBoundingClientRect()
      const row = item.getBoundingClientRect()
      return row.top >= list.top - 1 && row.bottom <= list.bottom + 1
    }))
    await search.fill('no-such-guide-section')
    await search.press('ArrowDown')
    await search.press('Enter')
    assert.equal(await search.getAttribute('aria-activedescendant'), null)
    assert.equal(page.url(), origin + '/guide/')
    await search.fill('color')
    await search.press('ArrowDown')
    if (phone) await selected.tap()
    else await search.press('Enter')
    await page.waitForURL('**/guide/color.html#palette')
  })
}

for (const width of [320, 390, 1440]) {
  test(`changing samples preserves the next action at ${width}px`, async t => {
    const page = await visit(t, '/', width)
    const next = page.getByRole('button', { name: 'Next preview' })
    const sample = page.locator('.prompt:visible')
    for (const scale of [1, 1.5]) {
      if (scale !== 1) {
        const column = page.locator('.column')
        const size = await column.evaluate(el => parseFloat(getComputedStyle(el).fontSize))
        await column.evaluate((el, px) => { el.style.fontSize = `${px}px` }, size * scale)
        assert.ok(await column.evaluate((el, px) => parseFloat(getComputedStyle(el).fontSize) >= px - .01, size * scale))
      }
      const prompts = new Set()
      const positions = []
      for (let i = 0; i < 6; i++) {
        prompts.add(await sample.textContent())
        positions.push(await page.locator('.composer').evaluate(a => a.getBoundingClientRect().top + scrollY))
        await next.press('Enter')
      }
      assert.equal(prompts.size, 6)
      const drift = Math.max(...positions) - Math.min(...positions)
      assert.ok(drift < 1, `Composer moved ${drift}px at ${scale}x`)
    }
    await page.locator('.activity summary:visible').press('Enter')
    assert.ok(await page.locator('.activity code:visible').count())
    await page.getByRole('button', { name: 'Previous preview' }).press('Enter')
    assert.equal(await page.locator('.activity code:visible').count(), 0)
    assert.equal(await page.locator('#agent').textContent(), 'Freebuff')
  })
}

test('changing the preview device keeps the selected conversation and open tool', async t => {
  const page = await visit(t, '/', 1440)
  await page.locator('[data-thread="opencode"]').click()
  await page.locator('.activity summary:visible').press('Enter')
  const details = page.locator('.activity code:visible')
  const command = await details.textContent()
  const preview = page.locator('.demo')
  const size = await preview.boundingBox()
  await page.getByRole('button', { name: 'Phone view' }).press('Enter')
  assert.ok((await preview.boundingBox()).width < size.width / 2)
  assert.equal(await details.textContent(), command)
  await page.getByRole('button', { name: 'Desktop view' }).press('Space')
  assert.equal((await preview.boundingBox()).width, size.width)
  assert.equal(await page.locator('#agent').textContent(), 'OpenCode')
  assert.equal(await details.textContent(), command)
})

test('About leads to the name in the guide; pairing help works without scripts', async t => {
  const page = await visit(t, '/', 320, false)
  await page.locator('.mast').getByRole('link', { name: 'About' }).tap()
  await page.waitForURL('**/#about')
  assert.ok(await page.getByRole('heading', { name: 'About Interfrange' }).isVisible())
  await page.locator('.pairing summary').tap()
  assert.ok(await page.locator('.pairing p').last().isVisible())
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth))
  await page.getByRole('link', { name: 'Explore the brand guide' }).tap()
  await page.waitForURL('**/guide/#the-name')
  assert.ok(await page.locator('#the-name').isVisible())
})

test('the static landing page has a real conversation and no inert actions', async t => {
  const page = await visit(t, '/', 1440, false)
  assert.equal(await page.locator('button:enabled:visible').count(), 0)
  assert.equal(await page.locator('.prompt:visible').count(), 1)
  assert.equal(await page.getByRole('link', { name: 'Connect on web' }).getAttribute('href'), '/app/')
  await page.locator('.activity summary:visible').click()
  assert.ok(await page.locator('.activity code').isVisible())
  await page.getByRole('link', { name: 'Start your own conversation' }).click()
  await page.waitForURL('**/app/')
  assert.ok(await page.getByText(/Enable JavaScript/).isVisible())
})

test('the hosted app fills a private HTTPS link without contacting the bridge or storing the token', async t => {
  const page = await visit(t, '/app/', 320)
  const address = page.locator('#bridge-address')
  const token = page.locator('#bridge-token')
  assert.equal(await address.inputValue(), 'http://127.0.0.1:8788')
  const requests = []
  page.on('request', request => { if (new URL(request.url()).hostname === 'bridge.test') requests.push(request.method()) })
  await token.evaluate(input => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'https://bridge.test/#pair=synthetic-fixture')
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  assert.equal(await address.inputValue(), 'https://bridge.test:443')
  assert.equal(await token.inputValue(), 'synthetic-fixture')
  assert.equal(await token.getAttribute('type'), 'password')
  await page.setViewportSize({ width: 320, height: 568 })
  const button = page.getByRole('button', { name: 'Connect' })
  const top = await button.evaluate(el => el.offsetTop)
  await page.locator('.pairing-help summary').tap()
  assert.ok(await page.locator('.pairing-help p').first().isVisible())
  assert.equal(await button.evaluate(el => el.offsetTop), top)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth &&
    !JSON.stringify([document.body.innerText, location.href, localStorage, sessionStorage]).includes('synthetic-fixture')))
  assert.deepEqual(requests, [])
  await page.reload()
  assert.equal(await token.inputValue(), '')
})

test('the hosted app accepts an OpenTunnel link without leaking the ticket and exposes the QR scanner', async t => {
  const page = await visit(t, '/app/', 390)
  const address = page.locator('#bridge-address')
  const ticket = 'a'.repeat(43)
  const invite = `https://if-0123456789abcdef0123.demo.opentunnel.xyz/#join=${ticket}`
  const requests = []
  page.on('request', request => {
    if (new URL(request.url()).origin !== origin) requests.push(request.url())
  })
  await address.evaluate((input, text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, invite)
  assert.equal(await address.inputValue(), 'https://if-0123456789abcdef0123.demo.opentunnel.xyz')
  assert.ok(await page.getByRole('button', { name: 'Continue to OpenTunnel' }).isVisible())
  assert.ok(await page.getByRole('button', { name: 'Scan pairing code' }).isVisible())
  assert.ok(await page.evaluate(t => !JSON.stringify([document.body.innerText, location.href, localStorage, sessionStorage]).includes(t), ticket))
  assert.deepEqual(requests, [])
  await page.getByRole('button', { name: 'Scan pairing code' }).click()
  await page.getByRole('dialog', { name: 'Scan pairing code' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: 'Scan pairing code' }).waitFor({ state: 'detached' })
})

test('the closing action opens an empty pairing screen without forwarding the source URL', async t => {
  const page = await visit(t, '/?from=sample#downloads', 390)
  const calls = []
  page.on('request', request => {
    if (new URL(request.url()).origin !== origin || ['fetch', 'xhr', 'eventsource'].includes(request.resourceType())) {
      calls.push(request.resourceType())
    }
  })
  const link = page.getByRole('link', { name: 'Open the web app' })
  await link.focus()
  await link.press('Enter')
  await page.locator('#bridge-token').waitFor()
  assert.equal(page.url(), origin + '/app/')
  assert.equal(await page.evaluate(() => document.referrer), '')
  assert.equal(await page.locator('#bridge-token').inputValue(), '')
  assert.deepEqual(calls, [])
})

test('the site client refuses to show the pairing form inside an embedded page', async t => {
  // This server deliberately lacks the production frame-ancestors header.
  const page = await visit(t, '/guide/', 1024)
  await page.evaluate(() => {
    const frame = document.createElement('iframe')
    frame.src = '/app/'
    document.body.append(frame)
  })
  const frame = page.frameLocator('iframe[src="/app/"]')
  await frame.getByText('Pairing unavailable').waitFor()
  assert.equal(await frame.locator('input').count(), 0)
})

test('replay is interruptible, never moves the composer, and stops with reduced motion', async t => {
  const page = await visit(t, '/', 390)
  assert.equal(await page.locator('.replay').isVisible(), false)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const replay = page.locator('.replay')
  const top = () => page.locator('.composer').evaluate(el => el.getBoundingClientRect().top + scrollY)
  const initial = await top()
  await replay.press('Enter')
  await page.locator('.sample.playing').waitFor()
  assert.equal(await top(), initial)
  await page.getByRole('button', { name: 'Next preview' }).tap()
  assert.equal(await page.locator('.playing').count(), 0)
  await replay.press('Enter')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('.sample.playing').waitFor({ state: 'detached' })
  assert.equal(await top(), initial)
  assert.equal(await page.locator('.reply:visible').count(), 1)
})

test('wave motion pauses in place, respects a preference change and sleeps below the fold', async t => {
  const page = await visit(t, '/', 390)
  const toggle = page.locator('.wave-control')
  const pixels = () => page.locator('.fringes').evaluate(canvas => canvas.toDataURL())
  const staysStill = async () => {
    const frame = await pixels()
    await page.waitForTimeout(180)
    assert.equal(await pixels() === frame, true, 'expected the same painted wave')
  }
  const moves = async () => {
    const frame = await pixels()
    await page.waitForFunction(previous => document.querySelector('.fringes').toDataURL() !== previous, frame)
  }
  assert.equal(await toggle.isVisible(), false)
  await staysStill()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await moves()
  await page.getByRole('button', { name: 'Pause waves' }).press('Space')
  await page.locator('.face').tap()
  await staysStill()
  await page.getByRole('button', { name: 'Play waves' }).tap()
  await moves()
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }))
  await page.waitForFunction(() => document.querySelector('.fringes').getBoundingClientRect().bottom < 0)
  await page.waitForTimeout(100)
  await staysStill()
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await moves()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await toggle.waitFor({ state: 'hidden' })
  await staysStill()
})

test('guide examples fit the narrowest column and the selected type size survives reflow', async t => {
  const page = await visit(t, '/guide/', 320)
  assert.ok(await page.locator('.g-hero-top').evaluate(row => {
    const [logo, date] = row.children
    return row.scrollWidth <= row.clientWidth && logo.getBoundingClientRect().right < date.getBoundingClientRect().left
  }))
  await page.goto(origin + '/guide/logo.html')
  assert.ok(await page.locator('.g-tile:has(> img + img)').evaluateAll(tiles => tiles.length > 0 && tiles.every(tile =>
    tile.scrollWidth <= tile.clientWidth && [...tile.querySelectorAll('img')].every(img =>
      img.getBoundingClientRect().bottom < tile.querySelector('.g-tile-tag').getBoundingClientRect().top))))
  await page.goto(origin + '/guide/typography.html')
  await page.evaluate(() => document.fonts.ready)
  assert.ok(await page.locator('.abc').evaluateAll(rows => rows.length > 0 && rows.every(el => el.scrollWidth <= el.clientWidth)))
  const slider = page.locator('input[data-prop="size"]')
  await slider.press('ArrowRight')
  const size = await slider.inputValue()
  await page.locator('.g-tester-text').fill('A long line to test wrapping on a narrow phone')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('[data-role="tester-font"] button').last().click()
  assert.equal(await page.locator('.g-tester-text').evaluate(el => getComputedStyle(el).fontSize), size + 'px')
  assert.equal(await slider.locator('..').locator('output').innerText(), size)
})

test('every primary swatch clears the secondary palette in each notation', async t => {
  const page = await visit(t, '/guide/color.html', 1440)
  for (const width of [1440, 1024, 861, 834, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    for (const code of ['HEX', 'RGB', 'CMYK']) {
      await page.getByRole('button', { name: code, exact: true }).press('Enter')
      const gap = await page.evaluate(() => {
        const last = Math.max(...[...document.querySelectorAll('.g-bento .g-sw')].map(sw => sw.getBoundingClientRect().bottom))
        return document.querySelector('.g-sw-quiet').getBoundingClientRect().top - last
      })
      assert.ok(gap >= 1, `${width}px ${code}: gap ${gap}px`)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px ${code}`)
    }
  }
})
