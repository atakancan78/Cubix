import { tr } from '../../shared/i18n.ts'
import { readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, statfs, writeFile } from 'node:fs/promises'
import { join, parse } from 'node:path'
import { componentSize, type Component, type Feature } from '../../shared/catalog.ts'
import type { FeatureStatus, Hardware, SetupEvent, SetupInfo } from '../../shared/types.ts'
import { ComponentStore } from '../core/downloader.ts'
import { detectHardware } from '../core/hardware.ts'
import type { MediaPaths } from '../core/media.ts'
import { planFor, type Plan } from '../core/planner.ts'

export const FEATURES: Feature[] = ['chat', 'stt', 'tts', 'image', 'music', 'video', 'materials', 'graph']

/** Manages location, selection, installation and paths of all engines and models. */
export class Components {
  private readonly catalog: Component[]
  private readonly configFile: string
  private readonly aceDir: string
  private readonly emit: (e: SetupEvent) => void
  private hw: Promise<Hardware> | null = null
  private abort: AbortController | null = null
  private active: Feature[] = []
  dataDir = ''

  constructor(o: { resources: string; userData: string; emit: (e: SetupEvent) => void }) {
    this.catalog = JSON.parse(readFileSync(join(o.resources, 'catalog.json'), 'utf8')) as Component[]
    this.aceDir = join(o.resources, 'ace-step')
    this.configFile = join(o.userData, 'location.json')
    this.emit = o.emit
  }

  hardware(): Promise<Hardware> { return (this.hw ??= detectHardware()) }
  async plan(): Promise<Plan> { return planFor(await this.hardware()) }
  private get store(): ComponentStore { return new ComponentStore(this.dataDir) }
  byId(id: string): Component { const c = this.catalog.find((x) => x.id === id); if (!c) throw new Error(`Unknown component ${id}`); return c }

  async init(systemDefault: string): Promise<void> {
    try { this.dataDir = (JSON.parse(await readFile(this.configFile, 'utf8')) as { dataDir: string }).dataDir } catch { this.dataDir = await this.defaultDir(systemDefault) }
  }
  async setDir(dir: string): Promise<void> { await mkdir(dir, { recursive: true }); this.dataDir = dir; await writeFile(this.configFile, JSON.stringify({ dataDir: dir })) }

  /** System drive if enough space remains after the download, otherwise the internal drive with the most space. */
  private async defaultDir(systemDefault: string): Promise<string> {
    const need = componentSize(this.byId((await this.plan()).components.chat![1]!)) + 60e9
    const free = async (d: string): Promise<number> => { try { const s = await statfs(d); return s.bavail * s.bsize } catch { return 0 } }
    const sys = parse(systemDefault).root
    for (const l of 'CDEFGHIJKLMNOPQRSTUVWXYZ') { // reuse models that are already there
      const d = `${l}:\\CubixData`
      if ((await readdir(join(d, 'models')).catch(() => [])).length) return d
    }
    if ((await free(sys)) >= need) return systemDefault
    const drives = await Promise.all([...'DEFGHIJKLMNOPQRSTUVWXYZ'].map(async (l) => ({ d: `${l}:\\`, f: await free(`${l}:\\`) })))
    const best = drives.sort((a, b) => b.f - a.f)[0]!
    return best.f > (await free(sys)) ? `${best.d}CubixData` : systemDefault
  }

  private async listFor(f: Feature): Promise<Component[]> { return ((await this.plan()).components[f] ?? []).map((id) => this.byId(id)) }
  async ready(f: Feature): Promise<boolean> { for (const c of await this.listFor(f)) if (!(await this.store.isInstalled(c))) return false; return true }

  async info(): Promise<SetupInfo> {
    const features: FeatureStatus[] = []
    for (const feature of FEATURES) {
      const components = await Promise.all((await this.listFor(feature)).map(async (component) => { const missing = await this.store.missingBytes(component); return { component, installed: await this.store.isInstalled(component), missing } }))
      features.push({ feature, ready: components.every((c) => c.installed), components })
    }
    let freeBytes = 0
    try { const s = await statfs(parse(this.dataDir).root); freeBytes = s.bavail * s.bsize } catch { /* drive not connected */ }
    return { dataDir: this.dataDir, freeBytes, hardware: await this.hardware(), features, running: this.active, warnings: (await this.plan()).warnings }
  }

  async install(features: Feature[]): Promise<void> {
    if (this.abort) throw new Error(tr('An installation is already running.'))
    const ac = (this.abort = new AbortController())
    this.active = [...features]
    try {
      await this.setDir(this.dataDir) // the uninstaller has to find an automatically chosen location too
      await this.setDir(this.dataDir)
      for (const feature of features) {
        const list = await this.listFor(feature), featureTotal = list.reduce((n, c) => n + componentSize(c), 0)
        let base = 0
        try {
          for (const c of list) {
            if (!(await this.store.isInstalled(c))) await this.store.install(c, { signal: ac.signal, onProgress: (progress) => this.emit({ type: 'progress', feature, progress, featureReceived: base + progress.received, featureTotal }) })
            base += componentSize(c)
          }
          this.active = this.active.filter((f) => f !== feature)
          this.emit({ type: 'finished', feature })
        } catch (e) {
          this.active = this.active.filter((f) => f !== feature)
          this.emit({ type: 'failed', feature, cancelled: ac.signal.aborted, error: ac.signal.aborted ? tr('Stopped') : (e as Error).message })
          if (ac.signal.aborted) break
        }
      }
    } finally { this.abort = null; this.active = [] }
  }
  cancel(): void { this.abort?.abort(new Error(tr('Stopped'))) }
  async verify(f: Feature): Promise<string[]> { const bad: string[] = []; for (const c of await this.listFor(f)) bad.push(...(await this.store.verify(c)).map((x) => `${c.name}: ${x}`)); return bad }

  /** Removes a feature but keeps components another installed feature needs. */
  async remove(f: Feature): Promise<void> {
    const keep = new Set<string>()
    for (const o of FEATURES) if (o !== f && (await this.ready(o))) for (const c of await this.listFor(o)) keep.add(c.id)
    for (const c of await this.listFor(f)) if (!keep.has(c.id)) await this.store.remove(c)
  }

  private path(id: string, rel = ''): string { return this.store.file(this.byId(id), rel) }
  private async findExe(id: string, name: string): Promise<string> {
    const dir = this.path(id, '.')
    const hit = (await readdir(dir, { recursive: true }).catch(() => [] as string[])).find((f) => f.toLowerCase().endsWith(name) && (f.length === name.length || /[\\/]/.test(f.at(-name.length - 1)!)))
    if (!hit) throw new Error(tr('{name} is missing. Repair the feature under Settings → Models.', { name }))
    return join(dir, hit)
  }
  async llm(): Promise<{ exe: string; model: string; mmproj: string; plan: Plan; name: string }> {
    if (!(await this.ready('chat'))) throw new Error(tr('Qwen4 is not fully installed yet.'))
    const plan = await this.plan(), [engine, model] = plan.components.chat as [string, string]
    const c = this.byId(model)
    return { exe: await this.findExe(engine, 'llama-server.exe'), model: this.path(model, c.files[0]!.path), mmproj: this.path(model, 'mmproj-BF16.gguf'), plan, name: c.name }
  }
  async mediaPaths(): Promise<MediaPaths> {
    const { components: p } = await this.plan(), opt = async (id: string, exe: string): Promise<string> => this.findExe(id, exe).catch(() => '')
    return { ffmpeg: await opt('ffmpeg', 'ffmpeg.exe'), sd: await opt(p.image![0]!, 'sd-cli.exe'), image: this.path(p.image![1]!, '.'), video: this.path('fastwan-5b', '.'), aceServer: join(this.aceDir, 'ace-server.exe'), music: this.path('ace-step-15', '.'), whisper: await opt('whisper-cpu', 'whisper-cli.exe'), whisperModel: this.path('whisper-turbo', 'ggml-large-v3-turbo-q5_0.bin') }
  }
  async python(): Promise<{ exe: string; packages: string } | null> { return (await this.ready('graph')) ? { exe: this.path('python', join('python', 'python.exe')), packages: this.path('graphify', '.') } : null }
  async materialMaker(): Promise<string | null> { return (await this.ready('materials')) ? this.path('material-maker', '.') : null }
  ttsDir(): string { return this.path('tts-supertonic', '.') }
}
