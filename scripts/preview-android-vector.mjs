// Renders Android XML vectors (the drawable subset we use: vector/group/path, translate+scale
// groups) into PNGs with a real browser, so the emblem vectors can be eyeballed without a device.
// Run: node scripts/preview-android-vector.mjs <vector.xml> <out.png> <background> <size>
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const [xmlPath, outPath, background = '#121110', sizeArg = '192'] = process.argv.slice(2)
const size = Number(sizeArg)
const xml = readFileSync(xmlPath, 'utf8')

const vw = Number(xml.match(/viewportWidth="([\d.]+)"/)[1])
const vh = Number(xml.match(/viewportHeight="([\d.]+)"/)[1])

function groupAttrs(tag) {
  const num = name => { const m = tag.match(new RegExp(`${name}="(-?[\\d.]+)"`)); return m ? Number(m[1]) : 0 }
  return { sx: num('scaleX') || 1, sy: num('scaleY') || 1, tx: num('translateX'), ty: num('translateY') }
}

let inner = ''
const groupMatch = xml.match(/<group([^>]*)>([\s\S]*?)<\/group>/)
let pathXml = xml
let transform = ''
if (groupMatch) {
  const g = groupAttrs(groupMatch[1])
  // Android applies scale about the origin first, then the translation: same as SVG translate() scale().
  transform = ` transform="translate(${g.tx} ${g.ty}) scale(${g.sx} ${g.sy})"`
  pathXml = groupMatch[2]
}
for (const m of pathXml.matchAll(/<path([^/>]*)\/>/g)) {
  const attrs = m[1]
  const fill = attrs.match(/fillColor="([^"]+)"/)?.[1] ?? '#fff'
  const data = attrs.match(/pathData="([^"]+)"/)[1]
  inner += `<path fill="${fill}" fill-rule="evenodd" d="${data}"/>`
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="${size}" height="${size}"><g${transform}>${inner}</g></svg>`
const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:${background};width:${size}px;height:${size}px}svg{display:block}</style></head><body>${svg}</body></html>`

const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 })
  await page.setContent(html)
  await page.waitForTimeout(120)
  await page.screenshot({ path: outPath, clip: { x: 0, y: 0, width: size, height: size } })
  console.log('wrote', outPath)
} finally {
  await browser.close()
}
