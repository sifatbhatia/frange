import type * as Pty from 'node-pty'
import { resolveCommand } from './acp.js'
import { runtimeRequire } from './runtime-require.js'
import type { AgentCatalog } from './agents.js'
import type { SessionRegistry } from './sessions.js'

interface TerminalSession {
  process: Pty.IPty
  chunks: { seq: number; data: string }[]
  next: number
  size: number
  running: boolean
  exitCode?: number
}

/** One real, reconnectable terminal per thread. The phone chooses neither command nor cwd. */
export class TerminalHost {
  private readonly sessions = new Map<string, TerminalSession>()
  constructor(private readonly catalog: AgentCatalog, private readonly registry: SessionRegistry) {}

  start(threadId: string): TerminalSession {
    const record = this.registry.get(threadId)
    const def = record?.agent ? this.catalog.get(record.agent) : undefined
    if (!record || !def || def.transport !== 'terminal' || !record.cwd) throw new Error('unknown terminal thread')
    const existing = this.sessions.get(threadId)
    if (existing?.running) return existing
    const command = resolveCommand(def.command)
    if (!command) throw new Error(`${def.name} is not installed on this PC`)
    const pty = runtimeRequire('node-pty') as typeof Pty
    const options = { name:'xterm-256color', cols:100, rows:30, cwd:record.cwd, env: { ...process.env, ...(def.env ?? {}), TERM:'xterm-256color' } as Record<string,string> }
    const quote = (arg:string) => `"${arg.replace(/"/g,'""')}"`
    const term = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)
      ? pty.spawn(process.env.ComSpec ?? 'cmd.exe', `/d /s /c "${[command, ...(def.args ?? [])].map(quote).join(' ')}"`, options)
      : pty.spawn(command, def.args ?? [], options)
    const session: TerminalSession = { process:term, chunks:[], next:1, size:0, running:true }
    this.sessions.set(threadId, session)
    term.onData(data => {
      session.chunks.push({ seq:session.next++, data }); session.size += data.length
      while (session.size > 2_000_000 && session.chunks.length > 1) session.size -= session.chunks.shift()!.data.length
    })
    term.onExit(e => { session.running = false; session.exitCode = e.exitCode })
    return session
  }

  output(id:string, after:number) {
    const session = this.sessions.get(id)
    if (!session) throw new Error('terminal is not running')
    return { chunks:session.chunks.filter(c=>c.seq>after), running:session.running, exitCode:session.exitCode }
  }
  input(id:string, data:string) {
    const s=this.sessions.get(id); if (!s?.running) throw new Error('terminal is not running')
    if (data.length > 64_000) throw new Error('input too large')
    s.process.write(data)
  }
  resize(id:string, cols:number, rows:number) {
    const s=this.sessions.get(id); if (!s?.running) throw new Error('terminal is not running')
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols<20 || cols>500 || rows<5 || rows>300) throw new Error('invalid terminal size')
    s.process.resize(cols,rows)
  }
  close(id:string) { const s=this.sessions.get(id); this.sessions.delete(id); if(s?.running) try { s.process.kill() } catch {} }
  closeAll() { for(const id of this.sessions.keys()) this.close(id) }
}
