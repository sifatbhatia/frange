// Builds every app icon from the brand images in apps/windows/Assets/Brand.
//   emblem.png  the Interfrange mark on the app background (square)
//   lockup.png  the mark + "Interfrange" wordmark
// Both are made by scripts/render-brand.mjs from the vectors in brand/.
// Run from the repo root:  node scripts/make-icons.cjs
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const Jimp = require(path.join(root, 'apps/mobile/node_modules/jimp-compact'))

const brand = path.join(root, 'apps/windows/Assets/Brand')
const win = path.join(root, 'apps/windows/Assets')
const mobile = path.join(root, 'apps/mobile/assets')

// The new mark sits in the middle of the emblem image (360 px wide); crops are centred on it.
const MARK = { cx: 627, cy: 627 }

const hex = ({ r, g, b }) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')

async function main() {
  const emblem = await Jimp.read(path.join(brand, 'emblem.png'))
  const lockup = await Jimp.read(path.join(brand, 'lockup.png'))
  const bg = Jimp.intToRGBA(emblem.getPixelColor(24, 24))
  const bgInt = Jimp.rgbaToInt(bg.r, bg.g, bg.b, 255)
  console.log('background', hex(bg))

  /** A square of the emblem, `side` source pixels wide around the mark, resized to `size`. */
  const square = (side, size) => {
    const half = side / 2
    return emblem.clone().crop(Math.round(MARK.cx - half), Math.round(MARK.cy - half), side, side).resize(size, size, Jimp.RESIZE_BICUBIC)
  }
  const save = async (img, file) => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    await img.writeAsync(file)
    console.log('wrote', path.relative(root, file), img.bitmap.width + 'x' + img.bitmap.height)
  }
  /** Fill a canvas with the lockup, covering it (centre crop). */
  const wide = (w, h) => {
    const scale = Math.max(w / lockup.bitmap.width, h / lockup.bitmap.height)
    const sw = Math.ceil(lockup.bitmap.width * scale)
    const sh = Math.ceil(lockup.bitmap.height * scale)
    const img = lockup.clone().resize(sw, sh, Jimp.RESIZE_BICUBIC)
    return img.crop(Math.floor((sw - w) / 2), Math.floor((sh - h) / 2), w, h)
  }

  // ---- Windows manifest assets
  await save(square(620, 88), path.join(win, 'Square44x44Logo.scale-200.png'))
  await save(square(520, 24), path.join(win, 'Square44x44Logo.targetsize-24_altform-unplated.png'))
  await save(square(520, 48), path.join(win, 'Square44x44Logo.targetsize-48_altform-lightunplated.png'))
  await save(square(760, 300), path.join(win, 'Square150x150Logo.scale-200.png'))
  await save(wide(620, 300), path.join(win, 'Wide310x150Logo.scale-200.png'))
  await save(wide(1240, 600), path.join(win, 'SplashScreen.scale-200.png'))
  await save(square(640, 100), path.join(win, 'StoreLogo.png'))
  await save(square(520, 48), path.join(win, 'LockScreenLogo.scale-200.png'))

  // ---- ICO: PNG-compressed entries
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const pngs = []
  for (const size of sizes) pngs.push(await square(size <= 32 ? 520 : 640, size).getBufferAsync(Jimp.MIME_PNG))
  const header = Buffer.alloc(6)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  const entries = Buffer.alloc(16 * sizes.length)
  let offset = 6 + entries.length
  sizes.forEach((size, i) => {
    const e = i * 16
    entries.writeUInt8(size >= 256 ? 0 : size, e)
    entries.writeUInt8(size >= 256 ? 0 : size, e + 1)
    entries.writeUInt16LE(1, e + 4)
    entries.writeUInt16LE(32, e + 6)
    entries.writeUInt32LE(pngs[i].length, e + 8)
    entries.writeUInt32LE(offset, e + 12)
    offset += pngs[i].length
  })
  fs.writeFileSync(path.join(win, 'AppIcon.ico'), Buffer.concat([header, entries, ...pngs]))
  console.log('wrote apps/windows/Assets/AppIcon.ico', sizes.join(','))

  // ---- Phone / web assets
  await save(square(712, 1024), path.join(mobile, 'icon.png'))
  await save(square(980, 1024), path.join(mobile, 'android-icon-foreground.png'))
  await save(new Jimp(1024, 1024, bgInt), path.join(mobile, 'android-icon-background.png'))
  await save(square(520, 48), path.join(mobile, 'favicon.png'))
  await save(square(520, 512), path.join(mobile, 'splash-icon.png'))

  // ---- Apple app icons (same 712 crop as the main icon: the mark is about half the icon)
  const apple = path.join(root, 'apps/apple/Frange')
  await save(square(712, 1024), path.join(apple, 'Assets.xcassets/AppIcon.appiconset/AppIcon.png'))
  await save(square(712, 120), path.join(apple, 'AppIcon60x60@2x.png'))
  await save(square(712, 180), path.join(apple, 'AppIcon60x60@3x.png'))

  // Monochrome (themed icons): the mark as white on transparent, alpha from distance to the background.
  const mono = square(980, 1024)
  mono.scan(0, 0, 1024, 1024, function (x, y, idx) {
    const d = Math.abs(this.bitmap.data[idx] - bg.r) + Math.abs(this.bitmap.data[idx + 1] - bg.g) + Math.abs(this.bitmap.data[idx + 2] - bg.b)
    this.bitmap.data[idx] = this.bitmap.data[idx + 1] = this.bitmap.data[idx + 2] = 255
    this.bitmap.data[idx + 3] = Math.min(255, Math.round(d * 2.2))
  })
  await save(mono, path.join(mobile, 'android-icon-monochrome.png'))

  // Keep app.json's backgrounds in step with the icon.
  const appJson = path.join(root, 'apps/mobile/app.json')
  let json = fs.readFileSync(appJson, 'utf8')
  json = json.replace(/"backgroundColor": "#[0-9a-fA-F]{6}"/g, `"backgroundColor": "${hex(bg)}"`)
  fs.writeFileSync(appJson, json)
  console.log('app.json backgrounds ->', hex(bg))
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
