import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface BridgeConfig {
  /** TCP port the bridge listens on. */
  port: number
  /** Bearer token the app presents. Generated once, persisted. */
  token: string
  /** Bind host — 0.0.0.0 so phones on LAN can reach it. */
  host: string
  /** Where threads/state persist. */
  dataDir: string
}

const DEFAULT_PORT = 8787

function dataDir(): string {
  const dir = process.env.FRANGE_BRIDGE_DATA_DIR?.trim() || join(homedir(), '.hermes-companion')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

export function loadConfig(): BridgeConfig {
  const dir = dataDir()
  const file = join(dir, 'bridge.json')
  let stored: Partial<BridgeConfig> = {}
  if (existsSync(file)) {
    try { stored = JSON.parse(readFileSync(file, 'utf8')) } catch { /* regenerate */ }
  }
  const token = stored.token ?? randomBytes(24).toString('base64url')
  const config: BridgeConfig = {
    port: Number(process.env.BRIDGE_PORT ?? stored.port ?? DEFAULT_PORT),
    token,
    host: process.env.BRIDGE_HOST ?? '0.0.0.0',
    dataDir: dir,
  }
  if (!stored.token) {
    writeFileSync(file, JSON.stringify({ token, port: config.port }, null, 2), { mode: 0o600 })
  }
  return config
}
