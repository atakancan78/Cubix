import { execFile } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { EXTENSION_IDS, type BrowserName, type BrowserState, type BrowserTab } from '../../shared/browser.ts'

const run = promisify(execFile)
export const HOST_NAME = 'app.cubix.browser'
export const BROWSERS: Record<BrowserName, { exe: string; title: string; hosts: string; store: string; extensions: string }> = {
  chrome: { exe: 'chrome.exe', title: 'Google Chrome', hosts: 'Software\\Google\\Chrome\\NativeMessagingHosts', store: '', extensions: 'chrome://extensions' },
  edge: { exe: 'msedge.exe', title: 'Microsoft Edge', hosts: 'Software\\Microsoft\\Edge\\NativeMessagingHosts', store: '', extensions: 'edge://extensions' },
  firefox: { exe: 'firefox.exe', title: 'Mozilla Firefox', hosts: 'Software\\Mozilla\\NativeMessagingHosts', store: '', extensions: 'about:debugging#/runtime/this-firefox' }
}
export const NAMES = Object.keys(BROWSERS) as BrowserName[]
const MAX = 64 * 1024 * 1024

/** Messages with a length in front, as native messaging uses them. */
export class Frames {
  private buf = Buffer.alloc(0)
  push(chunk: Buffer): string[] {
    this.buf = Buffer.concat([this.buf, chunk])
    const out: string[] = []
    while (this.buf.length >= 4) {
      const n = this.buf.readUInt32LE(0)
      if (n > MAX) throw new Error('Message too large')
      if (this.buf.length < 4 + n) break
      out.push(this.buf.toString('utf8', 4, 4 + n)); this.buf = this.buf.subarray(4 + n)
    }
    return out
  }
  static encode(o: unknown): Buffer { const b = Buffer.from(JSON.stringify(o)), h = Buffer.alloc(4); h.writeUInt32LE(b.length); return Buffer.concat([h, b]) }
}
/** Only the own extension may connect, not any other one that knows the name of the host. */
export const callerAllowed = (caller: string): boolean => { const m = /^chrome-extension:\/\/([a-p]{32})\/?$/.exec(caller); return m ? EXTENSION_IDS.chromium.includes(m[1]!) : EXTENSION_IDS.firefox.includes(caller) }

interface Link { socket: Socket; name: BrowserName; version: string; extensionVersion: string; tabs: BrowserTab[]; pending: Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }> }
export interface BridgeDeps { userData: string; resources: string; version: string; changed: () => void; off: () => BrowserName[]; command: (c: 'pause' | 'resume' | 'stop') => void }

export class BrowserBridge {
  private server: Server | null = null
  private readonly links = new Map<BrowserName, Link>()
  private readonly key = randomBytes(32).toString('hex')
  private next = 1
  private found: Partial<Record<BrowserName, { path: string; version: string; registered: boolean }>> = {}
  private readonly d: BridgeDeps
  readonly dir: string
  constructor(d: BridgeDeps) { this.d = d; this.dir = join(d.userData, 'browser') }

  get connected(): BrowserName[] { const off = this.d.off(); return [...this.links.keys()].filter((n) => !off.includes(n)) }
  extensionDir(name: BrowserName): string { return join(this.dir, name === 'firefox' ? 'firefox' : 'chromium') }

  /** Opens the private pipe, refreshes the extension files and registers the host with every installed browser. */
  async start(): Promise<void> {
    if (this.server) return
    await this.install()
    const pipe = `cubix-browser-${randomBytes(12).toString('hex')}`
    const server = createServer((s) => this.accept(s))
    await new Promise<void>((res, rej) => { server.once('error', rej); server.listen(`\\\\.\\pipe\\${pipe}`, res) })
    this.server = server
    await writeFile(join(this.dir, 'connection.json'), JSON.stringify({ pipe, key: this.key }))
    await this.detect(); await this.register(); await this.detect(); this.d.changed()
  }
  async stop(unregister: boolean): Promise<void> {
    for (const l of this.links.values()) l.socket.destroy()
    this.server?.close(); this.server = null
    await rm(join(this.dir, 'connection.json'), { force: true })
    if (unregister) { for (const n of NAMES) await run('reg', ['delete', `HKCU\\${BROWSERS[n].hosts}\\${HOST_NAME}`, '/f'], { windowsHide: true }).catch(() => {}); await this.detect() }
    this.d.changed()
  }

  private async install(): Promise<void> {
    const from = join(this.d.resources, 'browser-agent')
    if (!existsSync(from)) throw new Error('The browser extension is missing in this build.')
    await mkdir(this.dir, { recursive: true })
    const same = async (a: string, b: string): Promise<boolean> => { try { const h = async (p: string): Promise<string> => createHash('sha256').update(await readFile(p)).digest('hex'); return (await h(a)) === (await h(b)) } catch { return false } }
    for (const n of ['chromium', 'firefox']) await cp(join(from, n), join(this.dir, n), { recursive: true, force: true })
    const exe = 'cubix-browser-host.exe', to = join(this.dir, exe)
    for (const f of await readdir(this.dir)) if (f.endsWith('.old')) await rm(join(this.dir, f), { force: true }).catch(() => {})
    if (!(await same(join(from, 'host', exe), to))) {
      if (existsSync(to)) await rename(to, join(this.dir, `${Date.now()}.old`)) // a browser may still be running the old one
      await cp(join(from, 'host', exe), to)
    }
    const base = { name: HOST_NAME, description: 'Cubix Browser Agent', path: to, type: 'stdio' }
    await writeFile(join(this.dir, 'host-chromium.json'), JSON.stringify({ ...base, allowed_origins: EXTENSION_IDS.chromium.map((i) => `chrome-extension://${i}/`) }, null, 2))
    await writeFile(join(this.dir, 'host-firefox.json'), JSON.stringify({ ...base, allowed_extensions: EXTENSION_IDS.firefox }, null, 2))
  }
  private hostFile(n: BrowserName): string { return join(this.dir, n === 'firefox' ? 'host-firefox.json' : 'host-chromium.json') }
  private async register(): Promise<void> { for (const n of NAMES) if (this.found[n]) await run('reg', ['add', `HKCU\\${BROWSERS[n].hosts}\\${HOST_NAME}`, '/ve', '/t', 'REG_SZ', '/d', this.hostFile(n), '/f'], { windowsHide: true }) }
  async detect(): Promise<void> {
    const query = async (key: string): Promise<string> => { try { return (/REG_(?:EXPAND_)?SZ\s+(.+)/.exec((await run('reg', ['query', key, '/ve'], { windowsHide: true })).stdout)?.[1] ?? '').trim().replace(/^"|"$/g, '') } catch { return '' } }
    const found: typeof this.found = {}
    await Promise.all(NAMES.map(async (n) => {
      const app = `SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${BROWSERS[n].exe}`
      const path = [await query(`HKCU\\${app}`), await query(`HKLM\\${app}`)].find((p) => p && existsSync(p))
      if (!path) return
      let version = ''
      try { version = n === 'firefox' ? (/^Version=(.+)$/m.exec(await readFile(join(dirname(path), 'application.ini'), 'utf8'))?.[1] ?? '').trim() : (await readdir(dirname(path))).filter((f) => /^\d+\.\d+\.\d+\.\d+$/.test(f)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1) ?? '' } catch { /* version is only shown */ }
      found[n] = { path, version, registered: (await query(`HKCU\\${BROWSERS[n].hosts}\\${HOST_NAME}`)).toLowerCase() === this.hostFile(n).toLowerCase() }
    }))
    this.found = found
  }
  states(): BrowserState[] { const off = this.d.off(); return NAMES.map((name) => { const f = this.found[name], l = this.links.get(name), on = !!l && !off.includes(name); return { name, installed: !!f || !!l, version: l?.version || f?.version || '', registered: f?.registered ?? false, off: off.includes(name), connected: on, extensionVersion: l?.extensionVersion ?? '', tabs: on ? l!.tabs : [], page: BROWSERS[name].extensions, folder: this.extensionDir(name), store: BROWSERS[name].store } }) }
  /** Starts the browser, optionally with an address. */
  async launch(name: BrowserName, url: string): Promise<void> {
    const f = this.found[name]; if (!f) throw new Error(`${BROWSERS[name].title} is not installed.`)
    const p = execFile(f.path, [url]); p.unref(); p.on('error', () => {})
  }

  private accept(s: Socket): void {
    const frames = new Frames(); let link: Link | null = null, trusted = false
    const late = setTimeout(() => { if (!trusted) s.destroy() }, 5000)
    s.on('error', () => s.destroy())
    s.on('close', () => {
      clearTimeout(late)
      if (!link) return
      for (const p of link.pending.values()) p.reject(new Error('The connection to the browser was lost.'))
      if (this.links.get(link.name) === link) { this.links.delete(link.name); this.d.changed() }
    })
    s.on('data', (chunk: Buffer) => {
      try {
        for (const raw of frames.push(chunk)) {
          const m = JSON.parse(raw) as { key?: string; caller?: string; id?: number; ok?: boolean; result?: never; error?: string; event?: string; browser?: BrowserName; browserVersion?: string; version?: string; tabs?: BrowserTab[] }
          if (!trusted) {
            const a = Buffer.from(String(m.key ?? '')), b = Buffer.from(this.key)
            if (a.length !== b.length || !timingSafeEqual(a, b) || !callerAllowed(String(m.caller ?? ''))) { s.destroy(); return }
            trusted = true; continue
          }
          if (m.event === 'hello' && m.browser && m.browser in BROWSERS) {
            this.links.get(m.browser)?.socket.destroy()
            link = { socket: s, name: m.browser, version: String(m.browserVersion ?? ''), extensionVersion: String(m.version ?? ''), tabs: m.tabs ?? [], pending: new Map() }
            this.links.set(link.name, link); this.d.changed()
            // Cubix was updated: the browser should use the new files too.
            if (link.extensionVersion !== this.d.version && !this.reloaded.has(link.name)) { this.reloaded.add(link.name); void this.request(link.name, 'reload', {}).catch(() => {}) }
          } else if (m.event === 'tabs' && link) { link.tabs = m.tabs ?? []; this.d.changed() }
          else if (m.event === 'pause' || m.event === 'resume' || m.event === 'stop') this.d.command(m.event)
          else if (typeof m.id === 'number' && link) { const p = link.pending.get(m.id); link.pending.delete(m.id); if (m.ok) p?.resolve(m.result as never); else p?.reject(new Error(String(m.error ?? 'Unknown error'))) }
        }
      } catch { s.destroy() }
    })
  }
  private readonly reloaded = new Set<BrowserName>()
  tell(o: object): void { for (const l of this.links.values()) l.socket.write(Frames.encode(o)) }
  async request<T>(name: BrowserName, cmd: string, args: object, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted()
    const l = this.links.get(name); if (!l || (this.d.off().includes(name) && cmd !== 'reload')) throw new Error('The browser is not connected.')
    const id = this.next++
    let abort!: () => void, timer!: NodeJS.Timeout
    try {
      return await new Promise<T>((resolve, reject) => {
        abort = () => reject(signal!.reason as Error); signal?.addEventListener('abort', abort, { once: true })
        timer = setTimeout(() => reject(new Error('The browser did not answer in time.')), 60_000)
        l.pending.set(id, { resolve: resolve as never, reject })
        l.socket.write(Frames.encode({ id, cmd, args }))
      })
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); l.pending.delete(id) }
  }
}
