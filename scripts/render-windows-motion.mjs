// WinUI's SvgImageSource ignores CSS animations and masks. Sample the original
// artwork offline so the app only animates a clipped compositor transform.
import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const originals = new URL('../apps/apple/Frange/Design/ExperimentalAssets/', import.meta.url)
const output = new URL('../apps/windows/Assets/Brand/', import.meta.url)
const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  const page = await browser.newPage()
  for (const [name, asset, width, height, count] of [
    ['Launch', 'launch', 448, 168, 64],
    ['Conversation Loading', 'opening', 112, 112, 80],
    ['Phase Loop', 'phase', 64, 64, 88],
  ]) {
    const svg = await readFile(new URL(`Interfrange - ${name}.svg`, originals), 'utf8')
    await page.setContent(svg)
    const { png, duration } = await page.evaluate(async ({ width, height, count, loop }) => {
      const svg = document.querySelector('svg')
      const animations = svg.getAnimations({ subtree: true })
      const duration = animations[0].effect.getTiming().duration
      for (const animation of animations) animation.pause()
      const canvas = document.createElement('canvas')
      canvas.width = width * 8
      canvas.height = height * (count / 8)
      const ctx = canvas.getContext('2d')
      for (let i = 0; i < count; i++) {
        for (const animation of animations) animation.currentTime = duration * i / (loop ? count : count - 1)
        const still = svg.cloneNode(true)
        still.querySelector('style').remove()
        still.setAttribute('width', width)
        still.setAttribute('height', height)
        for (const node of svg.querySelectorAll('[class]')) {
          const target = still.querySelector('.' + node.classList[node.classList.length - 1])
          const style = getComputedStyle(node)
          for (const key of ['opacity', 'transform', 'transformOrigin', 'strokeDashoffset']) {
            target.style[key] = style[key]
          }
          if (node.classList.contains('launch-reveal')) target.style.width = style.width
        }
        const image = new Image()
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(still))
        await image.decode()
        ctx.drawImage(image, (i % 8) * width, Math.floor(i / 8) * height)
      }
      return { png: canvas.toDataURL().split(',')[1], duration }
    }, { width, height, count, loop: asset !== 'launch' })
    await writeFile(new URL(`${asset}-frames.png`, output), Buffer.from(png, 'base64'))
    console.log(`${name}: ${count} frames, ${duration}ms`)
  }
} finally {
  await browser.close()
}
