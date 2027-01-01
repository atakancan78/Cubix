import { tr } from '../../shared/i18n.ts'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import type { ImageRequest, Job, MediaItem, MediaKind, MusicRequest, VideoEditRequest, VideoRequest } from '../../shared/types.ts'
import type { Database } from './db.ts'
import { EngineProcess, freePort } from './engine-process.ts'
import type { Gate } from './gate.ts'
import { matchColors, measureWav, songFilter } from './polish.ts'

export interface MediaPaths { ffmpeg: string; sd: string; image: string; video: string; aceServer: string; music: string; whisper: string; whisperModel: string }
export interface MediaDeps {
  db: Database; gate: Gate; dir: string; tmp: string
  paths: () => Promise<MediaPaths>
  /** Frees video memory by unloading Qwen4 for a while. */
  freeGpu: () => Promise<void>
  speak: (text: string, out: string, speed: number) => Promise<void>
  /** Qwen4 writes a detailed scene description; missing: use the text as it is. */
  describe?: (prompt: string, image: string | undefined, signal: AbortSignal) => Promise<string>
  onJob: (j: Job) => void
  threads: number
}

const multiple = (n: number, m: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Math.round(n / m) * m))
const seedOf = (s: number): number => (Number.isInteger(s) && s >= 0 ? s : Math.floor(Math.random() * 2 ** 31))
const fileName = (prompt: string, ext: string): string => `${prompt.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'cubix'}-${Date.now().toString(36)}.${ext}`

/** Wan expects 4n+1 frames. */
export const framesFor = (seconds: number, fps: number): number => Math.round((Math.min(5, Math.max(1, seconds)) * fps) / 4) * 4 + 1

/** Reads progress from output like "| 3/4 - 1.20s/it". */
export function parseSteps(line: string): { done: number; total: number } | null {
  const m = /(\d+)\/(\d+)\s*-\s*[\d.]+\s*(?:s\/it|it\/s)/.exec(line)
  return m && Number(m[2]) > 0 ? { done: Number(m[1]), total: Number(m[2]) } : null
}

/** Splits a multipart/mixed response and returns the first audio part. */
export function audioPart(body: Buffer, contentType: string): Buffer {
  if (/^audio\//.test(contentType)) return body
  const b = /boundary="?([^";]+)"?/.exec(contentType)?.[1]
  if (!b) throw new Error(tr('Unexpected response from the music engine'))
  const mark = Buffer.from(`--${b}`)
  for (let at = body.indexOf(mark); at >= 0;) {
    const next = body.indexOf(mark, at + mark.length)
    if (next < 0) break
    const part = body.subarray(at + mark.length, next), h = part.indexOf('\r\n\r\n')
    if (h >= 0 && /content-type:\s*audio\//i.test(part.subarray(0, h).toString('latin1'))) return part.subarray(h + 4, part.length - 2)
    at = next
  }
  throw new Error(tr('The music engine returned no audio'))
}

const VIDEO_CODEC: Record<string, string[]> = {
  mp4: ['-c:v', 'h264_mf', '-b:v', '8M', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
  webm: ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '30', '-row-mt', '1', '-deadline', 'realtime', '-cpu-used', '4', '-pix_fmt', 'yuv420p']
}
const AUDIO_CODEC: Record<string, string[]> = { mp3: ['-c:a', 'libmp3lame', '-b:a', '256k'], wav: ['-c:a', 'pcm_s16le'], flac: ['-c:a', 'flac'], ogg: ['-c:a', 'libvorbis', '-q:a', '6'] }

export class MediaStudio {
  private readonly jobs = new Map<string, { job: Job; ac: AbortController }>()
  private readonly d: MediaDeps
  constructor(d: MediaDeps) { this.d = d }

  list(): Job[] { return [...this.jobs.values()].map((j) => j.job) }
  cancel(id: string): void { this.jobs.get(id)?.ac.abort(new DOMException(tr('Canceled'), 'AbortError')) }
  cancelAll(): void { for (const id of this.jobs.keys()) this.cancel(id) }
  dismiss(id: string): void { if (!/queued|running/.test(this.jobs.get(id)?.job.status ?? '')) this.jobs.delete(id) }
  filePath(m: MediaItem): string { return join(this.d.dir, m.kind, m.name) }

  private async job<T>(kind: Job['kind'], label: string, gpu: boolean, outer: AbortSignal | undefined, fn: (tmp: string, signal: AbortSignal, step: (stage: string, progress?: number) => void) => Promise<T>, before?: (signal: AbortSignal) => Promise<void>): Promise<T> {
    const ac = new AbortController(), id = randomUUID()
    const signal = outer ? AbortSignal.any([ac.signal, outer]) : ac.signal
    const entry = { job: { id, kind, label: label.slice(0, 120), status: 'queued', progress: 0, stage: tr('Waiting') } as Job, ac }
    this.jobs.set(id, entry)
    const update = (p: Partial<Job>): void => { entry.job = { ...entry.job, ...p }; this.d.onJob(entry.job) }
    update({})
    const work = async (): Promise<T> => {
      signal.throwIfAborted()
      update({ status: 'running', stage: tr('Preparing') })
      if (gpu) await this.d.freeGpu()
      await mkdir(this.d.tmp, { recursive: true })
      const tmp = await mkdtemp(join(this.d.tmp, 'job-'))
      try { return await fn(tmp, signal, (stage, progress) => update({ stage, progress: progress ?? entry.job.progress })) }
      finally { await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}) }
    }
    try {
      if (before) { update({ status: 'running', stage: tr('Qwen4 describes the scene') }); await before(signal); update({ status: 'queued', stage: tr('Waiting') }) }
      const r = gpu ? await this.d.gate.run(work, signal) : await work()
      update({ status: 'done', progress: 1, stage: tr('Done'), ...(r && typeof r === 'object' && 'kind' in r ? { item: r as unknown as MediaItem } : {}) })
      return r
    } catch (e) {
      update(signal.aborted ? { status: 'cancelled', stage: tr('Canceled') } : { status: 'failed', stage: tr('Failed'), error: (e as Error).message })
      throw e
    }
  }

  private async exec(exe: string, args: string[], signal: AbortSignal, onLine?: (l: string) => void): Promise<void> {
    signal.throwIfAborted()
    const p = new EngineProcess({ exe, args, cwd: dirname(exe), ...(onLine ? { onLine } : {}) })
    const kill = (): void => { void p.stop() }
    signal.addEventListener('abort', kill, { once: true })
    const code = await p.exited
    signal.removeEventListener('abort', kill)
    signal.throwIfAborted()
    if (code !== 0) throw new Error(/out of memory|failed to allocate|OUT_OF_DEVICE_MEMORY/i.test(p.tail(200)) ? tr('There is not enough video memory. Choose a smaller resolution or close other programs.') : p.errorText())
  }
  private async ffmpeg(args: string[], signal: AbortSignal): Promise<void> {
    await this.exec((await this.d.paths()).ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], signal)
  }

  private async store(kind: MediaKind, from: string, ext: string, prompt: string, params: Record<string, unknown>): Promise<MediaItem> {
    if (!((await stat(from).catch(() => null))?.size)) throw new Error(tr('The engine did not create a file.'))
    const item: MediaItem = { id: randomUUID(), kind, name: fileName(prompt, ext), prompt, params, createdAt: Date.now() }
    const to = this.filePath(item)
    await mkdir(dirname(to), { recursive: true })
    await rename(from, to).catch(async () => { await copyFile(from, to) }) // different drive
    this.d.db.addMedia(item)
    return item
  }

  image(r: ImageRequest, signal?: AbortSignal): Promise<MediaItem> {
    return this.job('image', r.prompt, true, signal, async (tmp, sig, step) => {
      const p = await this.d.paths()
      const width = multiple(r.width, 16, 256, 1536), height = multiple(r.height, 16, 256, 1536), seed = seedOf(r.seed)
      const out = join(tmp, 'out.png')
      const refs: string[] = []
      for (const [i, f] of (r.references ?? []).slice(0, 4).entries()) { // uniform, size-limited PNG
        const ref = join(tmp, `ref${i}.png`)
        await this.ffmpeg(['-i', f, '-frames:v', '1', '-vf', "scale='min(1536,iw)':'min(1536,ih)':force_original_aspect_ratio=decrease", ref], sig)
        refs.push('-r', ref)
      }
      step(tr('Loading the image model'), 0.05)
      await this.exec(p.sd, ['--diffusion-model', join(p.image, 'diffusion.gguf'), '--vae', join(p.image, 'vae.safetensors'), '--llm', join(p.image, 'text-encoder.gguf'),
        '-p', r.prompt, ...refs, '--cfg-scale', '1.0', '--sampling-method', 'euler', '--steps', '4', '-W', String(width), '-H', String(height), '--seed', String(seed), '--offload-to-cpu', '-o', out], sig,
        (l) => { const s = parseSteps(l); if (s && s.total <= 8) step(tr('Step {a} of {b}', { a: s.done, b: s.total }), 0.3 + (0.6 * s.done) / s.total) })
      let final = out
      if (r.format !== 'png') { final = join(tmp, `out.${r.format}`); await this.ffmpeg(['-i', out, ...(r.format === 'jpg' ? ['-q:v', '2'] : ['-quality', '92']), final], sig) }
      return this.store('image', final, r.format, r.prompt, { width, height, seed, references: refs.length / 2 })
    })
  }

  video(r: VideoRequest, signal?: AbortSignal): Promise<MediaItem> {
    let scene = r.prompt
    const before = r.refine === false || !this.d.describe ? undefined : async (sig: AbortSignal): Promise<void> => {
      let url: string | undefined
      if (r.image) {
        await mkdir(this.d.tmp, { recursive: true })
        const small = join(this.d.tmp, `look-${randomUUID()}.jpg`)
        try { await this.ffmpeg(['-i', r.image, '-frames:v', '1', '-vf', "scale='min(896,iw)':'min(896,ih)':force_original_aspect_ratio=decrease", small], sig); url = `data:image/jpeg;base64,${(await readFile(small)).toString('base64')}` } finally { await rm(small, { force: true }) }
      }
      scene = await this.d.describe!(r.prompt, url, sig)
    }
    return this.job('video', r.prompt, true, signal, async (tmp, sig, step) => {
      const p = await this.d.paths()
      const fps = 24, width = multiple(r.width, 32, 256, 1280), height = multiple(r.height, 32, 256, 1280), frames = framesFor(r.seconds, fps), seed = seedOf(r.seed)
      const init: string[] = []
      if (r.image) { const f = join(tmp, 'init.png'); await this.ffmpeg(['-i', r.image, '-frames:v', '1', '-vf', `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`, f], sig); init.push('-i', f) }
      const raw = join(tmp, 'out.avi')
      step(tr('Loading the video model'), 0.03)
      await this.exec(p.sd, ['-M', 'vid_gen', '--diffusion-model', join(p.video, 'diffusion.safetensors'), '--type', 'q8_0', '--vae', join(p.video, 'vae.safetensors'), '--t5xxl', join(p.video, 'text-encoder.gguf'),
        '-p', scene, ...init, '--sampling-method', 'lcm', '--steps', '3', '--cfg-scale', '1', '--sigmas', '1,0.757,0.522,0', '-W', String(width), '-H', String(height), '--video-frames', String(frames), '--fps', String(fps),
        '--vae-tiling', '--offload-to-cpu', '--seed', String(seed), '-o', raw], sig,
        (l) => { const s = parseSteps(l); if (s && s.total === 3) step(tr('Step {a} of {b}', { a: s.done, b: 3 }), 0.15 + 0.2 * s.done); else if (/decod/i.test(l)) step(tr('Rendering frames'), 0.8) })
      step(tr('Encoding'), 0.95)
      const out = join(tmp, `out.${r.format}`)
      const yuv = join(tmp, 'in.yuv'), even = join(tmp, 'even.yuv')
      await this.ffmpeg(['-i', raw, '-f', 'rawvideo', '-pix_fmt', 'yuv444p', yuv], sig)
      await matchColors(yuv, even, width, height, init.length > 0)
      await this.ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'yuv444p', '-s', `${width}x${height}`, '-r', String(fps), '-i', even, ...VIDEO_CODEC[r.format]!, out], sig)
      return this.store('video', out, r.format, r.prompt, { width, height, frames, fps, seed, fromImage: init.length > 0, ...(scene !== r.prompt ? { scene } : {}) })
    }, before)
  }

  editVideo(r: VideoEditRequest): Promise<MediaItem> {
    return this.job('video', tr('Edit video'), false, undefined, async (tmp, sig, step) => {
      const speed = Math.min(4, Math.max(0.25, r.speed || 1)), out = join(tmp, `out.${r.format}`)
      const w = r.width > 0 ? `scale=${multiple(r.width, 2, 64, 3840)}:-2` : 'scale=trunc(iw/2)*2:trunc(ih/2)*2'
      const vf = [`setpts=PTS/${speed}`, w, ...(r.format === 'gif' ? ['fps=12', 'split[a][b];[a]palettegen[p];[b][p]paletteuse'] : [])].join(',')
      step(tr('Processing'), 0.3)
      await this.ffmpeg([...(r.start > 0 ? ['-ss', String(r.start)] : []), ...(r.end > r.start ? ['-to', String(r.end)] : []), '-i', r.input, '-vf', vf,
        ...(r.mute || r.format === 'gif' ? ['-an'] : ['-af', speed < 0.5 ? `atempo=0.5,atempo=${speed / 0.5}` : `atempo=${speed}`, '-c:a', r.format === 'webm' ? 'libopus' : 'aac']), ...(VIDEO_CODEC[r.format] ?? []), out], sig)
      return this.store('video', out, r.format, tr('Edited video'), { ...r })
    })
  }

  music(r: MusicRequest, signal?: AbortSignal): Promise<MediaItem> {
    return this.job('music', r.prompt, true, signal, async (tmp, sig, step) => {
      const p = await this.d.paths()
      const port = await freePort(), url = `http://127.0.0.1:${port}`, seed = seedOf(r.seed), seconds = Math.min(240, Math.max(5, Math.round(r.seconds)))
      const srv = new EngineProcess({ exe: p.aceServer, args: ['--models', p.music, '--host', '127.0.0.1', '--port', String(port)], cwd: dirname(p.aceServer), onLine: (l) => { const s = /step\s+(\d+)\/(\d+)/i.exec(l); if (s) step(tr('Rendering sound'), 0.5 + (0.4 * Number(s[1])) / Number(s[2])) } })
      const kill = (): void => { void srv.stop() }
      sig.addEventListener('abort', kill, { once: true })
      try {
        step(tr('Starting the music engine'), 0.03)
        await srv.waitHealthy(url + '/health', 60_000, sig)
        const task = async (path: string, body: unknown): Promise<Response> => {
          const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: sig })
          const { id, error } = (await res.json()) as { id?: string; error?: string }
          if (!id) throw new Error(error ?? tr('The music engine rejected the request'))
          for (;;) {
            await new Promise((r2) => setTimeout(r2, 400))
            if (!srv.alive) throw new Error(srv.errorText())
            const s = (await (await fetch(`${url}/job?id=${id}`, { signal: sig })).json()) as { status: string }
            if (s.status === 'done') return fetch(`${url}/job?id=${id}&result=1`, { signal: sig })
            if (s.status !== 'running' && s.status !== 'queued') throw new Error(srv.errorText())
          }
        }
        step(tr('Composing'), 0.1)
        const lyrics = r.instrumental || !r.lyrics.trim() ? '[Instrumental]' : r.lyrics
        // The engine likes to end early with silence: compose a little longer and cut at the real end. Lyrics get less clear that way, so not for songs.
        const vocals = lyrics !== '[Instrumental]', extra = vocals ? 0 : 6
        const song = await (await task('/lm', { caption: r.prompt, lyrics, duration: seconds + extra, seed, ...(r.bpm > 0 ? { bpm: r.bpm } : {}) })).json() as Record<string, unknown>[]
        step(tr('Rendering sound'), 0.5)
        const res = await task('/synth', { ...song[0], output_format: 'wav16', peak_clip: 0 })
        const wav = join(tmp, 'song.wav'), out = join(tmp, `out.${r.format}`)
        await writeFile(wav, audioPart(Buffer.from(await res.arrayBuffer()), res.headers.get('content-type') ?? ''))
        step(tr('Encoding'), 0.95)
        await this.ffmpeg(['-i', wav, '-af', songFilter(await measureWav(wav), seconds, vocals), ...AUDIO_CODEC[r.format]!, out], sig)
        return await this.store('music', out, r.format, r.prompt, { seconds, seed, instrumental: lyrics === '[Instrumental]', lyrics })
      } finally { sig.removeEventListener('abort', kill); await srv.stop() }
    })
  }

  speech(text: string, speed: number, format: 'mp3' | 'wav' = 'mp3'): Promise<MediaItem> {
    return this.job('speech', text, false, undefined, async (tmp, sig, step) => {
      const wav = join(tmp, 'a.wav')
      step(tr('Speaking'), 0.3)
      await this.d.speak(text, wav, speed)
      const out = format === 'wav' ? wav : join(tmp, 'a.mp3')
      if (format !== 'wav') await this.ffmpeg(['-i', wav, ...AUDIO_CODEC['mp3']!, out], sig)
      return this.store('speech', out, format, text, { speed })
    })
  }

  transcribe(input: string, signal?: AbortSignal): Promise<string> {
    return this.job('transcribe', tr('Transcribe recording'), false, signal, async (tmp, sig, step) => {
      const p = await this.d.paths(), wav = join(tmp, 'a.wav'), out = join(tmp, 'text')
      step(tr('Reading audio'), 0.05)
      await this.ffmpeg(['-i', input, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], sig)
      if (await silent(wav)) return ''
      await this.exec(p.whisper, ['-m', p.whisperModel, '-f', wav, '-l', 'auto', '-t', String(this.d.threads), '-pp', '-oj', '-of', out, '-np'], sig,
        (l) => { const m = /progress\s*=\s*(\d+)%/.exec(l); if (m) step(tr('Transcribing'), 0.1 + 0.88 * (Number(m[1]) / 100)) })
      const j = JSON.parse(await readFile(out + '.json', 'utf8')) as { transcription: { offsets: { from: number }; text: string }[] }
      return j.transcription.map((s) => s.text.trim()).filter(Boolean).join('\n')
    })
  }

  async remove(id: string): Promise<void> {
    const m = this.d.db.mediaItem(id)
    if (!m) return
    await rm(this.filePath(m), { force: true })
    this.d.db.deleteMedia(id)
  }
  async cleanTmp(): Promise<void> { for (const f of await readdir(this.d.tmp).catch(() => [])) await rm(join(this.d.tmp, f), { recursive: true, force: true }).catch(() => {}) }
}

/** Whisper invents text for silence, so silent recordings are detected first. */
export async function silent(wav: string): Promise<boolean> {
  const fh = await open(wav)
  try {
    const buf = Buffer.alloc(1 << 20)
    for (let at = 44; ;) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, at)
      if (!bytesRead) return true
      for (let i = 0; i + 1 < bytesRead; i += 2) if (Math.abs(buf.readInt16LE(i)) > 400) return false
      at += bytesRead
    }
  } finally { await fh.close() }
}
export const extOf = (p: string): string => extname(p).slice(1).toLowerCase()
