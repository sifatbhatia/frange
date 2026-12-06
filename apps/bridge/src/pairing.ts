/** Startup banner: every way to reach the bridge, with a QR code the phone app scans. */
import { networkInterfaces } from 'node:os'
import qrcode from 'qrcode-terminal'
import QRCode from 'qrcode-terminal/vendor/QRCode/index.js'
import QRErrorCorrectLevel from 'qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel.js'

export function lanAddresses(): string[] {
  const out: string[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')) out.push(i.address)
    }
  }
  // Same-network addresses first; Tailscale (100.64/10) next; virtual-switch ranges last.
  const rank = (ip: string) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : isTailscale(ip) ? 2 : 3)
  return out.sort((a, b) => rank(a) - rank(b))
}

const isTailscale = (ip: string) => {
  const [a, b] = ip.split('.').map(Number)
  return a === 100 && b >= 64 && b <= 127
}

export function pairLink(host: string, port: number, token: string): string {
  return `hermescompanion://pair?host=${encodeURIComponent(`${host}:${port}`)}&token=${encodeURIComponent(token)}`
}

export function printBanner(opts: { port: number; token: string; hasWeb: boolean }) {
  const { port, token, hasWeb } = opts
  const lan = lanAddresses()
  const primary = lan[0] ?? 'localhost'
  const line = '─'.repeat(54)
  console.log(`\n${line}\n  Interfrange bridge`)
  console.log(`${line}`)
  if (hasWeb) console.log(`\n  Desktop   http://localhost:${port}/#pair=${token}`)
  else console.log(`\n  Desktop   web build not found — run \`pnpm build:web\` in apps/mobile`)
  for (const ip of lan) console.log(`  ${isTailscale(ip) ? 'Tailscale' : 'Network  '} http://${ip}:${port}`)
  console.log(`\n  Token     ${token}`)
  console.log(`\n  Phone: open the app → Scan, or enter  ${primary}:${port}  and the token.\n`)
  qrcode.generate(pairLink(primary, port, token), { small: true }, qr => console.log(qr.split('\n').map(l => `    ${l}`).join('\n')))
  console.log(`\n${line}\n`)
}

/** QR matrix of '1'/'0' rows (1 = dark module), no quiet zone. Error-correction level L, type auto. */
export function qrMatrix(text: string): string[] {
  const qr = new QRCode(0, QRErrorCorrectLevel.L)
  qr.addData(text)
  qr.make()
  const rows: string[] = []
  for (let r = 0; r < qr.moduleCount; r++) {
    let line = ''
    for (let c = 0; c < qr.moduleCount; c++) line += qr.isDark(r, c) ? '1' : '0'
    rows.push(line)
  }
  return rows
}

/** Every pairing link the host can offer, each with its QR matrix. */
export function pairingLinks(port: number, token: string): Array<{ kind: 'network' | 'tailscale'; address: string; link: string; qr: string[] }> {
  return lanAddresses().map(ip => {
    const link = pairLink(ip, port, token)
    return { kind: isTailscale(ip) ? 'tailscale' as const : 'network' as const, address: `${ip}:${port}`, link, qr: qrMatrix(link) }
  })
}
