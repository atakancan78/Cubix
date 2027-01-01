import { tr } from '../../shared/i18n.ts'
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'

export const freePort = (): Promise<number> => new Promise((res, rej) => {
  const s = createServer()
  s.once('error', rej)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => res(port)) })
})

const running = new Set<ChildProcess>()
/** Ends all running engine processes when the app closes. */
export function killAll(): void { for (const p of running) p.kill() }

export interface EngineOptions { exe: string; args: string[]; cwd?: string; env?: Record<string, string>; onLine?: (line: string) => void }

export class EngineProcess {
  readonly child: ChildProcess
  readonly exited: Promise<number>
  private log: string[] = []
  alive = true
  constructor(o: EngineOptions) {
    this.child = spawn(o.exe, o.args, { cwd: o.cwd, env: { ...process.env, ...o.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    running.add(this.child)
    for (const s of [this.child.stdout!, this.child.stderr!]) {
      let rest = ''
      s.setEncoding('utf8')
      s.on('data', (d: string) => {
        const lines = (rest + d).split(/\r\n|\n|\r/)
        rest = lines.pop()!
        for (const l of lines) if (l.trim()) { this.log.push(l); if (this.log.length > 400) this.log.shift(); o.onLine?.(l) }
      })
      s.on('end', () => { if (rest.trim()) { this.log.push(rest); o.onLine?.(rest) } })
    }
    this.exited = new Promise((res) => {
      const done = (code: number): void => { this.alive = false; running.delete(this.child); res(code) }
      this.child.once('error', (e) => { this.log.push(e.message); done(-1) })
      this.child.once('close', (c) => done(c ?? -1))
    })
  }
  tail(n = 12): string { return this.log.slice(-n).join('\n') }
  /** Lines that look like an error, otherwise the end of the log. */
  errorText(): string {
    const hits = this.log.filter((l) => /error|failed|out of memory|unable|assert/i.test(l)).slice(-4)
    return (hits.length ? hits.join('\n') : this.tail(4)) || 'keine Ausgabe'
  }
  async stop(): Promise<void> { if (this.alive) this.child.kill(); await this.exited }
  async waitHealthy(url: string, timeoutMs: number, signal?: AbortSignal): Promise<void> {
    const end = Date.now() + timeoutMs
    while (Date.now() < end) {
      signal?.throwIfAborted()
      if (!this.alive) throw new Error(`${tr('The engine quit while starting:')}\n${this.errorText()}`)
      try { if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return } catch { /* still starting */ }
      await new Promise((r) => setTimeout(r, 250))
    }
    throw new Error(`${tr('The engine is not responding:')}\n${this.errorText()}`)
  }
}
