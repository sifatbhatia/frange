import { createHash, randomBytes, randomInt } from 'node:crypto'

const key = () => randomBytes(32).toString('base64url')
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const minute = 60_000

interface Device {
  id: number
  expires: number
  shutdown: AbortController
}

// Only the PC process has access to invite(), decide(), and revoke().
// Tickets, pending claims and authorized devices never share a namespace.
export class Access {
  private ticket?: { hash: string; expires: number }
  private pending?: { hash: string; code: string; approved: boolean; expires: number }
  private devices = new Map<string, Device>()
  private serial = 0
  private readonly now: () => number
  readonly changed: () => void

  constructor(changed: () => void, now = Date.now) {
    this.changed = changed
    this.now = now
  }

  get status() {
    return {
      waiting: !!this.pending && !this.pending.approved,
      expires: this.ticket?.expires ?? this.pending?.expires,
      devices: Array.from(this.devices.values(), ({ id, expires }) => ({ id, expires })),
    }
  }

  invite() {
    this.sweep()
    if (this.devices.size >= 8) throw Error('Remove a device first.')
    const ticket = key()
    this.pending = undefined
    this.ticket = { hash: digest(ticket), expires: this.now() + 5 * minute }
    this.changed()
    return ticket
  }

  claim(ticket: string) {
    if (!this.ticket || this.ticket.expires <= this.now() || this.ticket.hash !== digest(ticket)) return
    const expires = Math.min(this.ticket.expires, this.now() + 90_000)
    this.ticket = undefined
    const claim = key()
    const code = randomInt(100000, 1000000).toString()
    this.pending = { hash: digest(claim), code, approved: false, expires }
    this.changed()
    return { claim, code, ttlMs: expires - this.now() }
  }

  decide(code: string) {
    if (!this.pending || this.pending.approved || this.pending.expires <= this.now()) return false
    const approved = code === this.pending.code
    if (approved) this.pending.approved = true
    else this.pending = undefined
    this.changed()
    return approved
  }

  poll(claim: string) {
    if (!this.pending || this.pending.expires <= this.now() || this.pending.hash !== digest(claim)) return
    if (!this.pending.approved) return { waiting: true }
    this.pending = undefined
    const token = `ifd_${key()}`
    const device = { id: ++this.serial, expires: this.now() + 8 * 60 * minute, shutdown: new AbortController() }
    this.devices.set(digest(token), device)
    this.changed()
    return { token, id: device.id }
  }

  authorize(token: string) {
    const device = this.devices.get(digest(token))
    return device && this.now() < device.expires ? device : undefined
  }

  revoke(id: number) {
    for (const [hash, device] of this.devices) {
      if (device.id !== id) continue
      this.devices.delete(hash)
      device.shutdown.abort()
      this.changed()
      return true
    }
    return false
  }

  sweep() {
    const now = this.now()
    for (const device of this.devices.values()) if (now >= device.expires) this.revoke(device.id)
    if (now >= (this.status.expires ?? Infinity)) {
      this.ticket = this.pending = undefined
      this.changed()
    }
  }

  close() {
    this.ticket = this.pending = undefined
    for (const device of this.devices.values()) device.shutdown.abort()
    this.devices.clear()
  }
}
