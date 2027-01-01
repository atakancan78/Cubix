import { tr } from '../../shared/i18n.ts'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { CatalogFile, Component, DownloadProgress } from '../../shared/catalog.ts'

const run = promisify(execFile)
const MARKER = '.cubix-installed.json'

export class DownloadError extends Error {
  readonly retryable: boolean
  constructor(message: string, retryable: boolean) {
    super(message)
    this.retryable = retryable
  }
}

export interface DownloadOptions {
  signal?: AbortSignal
  onProgress?: (p: DownloadProgress) => void
  /** Retries without any progress before giving up */
  maxAttempts?: number
  retryDelayMs?: number
  stallTimeoutMs?: number
}

const sizeOf = async (p: string): Promise<number> => (await stat(p).catch(() => null))?.size ?? -1

/** Prevents a catalog path from leaving the target folder. */
export function safeJoin(root: string, rel: string): string {
  const base = resolve(root)
  const full = resolve(base, rel)
  if (full !== base && !full.startsWith(base + sep)) throw new Error(`Path not allowed: ${rel}`)
  return full
}

export async function sha256File(path: string, signal?: AbortSignal, onBytes?: (n: number) => void): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { highWaterMark: 4 << 20, signal })) {
    hash.update(chunk as Buffer)
    onBytes?.((chunk as Buffer).length)
  }
  return hash.digest('hex')
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((res, rej) => {
    const abort = (): void => { clearTimeout(t); rej(signal!.reason) }
    const t = setTimeout(() => { signal?.removeEventListener('abort', abort); res() }, ms)
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort, { once: true })
  })

/** One transfer, continuing from the current .part file. */
async function transfer(file: CatalogFile, part: string, o: DownloadOptions, onAt: (at: number) => void): Promise<void> {
  let at = Math.max(0, await sizeOf(part))
  if (at > file.size) { await rm(part, { force: true }); at = 0 }
  if (at === file.size) return
  const stall = new AbortController()
  const signal = o.signal ? AbortSignal.any([o.signal, stall.signal]) : stall.signal
  let timer: NodeJS.Timeout | undefined
  const feed = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => stall.abort(new DownloadError(tr('The transfer timed out'), true)), o.stallTimeoutMs ?? 30_000)
  }
  feed()
  try {
    const res = await fetch(file.url, { signal, headers: at ? { Range: `bytes=${at}-` } : {} })
    if (!res.ok) throw new DownloadError(tr('The server responded with HTTP {n}', { n: res.status }), res.status >= 500 || res.status === 429 || res.status === 408)
    if (at && res.status !== 206) at = 0 // The server ignores Range: start over
    const fh = await open(part, at ? 'a' : 'w')
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        feed()
        await fh.writeFile(chunk)
        at += chunk.length
        onAt(at)
        if (at > file.size) throw new DownloadError(tr('The file is larger than expected'), false)
      }
    } finally { await fh.close() }
    if (at < file.size) throw new DownloadError(tr('The connection was closed early'), true)
  } finally { clearTimeout(timer) }
}

/** Downloads a file with resume and accepts it only after its SHA-256 check passes. */
export async function downloadFile(
  file: CatalogFile, target: string, o: DownloadOptions = {},
  report: (phase: 'download' | 'verify', bytes: number) => void = () => {}
): Promise<void> {
  const part = target + '.part'
  await mkdir(dirname(target), { recursive: true })
  if (await sizeOf(target) === file.size) await rename(target, part) // check the existing file again
  const max = o.maxAttempts ?? 8
  let failures = 0
  let corrupt = 0
  for (;;) {
    o.signal?.throwIfAborted()
    const before = await sizeOf(part)
    try {
      await transfer(file, part, o, (n) => report('download', n))
      let seen = 0
      const digest = await sha256File(part, o.signal, (n) => report('verify', (seen += n)))
      if (digest !== file.sha256) {
        await rm(part, { force: true })
        if (++corrupt >= 3) throw new DownloadError(tr('The checksum of {name} is wrong repeatedly', { name: file.path }), false)
        continue
      }
      await rename(part, target)
      return
    } catch (e) {
      o.signal?.throwIfAborted()
      if (e instanceof DownloadError && !e.retryable) throw e
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'ENOSPC') throw new DownloadError(tr('Not enough disk space'), false)
      failures = (await sizeOf(part)) > before ? 1 : failures + 1
      if (failures >= max) throw new DownloadError(tr('Download failed: {e}', { e: (e as Error).message }), true)
      await sleep(Math.min(30_000, (o.retryDelayMs ?? 1000) * 2 ** (failures - 1)), o.signal)
    }
  }
}

type Marker = Record<string, { size: number; sha256: string }>

export class ComponentStore {
  readonly root: string
  constructor(root: string) { this.root = root }

  dir(c: Component): string { return safeJoin(this.root, join(c.kind === 'engine' ? 'engines' : 'models', c.id)) }
  file(c: Component, rel: string): string { return safeJoin(this.dir(c), rel) }

  private async marker(c: Component): Promise<Marker> {
    try { return JSON.parse(await readFile(join(this.dir(c), MARKER), 'utf8')) as Marker } catch { return {} }
  }

  private async fileReady(c: Component, f: CatalogFile, m: Marker): Promise<boolean> {
    if (m[f.path]?.sha256 !== f.sha256) return false
    return f.unzip ? true : (await sizeOf(this.file(c, f.path))) === f.size
  }

  /** Quick check: files were verified before and still have the right size. */
  async isInstalled(c: Component): Promise<boolean> {
    const m = await this.marker(c)
    for (const f of c.files) if (!(await this.fileReady(c, f, m))) return false
    return true
  }

  async missingBytes(c: Component): Promise<number> {
    const m = await this.marker(c)
    let n = 0
    for (const f of c.files) {
      if (await this.fileReady(c, f, m)) continue
      n += f.size - Math.min(f.size, Math.max(0, await sizeOf(this.file(c, f.path) + '.part')))
    }
    return n
  }

  /** Full check of all checksums; damaged files lose their approval. */
  async verify(c: Component, signal?: AbortSignal): Promise<string[]> {
    const m = await this.marker(c)
    const bad: string[] = []
    for (const f of c.files) {
      if (f.unzip) { if (!m[f.path]) bad.push(f.path); continue }
      const p = this.file(c, f.path)
      if ((await sizeOf(p)) === f.size && (await sha256File(p, signal)) === f.sha256) continue
      bad.push(f.path)
      delete m[f.path]
    }
    if (bad.length) await writeFile(join(this.dir(c), MARKER), JSON.stringify(m)).catch(() => {})
    return bad
  }

  async install(c: Component, o: DownloadOptions = {}): Promise<void> {
    const dir = this.dir(c)
    await mkdir(dir, { recursive: true })
    const need = await this.missingBytes(c)
    const fsInfo = await statfs(dir)
    if (fsInfo.bavail * fsInfo.bsize < need * (c.kind === 'engine' ? 3 : 1) + 1e9)
      throw new DownloadError(tr('Not enough disk space for {name}', { name: c.name }), false)
    const total = c.files.reduce((n, f) => n + f.size, 0)
    const m = await this.marker(c)
    let base = 0
    let last = { t: Date.now(), n: -1 }
    let speed = 0
    const emit = (phase: DownloadProgress['phase'], received: number, force = false): void => {
      const now = Date.now()
      if (last.n < 0 || received < last.n) last = { t: now, n: received }
      const dt = now - last.t
      if (dt < 250 && !force) return
      if (phase === 'download' && dt > 0) {
        const v = ((received - last.n) / dt) * 1000
        speed = speed ? speed * 0.7 + v * 0.3 : v
      }
      last = { t: now, n: received }
      o.onProgress?.({ componentId: c.id, phase, received, total, bytesPerSecond: phase === 'download' ? speed : 0 })
    }
    for (const f of c.files) {
      if (!(await this.fileReady(c, f, m))) {
        const target = this.file(c, f.path)
        await downloadFile(f, target, o, (phase, n) => emit(phase, base + n))
        if (f.unzip) {
          emit('extract', base + f.size, true)
          await extractZip(target, dir)
          await rm(target, { force: true })
        }
        m[f.path] = { size: f.size, sha256: f.sha256 }
        await writeFile(join(dir, MARKER), JSON.stringify(m))
      }
      base += f.size
    }
    emit('done', total, true)
  }

  async remove(c: Component): Promise<void> { await rm(this.dir(c), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
}

/** Windows 10+ ships bsdtar, which unpacks ZIP archives and rejects paths outside the target. */
export async function extractZip(zip: string, dir: string): Promise<void> {
  const tar = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe')
  await run(tar, ['-xf', zip, '-C', dir], { windowsHide: true, maxBuffer: 16 << 20 })
}
