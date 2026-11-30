/** Startup banner: every way to reach the bridge, with a QR code the phone app scans. */
import { networkInterfaces } from 'node:os'
import qrcode from 'qrcode-terminal'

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
  console.log(`\n${line}\n  Hermes Companion bridge`)
  console.log(`${line}`)
  if (hasWeb) console.log(`\n  Desktop   http://localhost:${port}/#pair=${token}`)
  else console.log(`\n  Desktop   web build not found — run \`pnpm build:web\` in apps/mobile`)
  for (const ip of lan) console.log(`  ${isTailscale(ip) ? 'Tailscale' : 'Network  '} http://${ip}:${port}`)
  console.log(`\n  Token     ${token}`)
  console.log(`\n  Phone: open the app → Scan, or enter  ${primary}:${port}  and the token.\n`)
  qrcode.generate(pairLink(primary, port, token), { small: true }, qr => console.log(qr.split('\n').map(l => `    ${l}`).join('\n')))
  console.log(`\n${line}\n`)
}
