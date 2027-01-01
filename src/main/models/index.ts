import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { tr } from '../../shared/i18n.ts'
import { MODEL_TARGETS, type ModelDetail, type ModelFinding, type ModelPart, type ModelProject, type ModelsInfo, type ModelStart, type ModelSummary, type ModelTarget, type ModelTool, type ModelVersion, type VersionDetail } from '../../shared/models.ts'
import type { GameEngine, MaterialInfo } from '../../shared/studio.ts'
import { McpHub } from '../core/mcp.ts'
import type { Tool, ToolContext, ToolResult } from '../core/tools.ts'
import { paintGlb, parseGlb, partNames, readModel, toModule, type Maps } from './glb.ts'

export const MODEL_AGENT = 'model3d'
/** Tools of the engine that belong to its own window. Cubix does their work itself, so they start switched off. */
const OWN_WINDOW = new Set(['init_project', 'next_request', 'finish_request', 'init_run', 'build_candidate', 'decide_candidate', 'finish_run', 'run_status', 'inspect_revision', 'open_studio'])
/** Calls that run a script of the project. */
const RUNS = new Set(['preview_model', 'build_model', 'bake_model', 'compare_reference', 'build_candidate', 'export_model'])
/** What a modelling chat may use besides the engine. */
export const MODEL_TOOLS = new Set(['update_plan', 'list_directory', 'read_file', 'search_files', 'write_file', 'edit_file', 'material_search', 'material_create', 'material_list', 'material_adjust', 'save_memory', 'search_documents', 'read_document'])
const CALL_MS = 300_000, SHOWN = 14_000, MODEL_FILE = /\.(rhai|geo)$/i, PREFIX = 'geo_'
const S = (description: string): object => ({ type: 'string', description })
const obj = (props: Record<string, object>, required: string[]): object => ({ type: 'object', properties: props, required })
const slug = (s: string): string => s.normalize('NFKD').replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '_').slice(0, 48) || 'model'

interface Stored { id: string; asset: string; number: number; note?: string; created: string; triangles: number; size_m: ModelVersion['size']; source: string; imports?: { path?: string; file?: string; sha?: string; object?: string }[]; files: Record<string, string>; validation: { state: string } }
interface Component { triangles: number; bounds_m: [number[], number[]]; size_m: ModelVersion['size']; open_edges: number }
interface Painted { [part: string]: { material: string; name: string; meters: number } }

export interface ModelsDeps {
  data: string; projects: string
  /** Folder with the engine, its guides and examples. */
  engine: string
  changed: () => void
  disabled: () => string[]
  createChat: (p: { name: string; folder: string }) => { chatId: string; projectId: string }
  send: (chatId: string, text: string) => void
  isRunning: (chatId: string) => boolean
  stop: (chatId: string) => void
  remove: (p: ModelProject) => Promise<void>
  picture: (path: string) => string
  materials: { library: string; list: () => Promise<MaterialInfo[]> }
  /** Draws a GLB from four sides in a hidden window and returns PNG data. */
  render: (glb: Buffer) => Promise<Buffer>
}

/** Scripts may only import files next to them: the engine itself would follow any path. */
export function badImport(source: string): string | null {
  const plain = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, '')
  for (const m of plain.matchAll(/\bimport\b\s*([^;]*?)(?:\bas\b|;|$)/g)) { const p = /^(["'`])([^"'`]*)\1\s*$/.exec(m[1]!.trim())?.[2]; if (p === undefined || isAbsolute(p) || /(^|[\\/])\.\.([\\/]|$)|^[\\/]|^[a-z]:|\$\{/i.test(p)) return m[1]!.trim().slice(0, 120) }
  return null
}
/** The script language has no types for parameters, but Qwen4 likes to write them. */
export const untyped = (source: string): string => source.replace(/^(\s*(?:private\s+)?fn\s+\w+\s*\()([^()]*)\)(?:\s*->\s*\w+)?(?=\s*\{)/gm, (_, head: string, params: string) => `${head}${params.replace(/:\s*\w+/g, '')})`)
/** Whole scripts as a parameter cost a minute each and would pass by the check of the files, so scripts only come from files. */
export const fileOnly = (schema: Record<string, unknown>): Record<string, unknown> => {
  const props = schema['properties'] as Record<string, unknown> | undefined
  if (!props?.['source'] || !props['model']) return schema
  const { source: _, ...rest } = props
  return { ...schema, properties: rest }
}
/** The engine reads materials only from const MATERIALS. Under any other name it builds a white model without a word. */
export const named = (source: string): string => {
  if (/^\s*const\s+MATERIALS\b/m.test(source)) return source
  const other = /^\s*const\s+(\w+)\s*=\s*#\{\s*(?:\/\/[^\n]*\s*)*[\w"]+\s*:\s*#\{[^}]*\bcolor\s*:/m.exec(source)?.[1]
  return other ? source.replace(new RegExp(`\\b${other}\\b`, 'g'), 'MATERIALS') : source
}
/** Parts whose box touches no other part: nearly always something that hangs in the air by mistake. */
export function floating(components: Record<string, Component>): { name: string; gap: number }[] {
  const list = Object.entries(components).filter(([, c]) => c.triangles > 0); if (list.length < 2) return []
  const span = Math.max(...[0, 1, 2].map((i) => Math.max(...list.map(([, c]) => c.bounds_m[1][i]!)) - Math.min(...list.map(([, c]) => c.bounds_m[0][i]!)))), near = span * 0.005 + 0.001
  const gap = (a: Component, b: Component): number => Math.hypot(...[0, 1, 2].map((i) => Math.max(0, a.bounds_m[0][i]! - b.bounds_m[1][i]!, b.bounds_m[0][i]! - a.bounds_m[1][i]!)))
  const ground = Math.min(...list.map(([, c]) => c.bounds_m[0][1]!))
  return list.flatMap(([name, c], i) => { const g = Math.min(...list.filter((_, k) => k !== i).map(([, o]) => gap(c, o))); return g > near && c.bounds_m[0][1]! - ground > near ? [{ name, gap: g }] : [] })
}

/** Joins the GeoMeshy engine with Qwen4: projects, versions, pictures, checks, textures and exports. */
export class Models {
  private readonly d: ModelsDeps
  private readonly hub: McpHub
  private readonly list = new Map<string, ModelProject>()
  /** Objects named by the model after which the finish may be repeated without another round. */
  private readonly reviewed = new Map<string, string>()
  private api = ''
  constructor(d: ModelsDeps) { this.d = d; this.hub = new McpHub(() => d.changed()) }

  private get exe(): string { return join(this.d.engine, 'geomeshy.exe') }
  get available(): boolean { return existsSync(this.exe) }
  async load(): Promise<void> {
    for (const id of await readdir(this.d.data).catch(() => [])) try { const p = JSON.parse(await readFile(join(this.d.data, id, 'project.json'), 'utf8')) as ModelProject; if (p.id === id) this.list.set(id, p) } catch { /* unfinished folder */ }
    this.d.changed()
  }
  info(): ModelsInfo {
    const states = this.hub.states()
    return { available: this.available, projects: [...this.list.values()].sort((a, b) => b.updatedAt - a.updatedAt).map((p): ModelSummary => { const s = states.find((x) => x.config.id === p.id), v = this.versions(p); return { ...p, running: this.d.isRunning(p.chatId), engine: s?.status ?? 'off', engineError: s?.error ?? '', versions: v.length, picture: v[0]?.id ?? '' } }) }
  }
  private get(id: string): ModelProject { const p = this.list.get(id); if (!p) throw new Error(tr('This project no longer exists.')); return p }
  forChat(chatId: string): ModelProject | undefined { for (const p of this.list.values()) if (p.chatId === chatId) return p; return undefined }
  private dir(p: ModelProject): string { return join(this.d.data, p.id) }
  private async save(p: ModelProject): Promise<void> { p.updatedAt = Date.now(); await writeFile(join(this.dir(p), 'project.json'), JSON.stringify(p, null, 2)); this.d.changed() }

  async create(s: ModelStart): Promise<ModelProject> {
    const goal = s.goal.trim(); if (!goal) throw new Error(tr('Describe the model you want.'))
    for (const f of [s.source, s.reference]) if (f && !existsSync(f)) throw new Error(tr('The file was not found.'))
    const source = s.source ? readModel(await readFile(s.source), extname(s.source).toLowerCase()) : null
    const name = ((s.source && basename(s.source, extname(s.source))) || goal).replace(/[<>:"/\\|?*\n\r.,]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48).replace(/^(.{20,}) \S*$/, '$1').trim() || '3D'
    let folder = join(this.d.projects, name); for (let i = 2; existsSync(folder); i++) folder = join(this.d.projects, `${name} ${i}`)
    await mkdir(folder, { recursive: true })
    const id = randomUUID().slice(0, 12); await mkdir(join(this.d.data, id), { recursive: true })
    if (s.reference) await copyFile(s.reference, join(folder, `reference${extname(s.reference).toLowerCase()}`))
    const chat = this.d.createChat({ name: `3D: ${name}`, folder })
    const p: ModelProject = { id, name, goal, folder, chatId: chat.chatId, cubixProject: chat.projectId, createdAt: Date.now(), updatedAt: Date.now(), finished: false, main: '', open: [] }
    this.list.set(id, p); await this.save(p)
    if (source) {
      await writeFile(join(folder, 'original.rhai'), toModule(source.parts))
      p.main = `${slug(name)}.rhai`
      await writeFile(join(folder, p.main), `import "original" as original;\n\nconst TITLE = ${JSON.stringify(name)};\n\nfn build() {\n    join([\n${source.parts.map((x, i) => `        original::part_${i + 1}(), // ${x.name}, ${x.faces.length / 3} triangles`).join('\n')}\n    ])\n}\n`)
    }
    void this.begin(p, !!source)
    return p
  }
  private async begin(p: ModelProject, imported: boolean): Promise<void> {
    try {
      await this.connect(p)
      if (imported) { const r = await this.call(p, 'build_model', { model: p.main, note: tr('Imported model') }, AbortSignal.timeout(CALL_MS)); if (r.isError) throw new Error(r.text) }
      if (this.list.has(p.id)) this.d.send(p.chatId, p.goal)
    } catch (e) { p.open = [(e as Error).message.slice(0, 600)]; await this.save(p) }
  }

  // ---- Engine ----
  async connect(p: ModelProject): Promise<void> {
    if (!this.available) throw new Error(tr('The 3D engine is missing. Install Cubix again.'))
    if (!existsSync(p.folder)) throw new Error(tr('The project folder does not exist: {name}', { name: p.folder }))
    if (this.hub.states().some((s) => s.config.id === p.id && s.status === 'connected')) return
    for (const s of this.hub.states()) if (s.config.id !== p.id && s.status === 'connected' && !this.d.isRunning(this.list.get(s.config.id)?.chatId ?? '')) await this.hub.remove(s.config.id)
    const cfg = join(this.dir(p), 'engine'); await mkdir(cfg, { recursive: true })
    // The engine only sees this one folder. Nothing of the surroundings is passed on, not even the search path.
    this.hub.register({ id: p.id, name: 'GeoMeshy', enabled: true, policies: {}, transport: 'stdio', command: this.exe, cwd: p.folder, args: ['mcp', '--workspace', p.folder, '--allow-build'], env: { PATH: '', APPDATA: cfg, LOCALAPPDATA: cfg, GEOMESHY_CONFIG_DIR: cfg } })
    await this.hub.connect(p.id)
    const st = this.hub.states().find((s) => s.config.id === p.id)
    if (st?.status !== 'connected') throw new Error(st?.error || tr('The 3D engine did not start.'))
    if (!existsSync(join(p.folder, '.geomeshy'))) { const r = await this.hub.call(p.id, 'init_project', { name: p.name }, AbortSignal.timeout(30_000)); if (r.isError) throw new Error(r.text) }
    if (!this.api) this.api = (await this.hub.call(p.id, 'api_reference', { query: 'asset' }, AbortSignal.timeout(30_000))).text
  }
  /** The setting after a tool was switched on or off. */
  switch(tool: string, on: boolean): string[] { const set = new Set(this.d.disabled()), own = OWN_WINDOW.has(tool), key = own ? `+${tool}` : tool; if (on === own) set.add(key); else set.delete(key); return [...set] }
  private off(tool: string): boolean { const set = this.d.disabled(); return OWN_WINDOW.has(tool) ? !set.includes(`+${tool}`) : set.includes(tool) }
  async toolList(id: string): Promise<ModelTool[]> { const p = this.get(id); await this.connect(p); return this.hub.tools().filter((t) => t.serverId === p.id).map((t) => ({ name: t.tool, description: t.description, enabled: !this.off(t.tool) })) }

  /** Every call passes here: switched-off tools, imports, time limit, pictures. */
  async call(p: ModelProject, tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<{ text: string; isError: boolean; see: string[] }> {
    await this.connect(p)
    if (RUNS.has(tool)) {
      for (const f of (await readdir(p.folder, { recursive: true })).filter((x) => /\.rhai$/i.test(x) && !/^(out|exports|\.geomeshy)[\\/]/.test(x))) { const text = await readFile(join(p.folder, f), 'utf8'), plain = named(untyped(text)); if (plain !== text) await writeFile(join(p.folder, f), plain); const bad = badImport(plain); if (bad) throw new Error(`${f}: import ${bad} is not allowed. Import only files inside the project folder, by a fixed name: import "parts" as parts;`) }
      if (typeof args['source'] === 'string') { const bad = badImport(args['source']); if (bad) throw new Error(`import ${bad} is not allowed.`) }
    }
    const limit = AbortSignal.any([signal, AbortSignal.timeout(CALL_MS)])
    // The engine works through one call after another and cannot be interrupted, so it is ended instead.
    const end = (): void => { void this.hub.remove(p.id) }; limit.addEventListener('abort', end, { once: true })
    let r: Awaited<ReturnType<McpHub['call']>>
    try { r = await this.hub.call(p.id, tool, args, limit) } catch (e) { if (limit.aborted && !signal.aborted) throw new Error('The model took longer than five minutes and was stopped. Make it simpler: fewer voxels, segments or repetitions.'); throw e } finally { limit.removeEventListener('abort', end) }
    const see: string[] = []
    if (r.images.length) { const dir = join(this.dir(p), 'seen'); await mkdir(dir, { recursive: true }); for (const [i, m] of r.images.slice(0, 2).entries()) { const f = join(dir, `${tool}-${Date.now()}-${i}.${m.mime === 'image/jpeg' ? 'jpg' : 'png'}`); await writeFile(f, Buffer.from(m.data, 'base64')); see.push(f) } }
    if (tool === 'build_model' && !r.isError) { p.main = String(args['model'] ?? p.main).replaceAll('\\', '/'); p.finished = false; await this.save(p) }
    return { text: r.text, isError: r.isError, see }
  }

  // ---- Versions, read from the store of the engine ----
  private store<T>(p: ModelProject, kind: string, id: string): T | null { try { return JSON.parse(readFileSync(join(p.folder, '.geomeshy', kind, `${id}.json`), 'utf8')) as T } catch { return null } }
  private object(p: ModelProject, sha: string | undefined): string | null { if (!sha || !/^[0-9a-f]{64}$/.test(sha)) return null; const f = join(p.folder, '.geomeshy', 'objects', sha.slice(0, 2), sha); return existsSync(f) ? f : null }
  private assets(p: ModelProject): { id: string; model: string; current: string; modified: string }[] { try { return readdirSyncJson(join(p.folder, '.geomeshy', 'assets')) } catch { return [] } }
  private stored(p: ModelProject, model = p.main): Stored[] {
    const a = this.assets(p), pick = a.find((x) => x.model === model) ?? a.sort((x, y) => y.modified.localeCompare(x.modified))[0]; if (!pick) return []
    try { return (readdirSyncJson(join(p.folder, '.geomeshy', 'versions')) as Stored[]).filter((v) => v.asset === pick.id).sort((x, y) => y.number - x.number) } catch { return [] }
  }
  private versions(p: ModelProject, model?: string): ModelVersion[] { return this.stored(p, model).map((v) => ({ id: v.id, number: v.number, note: v.note ?? '', createdAt: Date.parse(v.created), triangles: v.triangles, size: v.size_m, state: v.validation.state, textured: existsSync(this.painted(p, v.id)) })) }
  private version(p: ModelProject, id: string): Stored { const v = /^ver-[\w-]+$/.test(id) ? this.store<Stored>(p, 'versions', id) : null; if (!v) throw new Error(tr('This version no longer exists.')); return v }
  private painted(p: ModelProject, version: string): string { return join(this.dir(p), 'textured', `${version}.glb`) }
  private report(p: ModelProject, v: Stored): { quality?: { components?: Record<string, Component> }; checks?: Record<string, unknown> } { const f = this.object(p, v.files['report']); return f ? JSON.parse(readFileSync(f, 'utf8')) as object : {} }
  detail(id: string, model?: string): ModelDetail {
    const p = this.get(id), out = join(p.folder, 'exports')
    return { models: this.assets(p).map((a) => a.model), versions: this.versions(p, model), exports: existsSync(out) ? readdirSyncNames(out) : [] }
  }
  /** The plain or the textured model as a file. */
  file(id: string, version: string, textured = true): string { const p = this.get(id), v = this.version(p, version), t = this.painted(p, version); if (textured && existsSync(t)) return t; const f = this.object(p, v.files['glb']); if (!f) throw new Error(tr('This version no longer exists.')); return f }
  async glb(id: string, version: string, textured: boolean): Promise<Uint8Array> { return readFile(this.file(id, version, textured)) }
  sheet(id: string, version: string): string { const p = this.get(id), f = this.object(p, this.version(p, version).files['sheet']); return f ? this.d.picture(f) : '' }
  async versionDetail(id: string, version: string): Promise<VersionDetail> {
    const p = this.get(id), v = this.version(p, version), rep = this.report(p, v), c = rep.quality?.components ?? {}, paints = await this.paints(p, version)
    const r = await this.hubReport(p, v), findings = r.checks.map((k): ModelFinding => ({ id: k.id, level: k.level, text: k.items.map((i) => `${i.code.replace(/_/g, ' ')}${i.data && typeof i.data !== 'object' ? ` (${String(i.data)})` : ''}`).join(', ') }))
    const air = floating(c); findings.push({ id: 'contact', level: air.length ? 'warning' : 'ok', text: air.map((a) => `${a.name}: ${(a.gap * 100).toFixed(1)} cm`).join(', ') })
    return { findings, picture: this.sheet(id, version), parts: Object.entries(c).map(([name, x]): ModelPart => ({ name, triangles: x.triangles, size: [x.size_m.width, x.size_m.height, x.size_m.depth], openEdges: x.open_edges, ...(paints[name] ? { paint: { material: paints[name].name, meters: paints[name].meters } } : {}) })) }
  }
  private async hubReport(p: ModelProject, v: Stored): Promise<{ ok: boolean; checks: { id: string; level: ModelFinding['level']; items: { level: string; code: string; data: unknown }[] }[] }> {
    const r = await this.call(p, 'quality_report', { model: this.assets(p).find((a) => a.id === v.asset)?.model ?? p.main, version: v.id }, AbortSignal.timeout(60_000)); if (r.isError) throw new Error(r.text)
    return JSON.parse(r.text) as Awaited<ReturnType<Models['hubReport']>>
  }

  // ---- Textures of Material Maker ----
  private async paints(p: ModelProject, version: string): Promise<Painted> { try { return JSON.parse(await readFile(this.painted(p, version).replace(/glb$/, 'json'), 'utf8')) as Painted } catch { return {} } }
  async paint(id: string, version: string, part: string, material: string, meters: number): Promise<void> { await this.paintParts(this.get(id), version, [{ part, material, meters }]) }
  private async paintParts(p: ModelProject, version: string, parts: { part: string; material: string; meters: number }[]): Promise<{ painted: string[]; file: string }> {
    const v = this.version(p, version), plain = this.object(p, v.files['glb']); if (!plain) throw new Error(tr('This version no longer exists.'))
    const all = await this.paints(p, version), list = await this.d.materials.list(), names = partNames(parseGlb(await readFile(plain)))
    for (const x of parts) {
      const hit = names.filter((n) => n === x.part || n.split('/')[0] === x.part || n.split('/')[1] === x.part); if (!hit.length) throw new Error(`There is no part "${x.part}". Parts: ${names.slice(0, 40).join(', ')}`)
      if (!(x.meters >= 0.01 && x.meters <= 100)) throw new Error('meters is the real size of one repetition and must be between 0.01 and 100.')
      const m = x.material ? list.find((y) => y.id === x.material) : null; if (x.material && !m) throw new Error(`There is no material "${x.material}". Create it with material_create first. Available: ${list.slice(0, 30).map((y) => y.id).join(', ') || 'none'}`)
      for (const n of hit) if (m) all[n] = { material: m.id, name: m.name, meters: x.meters }; else delete all[n]
    }
    const file = this.painted(p, version), sets = new Map<string, Maps>()
    await mkdir(dirname(file), { recursive: true })
    if (!Object.keys(all).length) { await rm(file, { force: true }); await rm(file.replace(/glb$/, 'json'), { force: true }); await this.save(p); return { painted: [], file: plain } }
    for (const a of Object.values(all)) if (!sets.has(a.material)) { const m = list.find((y) => y.id === a.material); if (!m?.maps['albedo']) throw new Error(tr('The material "{name}" no longer exists.', { name: a.name })); const read = async (k: string): Promise<Buffer | undefined> => (m.maps[k] ? readFile(m.maps[k]) : undefined), normal = await read('normal'), orm = await read('orm'), emission = await read('emission'); sets.set(a.material, { albedo: (await read('albedo'))!, ...(normal ? { normal } : {}), ...(orm ? { orm } : {}), ...(emission ? { emission } : {}) }) }
    const r = paintGlb(await readFile(plain), Object.entries(all).map(([part, a]) => ({ part, name: a.name, meters: a.meters, maps: sets.get(a.material)! })))
    await writeFile(file, r.glb); await writeFile(file.replace(/glb$/, 'json'), JSON.stringify(all, null, 2)); await this.save(p)
    return { painted: r.painted, file }
  }

  // ---- Export ----
  async export(id: string, version: string, target: ModelTarget): Promise<{ folder: string; files: string[]; notes: string[] }> { return this.exportTo(this.get(id), version, target) }
  private async exportTo(p: ModelProject, version: string, target: ModelTarget): Promise<{ folder: string; files: string[]; notes: string[] }> {
    if (!(target in MODEL_TARGETS)) throw new Error('Unknown target')
    const v = this.version(p, version), model = this.assets(p).find((a) => a.id === v.asset)?.model ?? p.main, r = await this.call(p, 'export_model', { model, profile: target, version, overwrite: true }, AbortSignal.timeout(CALL_MS))
    if (r.isError) throw new Error(r.text)
    const j = JSON.parse(r.text) as { state: string; folder: string; files?: { file: string }[]; report?: { checks?: { id: string; level: string; items: { code: string }[] }[] } }
    if (j.state !== 'exported') throw new Error(tr('The model failed the check and was not exported: {list}', { list: (j.report?.checks ?? []).filter((c) => c.level === 'error').map((c) => `${c.id} (${c.items.map((i) => i.code.replace(/_/g, ' ')).join(', ')})`).join('; ') || j.state }))
    const files = (j.files ?? []).map((f) => f.file), notes: string[] = [], painted = this.painted(p, version)
    if (existsSync(painted)) {
      const main = files.find((f) => /\.glb$/i.test(f) && !/(lod\d*|collision)\.glb$/i.test(f))
      if (main) await copyFile(painted, join(p.folder, main)); else notes.push(tr('The textures of Material Maker are only included in GLB files.'))
    }
    notes.push(...exportNotes(target)); this.d.changed()
    return { folder: resolve(p.folder, j.folder), files, notes }
  }
  /** Exports for the engine of a game project and copies the files there. */
  async toGame(id: string, version: string, game: { folder: string; engine: GameEngine }): Promise<{ folder: string; files: string[]; notes: string[] }> { return this.handOver(this.get(id), version, game) }
  private async handOver(p: ModelProject, version: string, game: { folder: string; engine: GameEngine }): Promise<{ folder: string; files: string[]; notes: string[] }> {
    const target: ModelTarget = game.engine === 'godot' ? 'godot' : game.engine === 'unity' ? 'unity' : game.engine === 'unreal' || game.engine === 'uefn' ? 'unreal' : 'glb'
    const r = await this.exportTo(p, version, target), to = join(game.folder, ...({ godot: ['models'], unity: ['Assets', 'CubixModels'], unreal: ['CubixModels'], uefn: ['CubixModels'], web: ['models'], roblox: ['models'], other: ['models'] } as Record<GameEngine, string[]>)[game.engine], slug(p.name))
    await mkdir(to, { recursive: true }); for (const f of r.files) await copyFile(join(p.folder, f), join(to, basename(f)))
    return { folder: to, files: r.files.map((f) => basename(f)), notes: r.notes }
  }

  // ---- Area ----
  async continue(id: string, text: string, part: string): Promise<void> {
    const p = this.get(id); if (this.d.isRunning(p.chatId)) throw new Error(tr('An answer is already in progress in this chat.'))
    p.finished = false; this.reviewed.delete(p.id); await this.save(p)
    this.d.send(p.chatId, `${text.trim() || tr('Continue')}${part ? `\n\n${tr('This is about the part "{name}". Leave the other parts as they are.', { name: part })}` : ''}`)
  }
  /** Makes an older version the newest one again. Nothing is lost: the present state stays in the history. */
  async restore(id: string, version: string): Promise<void> {
    const p = this.get(id); if (this.d.isRunning(p.chatId)) throw new Error(tr('Stop the current work first.'))
    const v = this.version(p, version), model = this.assets(p).find((a) => a.id === v.asset)?.model ?? p.main, src = this.object(p, v.source); if (!src) throw new Error(tr('This version no longer exists.'))
    for (const i of v.imports ?? []) { const rel = i.path ?? i.file, from = this.object(p, i.sha ?? i.object); if (rel && from) { const to = resolve(p.folder, dirname(model), rel); if (!relative(p.folder, to).startsWith('..')) await copyFile(from, to) } }
    await copyFile(src, join(p.folder, model)); const r = await this.call(p, 'build_model', { model, note: tr('Back to version {n}', { n: v.number }) }, AbortSignal.timeout(CALL_MS)); if (r.isError) throw new Error(r.text)
    const now = this.stored(p, model)[0]; if (now && existsSync(this.painted(p, version)) && now.id !== version) for (const e of ['glb', 'json']) await copyFile(this.painted(p, version).replace(/glb$/, e), this.painted(p, now.id).replace(/glb$/, e))
    await this.save(p)
  }
  folder(id: string): string { return this.get(id).folder }
  /** Removes the project from the list. The folder with the models stays. */
  async remove(id: string): Promise<void> { const p = this.get(id); this.d.stop(p.chatId); await this.hub.remove(id); this.list.delete(id); await this.d.remove(p); await rm(this.dir(p), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); this.d.changed() }
  async close(): Promise<void> { await this.hub.closeAll() }

  // ---- Qwen4 ----
  writes(chatId: string): 'free' | null { return this.forChat(chatId) ? 'free' : null }
  readRoots(): string[] { return [join(this.d.engine, 'guides')] }
  async instructions(chatId: string): Promise<string> {
    const p = this.forChat(chatId); if (!p) return ''
    await this.connect(p)
    const files = (await readdir(p.folder)).filter((f) => /^reference\./i.test(f) || MODEL_FILE.test(f)), ref = files.find((f) => /^reference\./i.test(f)), imported = files.includes('original.rhai'), v = this.versions(p)[0], guides = join(this.d.engine, 'guides')
    return [`You are the 3D artist of Cubix 3D Asset Studio. You model with the engine GeoMeshy: you write a script (.rhai) in the working folder, the engine builds it, and you see real pictures and measurements. Its tools start with ${PREFIX}.

Order of work
1. Plan: break the object into named parts with real sizes in meters. Use update_plan.
2. Look up what you need: ${PREFIX}discover_tools with one or two English words (organic, face, hair, terrain, rig, animation), ${PREFIX}api_reference for exact signatures, ${PREFIX}read_guide. Finished example scripts that you may read and adapt: ${guides}\\examples (list_directory, read_file). Never invent functions.
3. Look up at most six times, then write. Do not work out every coordinate in your thoughts: the picture shows what is wrong. Write the complete script with write_file, for example "robot.rhai". One script for one model; later changes with edit_file in the same file, because Cubix keeps every build as a version.
4. ${PREFIX}build_model with a short note, also for the first try. You get a picture from several sides and a report. Only builds are visible to the user, previews are not.
5. Look at the picture like a strict art director: silhouette, proportions, missing or floating parts, holes, colors. Write down the largest weaknesses, repair them, build again. ${PREFIX}preview_model with "focus" shows one part up close, "views" other sides. At least one round of improvement is required, three to five are normal.
6. Textures: const TEXTURES = #{ "crate/wood": #{ material: "brown-leather", scale: 1.0 } }; with object/material as key uses the 1,188 materials of the engine (${PREFIX}search_materials). For a special surface use material_search and material_create (Material Maker), then model_texture to put it on a part of the finished model.
7. model_finish checks everything and ends the work. Never claim a model is finished before. The user exports the model or hands it to a game project in Cubix.

Rules of the scripts
- Meters, Y up, front +Z, the object stands on y = 0. Rotations in degrees. 1 / 4 is 0: write 1.0 / 4.0.
- Use the asset kit (object, box, lathe, tube, sweep, plate, blob) for things and machines, blob or sdf for living creatures, human(#{...}) for people (read_guide human), scenery and arch for landscapes and buildings. Parts that belong together must overlap by about a centimeter, also feet under legs.
- Posts, legs or battlements around a center: one loop over the angle, then look from the top whether they are spread evenly.
- It is Rhai, not Rust or JavaScript: no ?: operator (write let n = if s < 0 { "left" } else { "right" };), no let mut, no fn inside of fn, a loop with push instead of range.map.
- Materials belong in const MATERIALS with exactly this name.
- views: front, side, back, top, three_quarter, or numbers for yaw and pitch such as "120,10".
- Parameters have no types: fn ring(y, width). Functions see only their parameters and global::NAME for constants, not other variables. Do not use thread, new, use, with, match, case, default, static, shared, spawn, go, var, void, module, exit as names.
- Game assets: below 20,000 triangles unless the user wants more. Detail belongs where the eye looks.
- Import only files of the working folder. Everything you build is made from code: no brands and no characters of others.

Keys of a material: color, metallic, roughness, glow (0 to 1), clear, double_sided, painted.

Example
const TITLE = "Crate";
const MATERIALS = #{ wood: #{ color: 0xb07a4c, roughness: 0.75 }, iron: #{ color: 0x5a6070, metallic: 0.7, roughness: 0.45 }, lamp: #{ color: 0x40a0ff, glow: 0.9 } };
fn build() {
    let o = object("crate");
    o.box([0, 0.5, 0], [1, 1, 1], "wood", #{ bevel: 0.04 });
    for y in [0.12, 0.88] { o.box([0, y, 0], [1.06, 0.1, 1.06], "iron", #{ bevel: 0.02 }); }
    o.finish(#{ ao: 0.7, ground: 0 })
}

Asset kit (x.y means a method):\n${this.api}`,
    ref ? `The user gave a picture: ${ref} in the working folder. Look at it with read_file, then read ${PREFIX}read_guide "character" before you model (it covers everything made from a picture). Declare it with const REFERENCE and compare with ${PREFIX}compare_reference.` : '',
    imported ? `The user gave an existing model. original.rhai holds its geometry as functions part_1, part_2 and so on, written by Cubix; do not read or change that file, it only contains numbers. ${p.main || 'The model file'} puts the parts together. Improve it there with methods of mesh, for example .weld_vertices(0.0001), .fill_small_holes(...), .refine_surface(...), .subdivide(1, true), .decimate_qem(n), .shade_smooth(), .paint(color), or replace a part with a better one. ${PREFIX}api_reference with "repair", "refinement" or "mesh" shows them. Textures of the original are not taken over; give the parts new ones.` : '',
    v ? `Newest version: ${v.number} of ${p.main}, ${v.triangles} triangles, ${v.size.width.toFixed(2)} x ${v.size.height.toFixed(2)} x ${v.size.depth.toFixed(2)} m, check: ${v.state}.` : ''].filter(Boolean).join('\n\n')
  }

  tools(chatId: string): Tool[] {
    const project = this.forChat(chatId); if (!project) return []
    const own = (c: ToolContext): ModelProject => { const p = this.forChat(c.chatId); if (!p) throw new Error('This chat does not belong to a 3D project.'); return p }
    const newest = (p: ModelProject, a: Record<string, unknown>): Stored => { const v = this.stored(p, typeof a['model'] === 'string' && a['model'] ? a['model'].replaceAll('\\', '/') : p.main)[0]; if (!v) throw new Error(`There is no built version yet. Call ${PREFIX}build_model first.`); return v }
    // The engine describes its own tools. Cubix passes them on, so a newer engine brings its new tools along.
    const engine = this.hub.tools().filter((t) => t.serverId === project.id && !this.off(t.tool)).map((t): Tool => ({
      name: `${PREFIX}${t.tool}`, agentOnly: true, description: t.description, parameters: fileOnly(t.schema as Record<string, unknown>),
      run: async (a, c): Promise<ToolResult & { isError?: boolean }> => {
        const p = own(c), args = { ...a }
        if ('source' in args) { delete args['source']; if (typeof args['model'] !== 'string') args['model'] = p.main }
        if (typeof args['model'] === 'string' && isAbsolute(args['model'])) args['model'] = relative(p.folder, args['model']).replaceAll('\\', '/')
        const r = await this.call(p, t.tool, args, c.signal)
        // The engine looks for one word. Two words in one query are two questions.
        const words = typeof args['query'] === 'string' ? args['query'].split(/[\s,]+/).filter((w) => w.length > 2).slice(0, 4) : []
        if (t.tool === 'api_reference' && /^nothing matches/.test(r.text) && words.length > 1) r.text = (await Promise.all(words.map(async (w) => (await this.call(p, t.tool, { ...args, query: w }, c.signal)).text))).join('\n')
        let text = r.text
        if (r.isError) return { text: `Error: ${text}`, see: r.see, isError: true }
        if (t.tool === 'build_model') { const v = newest(p, args), air = floating(this.report(p, v).quality?.components ?? {}); text = `Version ${v.number}.\n${text}${air.length ? `\nThese parts touch nothing and hang in the air: ${air.slice(0, 12).map((x) => `${x.name} (gap ${(x.gap * 100).toFixed(1)} cm)`).join(', ')}. Move them or connect them.` : ''}` }
        if (r.see.length) text += `\nThe picture${r.see.length > 1 ? 's follow' : ' follows'} in the next message. Judge it strictly.`
        if (text.length > SHOWN) { const file = join(p.folder, 'notes', `${t.tool}-${Date.now()}.txt`); await mkdir(dirname(file), { recursive: true }); await writeFile(file, text); text = `${text.slice(0, SHOWN)}\n[${text.length - SHOWN} more characters in ${relative(p.folder, file)}. Ask with a narrower query instead.]` }
        return { text, see: r.see }
      }
    }))
    return [...engine,
      {
        name: 'model_texture', agentOnly: true, description: 'Puts materials from Material Maker (made with material_create) on parts of the newest built version. Keeps the geometry and returns a picture of the textured model.',
        parameters: obj({ model: S('Model file; default: the last built one'), parts: { type: 'array', items: obj({ part: S('Part name, object name, material name or object/material as in the build report'), material: S('Material id'), meters: { type: 'number', description: 'Real size of one repetition of the texture, for example 0.5' } }, ['part', 'material']) } }, ['parts']),
        run: async (a, c) => {
          const p = own(c), v = newest(p, a), parts = (Array.isArray(a['parts']) ? a['parts'] : []) as Record<string, unknown>[]; if (!parts.length) throw new Error('Give at least one part.')
          const r = await this.paintParts(p, v.id, parts.map((x) => ({ part: String(x['part'] ?? ''), material: String(x['material'] ?? ''), meters: Number(x['meters'] ?? 1) })))
          const see = join(this.dir(p), 'seen', `textured-${Date.now()}.png`); await mkdir(dirname(see), { recursive: true }); await writeFile(see, await this.d.render(await readFile(r.file)))
          return { text: `Textured: ${r.painted.join(', ')}. Saved with version ${v.number}; a new build starts without these textures, so texture at the end. The picture follows in the next message.`, see: [see] }
        }
      },
      {
        name: 'model_finish', agentOnly: true, description: 'Checks the newest version and ends the work. Cubix reads the file as a game engine would and decides.',
        parameters: obj({ model: S('Model file; default: the last built one'), weaknesses: { type: 'array', items: { type: 'string' }, description: 'What is still not ideal, honestly and in the language of the user. Empty if nothing.' }, floating_on_purpose: { type: 'array', items: { type: 'string' }, description: 'Parts that are meant to float' } }, ['weaknesses']),
        run: async (a, c) => {
          const p = own(c), v = newest(p, a), model = this.assets(p).find((x) => x.id === v.asset)!.model, names = (x: unknown): string[] => (Array.isArray(x) ? x.map(String).map((y) => y.trim()).filter(Boolean) : []), problems: string[] = []
          const src = this.object(p, v.source); if (!src || !(await readFile(src)).equals(await readFile(join(p.folder, model)))) problems.push(`${model} was changed after the last build. Build it again.`)
          const q = await this.hubReport(p, v); for (const k of q.checks) if (k.level === 'error') problems.push(`${k.id}: ${k.items.map((i) => i.code.replace(/_/g, ' ')).join(', ')}`)
          const meant = names(a['floating_on_purpose']); for (const f of floating(this.report(p, v).quality?.components ?? {})) if (!meant.some((m) => f.name === m || f.name.split('/').includes(m))) problems.push(`The part "${f.name}" hangs in the air (gap ${(f.gap * 100).toFixed(1)} cm).`)
          const sheet = this.object(p, v.files['sheet']), see = sheet ? [join(this.dir(p), 'seen', `${v.id}.png`)] : []; if (sheet) { await mkdir(dirname(see[0]!), { recursive: true }); await copyFile(sheet, see[0]!) }
          if (problems.length) return { see, text: `Not finished:\n${problems.map((x) => `- ${x}`).join('\n')}\nRepair this, build and call model_finish again.` }
          if (v.number < 2 && !this.reviewed.has(p.id)) { this.reviewed.set(p.id, v.id); return { see, text: 'The file is technically fine, but it is the first version and nothing was improved yet. Look at the picture in the next message. Name the three largest differences to what the user asked for (silhouette, proportions, missing details, materials), repair them in the script, build again and call model_finish.' } }
          p.finished = true; p.open = names(a['weaknesses']); await this.save(p)
          return { text: `Finished: version ${v.number}, ${v.triangles} triangles, all checks passed. Tell the user briefly what was made, its size, and what is not ideal. They see the model in Cubix and can export it there.` }
        }
      }
    ]
  }
  /** For every agent chat: takes a finished model into the game project of the chat. */
  async bring(name: string, game: { folder: string; engine: GameEngine }): Promise<{ folder: string; files: string[]; notes: string[] }> {
    const p = [...this.list.values()].find((x) => x.name.toLowerCase() === name.toLowerCase() || x.id === name); if (!p) throw new Error(`There is no 3D project "${name}". Available: ${[...this.list.values()].map((x) => x.name).join(', ') || 'none'}`)
    const v = this.stored(p)[0]; if (!v) throw new Error('This project has no built model yet.')
    return this.handOver(p, v.id, game)
  }
}
const readdirSyncNames = (dir: string): string[] => readdirSync(dir)
const readdirSyncJson = <T,>(dir: string): T[] => readdirSyncNames(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as T)
/** For every other agent chat: order a model and take a finished one into the game project. */
export function modelRequests(m: Models, engine: (folder: string) => Promise<GameEngine>): Tool[] {
  return [
    { name: 'model_order', agentOnly: true, description: 'Starts a new 3D model (prop, vehicle, creature, character, building, landscape) in the Cubix 3D Asset Studio. It is made in its own chat after this answer, so continue with other work and tell the user. Take it into the project later with model_to_project.', parameters: obj({ goal: S('Complete description: object, style, parts, colors, real size, triangle budget') }, ['goal']),
      consent: async (a) => ({ level: 'write', title: tr('Start a 3D model'), detail: String(a['goal'] ?? '') }),
      run: async (a) => { const p = await m.create({ goal: String(a['goal'] ?? ''), source: '', reference: '' }); return { text: `Started as "${p.name}". It is not finished yet. The user follows it in Game Studio > 3D Asset Studio.` } } },
    { name: 'model_to_project', agentOnly: true, description: 'Exports a finished model of the 3D Asset Studio for the game engine and copies it into the project in the working folder. Without a name it lists the models.', parameters: obj({ name: S('Name of the 3D project') }, []),
      consent: async (a, c) => (a['name'] ? { level: 'write', title: tr('Copy 3D model to the project'), detail: `${String(a['name'])} > ${c.workspace}` } : { level: 'none' }),
      run: async (a, c) => {
        if (!a['name']) { const l = m.info().projects; return { text: l.map((p) => `- ${p.name}: ${p.running ? 'in progress' : p.finished ? 'finished' : p.versions ? 'not finished' : 'nothing built'}, ${p.versions} versions`).join('\n') || 'There are no 3D models yet. Use model_order.' } }
        const r = await m.bring(String(a['name']), { folder: c.workspace, engine: await engine(c.workspace) }); return { text: `Copied to ${r.folder}:\n${r.files.join('\n')}\n${r.notes.join('\n')}` }
      } }
  ]
}
/** What the engines really take over, so that nobody expects more. */
function exportNotes(t: ModelTarget): string[] {
  return t === 'unity' ? [tr('Unity needs the free package "glTFast" to open GLB files. LODs and collision are separate files.')]
    : t === 'unreal' ? [tr('Drag the GLB file into the Content Browser. Unreal Engine takes over geometry, materials, skeleton and animations; in UEFN check the materials after the import, because it accepts fewer material functions. LODs and collision are separate files.')]
    : t === 'godot' ? [tr('Godot opens the GLB file directly, including the collision shape if the model has one.')]
    : t === 'obj' ? [tr('OBJ holds geometry and plain colors, but no skeleton, animation or texture.')]
    : t === 'stl' ? [tr('STL holds only the geometry, for example for 3D printing.')] : []
}
