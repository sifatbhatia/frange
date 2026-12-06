// Reads brand/emblem.svg and prints (a) the raw path data and (b) the Swift statements for
// the same path in a unit box (x/643, y/622, 4 decimals) — the shape pasted into
// EmblemShape in the Apple app and widget. Fails on any command other than M, C, Z:
// the emblem is one path of absolute moveto/curveto/close only.
// Run: node scripts/make-emblem-code.mjs
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const svg = readFileSync(join(root, 'brand', 'emblem.svg'), 'utf8')
const d = svg.match(/\bd="([^"]+)"/)[1]

console.log('--- raw path data ---')
console.log(d)
console.log('--- swift statements (unit box: x/643, y/622) ---')

const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g)
let i = 0
const counts = { M: 0, C: 0, Z: 0 }
const f = n => (n % 1 === 0 ? n.toFixed(1) : n.toFixed(4))
const lines = []
while (i < tokens.length) {
  const cmd = tokens[i++]
  if (cmd === 'M') {
    const x = Number(tokens[i++]) / 643
    const y = Number(tokens[i++]) / 622
    lines.push(`path.move(to: p(${f(x)}, ${f(y)}))`)
    counts.M++
  } else if (cmd === 'C') {
    const x1 = Number(tokens[i++]) / 643
    const y1 = Number(tokens[i++]) / 622
    const x2 = Number(tokens[i++]) / 643
    const y2 = Number(tokens[i++]) / 622
    const x = Number(tokens[i++]) / 643
    const y = Number(tokens[i++]) / 622
    lines.push(`path.addCurve(to: p(${f(x)}, ${f(y)}), control1: p(${f(x1)}, ${f(y1)}), control2: p(${f(x2)}, ${f(y2)}))`)
    counts.C++
  } else if (cmd === 'Z') {
    lines.push('path.closeSubpath()')
    counts.Z++
  } else {
    console.error(`unsupported command ${cmd} — the emblem must be absolute M/C/Z only`)
    process.exit(1)
  }
}
console.log(lines.join('\n'))
console.log(`--- counts: M=${counts.M} C=${counts.C} Z=${counts.Z} ---`)
