/** Starts an installed Chrome or Edge with its own test profile and loads the unpacked extension like a developer would. */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'

const PATHS = { chrome: ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'], edge: ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'] }
export async function startBrowser(name: 'chrome' | 'edge', profile: string, extension: string): Promise<{ proc: ChildProcess; extensionId: string; cdp: (method: string, params?: object) => Promise<Record<string, unknown>>; close: () => Promise<void>; crash: () => void }> {
  const exe = PATHS[name].find(existsSync); if (!exe) throw new Error(`${name} is not installed`)
  const proc = spawn(exe, [`--user-data-dir=${profile}`, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', '--disable-sync', '--window-position=-2600,40', '--window-size=1200,900', '--disable-features=CalculateNativeWinOcclusion', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  const out = proc.stdio[3] as NodeJS.WritableStream, inp = proc.stdio[4] as NodeJS.ReadableStream
  let buf = '', id = 0; const wait = new Map<number, { ok: (v: Record<string, unknown>) => void; no: (e: Error) => void }>()
  out.on('error', () => {}); inp.on('error', () => {})
  inp.on('data', (d: Buffer) => { buf += d.toString(); let i: number; while ((i = buf.indexOf('\0')) >= 0) { const m = JSON.parse(buf.slice(0, i)) as { id?: number; result?: Record<string, unknown>; error?: { message: string } }; buf = buf.slice(i + 1); const w = wait.get(m.id ?? -1); if (w) { wait.delete(m.id!); if (m.error) w.no(new Error(m.error.message)); else w.ok(m.result ?? {}) } } })
  const cdp = (method: string, params: object = {}): Promise<Record<string, unknown>> => new Promise((ok, no) => { const n = ++id; wait.set(n, { ok, no }); out.write(`${JSON.stringify({ id: n, method, params })}\0`); setTimeout(() => { if (wait.delete(n)) no(new Error(`${method}: no answer`)) }, 20_000).unref() })
  const { id: extensionId } = await cdp('Extensions.loadUnpacked', { path: extension.replaceAll('/', '\\') })
  const gone = new Promise<void>((r) => proc.once('exit', () => r()))
  return { proc, extensionId: String(extensionId), cdp, close: async () => { await cdp('Browser.close').catch(() => {}); await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))]); if (proc.exitCode === null) proc.kill() }, crash: () => { spawn('taskkill', ['/f', '/t', '/pid', String(proc.pid)], { stdio: 'ignore' }) } }
}
