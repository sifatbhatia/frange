/**
 * `pnpm desktop`: start the bridge and open the app in its own window (a Chromium app-mode
 * window: no tabs, no address bar). Closing the window leaves the bridge running.
 */
import './env.js'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from './config.js'
import { startServer } from './server.js'

function findBrowser(): { cmd: string; args: (url: string) => string[] } | null {
  const app = (url: string) => [`--app=${url}`, '--window-size=1120,820']
  if (process.platform === 'win32') {
    // Some shells (Git Bash) drop the `ProgramFiles(x86)` variable, so the defaults are listed too.
    const roots = [process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES, process.env.LOCALAPPDATA, 'C:\\Program Files (x86)', 'C:\\Program Files'].filter(Boolean) as string[]
    const rel = [
      ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
      ['Google', 'Chrome', 'Application', 'chrome.exe'],
      ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'],
    ]
    for (const r of rel) for (const root of roots) if (existsSync(join(root, ...r))) return { cmd: join(root, ...r), args: app }
  } else if (process.platform === 'darwin') {
    for (const name of ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium']) {
      if (existsSync(`/Applications/${name}.app`)) return { cmd: 'open', args: url => ['-na', name, '--args', ...app(url)] }
    }
  } else {
    for (const bin of ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser']) {
      for (const dir of (process.env.PATH ?? '').split(':')) if (existsSync(`${dir}/${bin}`)) return { cmd: `${dir}/${bin}`, args: app }
    }
  }
  return null
}

const config = loadConfig()
startServer(config)

const url = `http://localhost:${config.port}/#pair=${config.token}`
const browser = findBrowser()
if (browser) setTimeout(() => spawn(browser.cmd, browser.args(url), { detached: true, stdio: 'ignore' }).unref(), 1500)
else console.log(`  No Chromium-based browser found. Open: ${url}`)
