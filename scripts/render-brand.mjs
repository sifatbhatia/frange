// Renders the master brand PNGs make-icons.cjs cuts the app icons from.
// brand/*.svg is the source of truth; output lands in apps/windows/Assets/Brand/:
//   emblem.png 1254x1254 — the mark centred at (627,627), 360 px wide, on #1A1918
//   lockup.png 1568x686  — mark + wordmark centred, 1240 px wide, on #1A1918
//   tile.png   1024x1024 — the rounded-square app tile as drawn in brand/app-icon.svg
// Also renders the shared Apple catalog icon. iOS applies its own corner mask.
// Edge/WebView2 over CDP (playwright-core), same approach as card-shell-check.mjs.
// Run: node scripts/render-brand.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const brandDir = join(root, 'brand')
const outDir = join(root, 'apps', 'windows', 'Assets', 'Brand')
mkdirSync(outDir, { recursive: true })

function pageHtml(width, height, background, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;width:${width}px;height:${height}px;background:${background};overflow:hidden}svg{display:block}</style></head><body>${body}</body></html>`
}

// Places an svg centred in the page at an exact pixel width (aspect preserved). The source files carry
// their own width/height; a second pair would be ignored by the parser, so those are replaced.
function sized(svgText, widthPx, heightPx) {
  return svgText.replace(/<svg([^>]*)>/, (_, attrs) =>
    `<svg${attrs.replace(/\s(?:width|height)="[^"]*"/g, '')} width="${widthPx}" height="${heightPx}">`)
}

function centredSvg(svgText, widthPx, pageWidth, pageHeight, viewBox) {
  const [, , vbW, vbH] = viewBox
  const heightPx = widthPx * (vbH / vbW)
  return `<div style="width:${pageWidth}px;height:${pageHeight}px;display:flex;align-items:center;justify-content:center">${sized(svgText, widthPx, heightPx)}</div>`
}

function viewBoxOf(svgText) {
  const m = svgText.match(/viewBox="([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)"/)
  if (!m) throw new Error('no viewBox')
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
}

const jobs = []
{
  const svg = readFileSync(join(brandDir, 'emblem.svg'), 'utf8')
  const vb = viewBoxOf(svg)
  jobs.push({
    name: 'emblem.png', width: 1254, height: 1254,
    html: pageHtml(1254, 1254, '#1A1918', centredSvg(svg, 360, 1254, 1254, vb)),
  })
}
{
  const svg = readFileSync(join(brandDir, 'lockup-horizontal.svg'), 'utf8')
  const vb = viewBoxOf(svg)
  jobs.push({
    name: 'lockup.png', width: 1568, height: 686,
    html: pageHtml(1568, 686, '#1A1918', centredSvg(svg, 1240, 1568, 686, vb)),
  })
}
{
  const svg = readFileSync(join(brandDir, 'app-icon.svg'), 'utf8')
  jobs.push({ name: 'tile.png', width: 1024, height: 1024, html: pageHtml(1024, 1024, 'transparent', sized(svg, 1024, 1024)) })
  jobs.push({
    name: 'AppIcon.png', width: 1024, height: 1024,
    dir: join(root, 'apps/apple/Frange/Assets.xcassets/AppIcon.appiconset'),
    html: pageHtml(1024, 1024, '#1A1918', sized(svg, 1024, 1024)),
  })
  for (const size of [180, 192, 512]) {
    jobs.push({
      name: size === 180 ? 'apple-touch-icon.png' : `icon-${size}.png`,
      width: size, height: size, dir: join(root, 'apps/web/public'),
      html: pageHtml(size, size, '#1A1918', sized(svg, size, size)),
    })
  }
}

const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  for (const job of jobs) {
    if (process.argv.includes('--web-only') && job.dir !== join(root, 'apps/web/public')) continue
    if (process.argv.includes('--apple-only') && job.name !== 'AppIcon.png') continue
    const page = await browser.newPage({ viewport: { width: job.width, height: job.height }, deviceScaleFactor: 1 })
    await page.setContent(job.html, { waitUntil: 'load' })
    await page.waitForTimeout(150)
    const out = join(job.dir ?? outDir, job.name)
    writeFileSync(out, await page.screenshot({ type: 'png', omitBackground: job.name === 'tile.png', clip: { x: 0, y: 0, width: job.width, height: job.height } }))
    await page.close()
    console.log('wrote', out, `${job.width}x${job.height}`)
  }
} finally {
  await browser.close()
}
