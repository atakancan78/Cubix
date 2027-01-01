import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tr } from '../../shared/i18n.ts'
import { MATERIAL_TARGETS, type MaterialDetail, type MaterialInfo, type MaterialParam, type MaterialTarget } from '../../shared/studio.ts'

type Json = Record<string, unknown>
interface PtexNode extends Json { name: string; type: string; parameters: Json; node_position: { x: number; y: number } }
interface Connection { from: string; from_port: number; to: string; to_port: number }
export interface Ptex extends Json { nodes: PtexNode[]; connections: Connection[] }
interface Param { name: string; label: string; type: string; default: unknown; min?: number; max?: number; step?: number; options?: string[] }
interface NodeDef { type: string; label: string; description: string; inputs: string[]; outputs: string[]; params: Param[] }
export interface GraphInput {
  nodes: { id: string; type: string; params?: Json }[]
  connections: { from: string; from_port?: number; to: string; to_port: number | string }[]
}
/** Material Maker's own files sometimes contain trailing commas. */
const parse = (s: string): Json => { try { return JSON.parse(s) as Json } catch { return JSON.parse(s.replace(/,(\s*[}\]])/g, '$1')) as Json } }
const EDITABLE = new Set(['float', 'enum', 'boolean', 'color', 'gradient', 'size'])
const MATERIAL_INPUTS = ['albedo', 'metallic', 'roughness', 'emission', 'normal', 'ambient_occlusion', 'depth', 'opacity', 'subsurface_scattering']
const byte = (n: number): string => Math.round(Math.min(1, Math.max(0, n)) * 255).toString(16).padStart(2, '0')
export function parseColor(v: unknown): { r: number; g: number; b: number; a: number } {
  if (typeof v === 'object' && v !== null && 'r' in v) { const c = v as Record<string, unknown>; return { r: Number(c['r']), g: Number(c['g']), b: Number(c['b']), a: Number(c['a'] ?? 1) } }
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(String(v))
  if (!m) throw new Error(`"${String(v)}" is not a color. Use "#rrggbb".`)
  const n = parseInt(m[1]!, 16)
  return { r: (n >> 16) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a: m[2] ? parseInt(m[2], 16) / 255 : 1 }
}
const hex = (v: unknown): string => { const c = parseColor(v); return `#${byte(c.r)}${byte(c.g)}${byte(c.b)}` }

/** Material Maker writes ports and parameters that can occur several times with "#". In a graph they are numbered: amount#, amount1, amount2. */
export function numbered(items: Json[], size: number): Json[] {
  const first = items.findIndex((p) => String(p['name']).includes('#')); if (first < 0) return items
  let end = first; while (end < items.length && String(items[end]!['name']).includes('#')) end++
  const fill = (p: Json, n: number): Json => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === 'string' && ['name', 'label', 'shortdesc'].includes(k) ? v.replaceAll('#', String(n)) : v]))
  return [...items.slice(0, first), ...Array.from({ length: size }, (_, i) => items.slice(first, end).map((p) => fill(p, i + 1))).flat(), ...items.slice(end)]
}

function convert(p: Param, v: unknown, where: string): unknown {
  const fail = (m: string): never => { throw new Error(`${where}, parameter "${p.name}": ${m}`) }
  switch (p.type) {
    case 'float': case 'size': { const n = Number(v); if (!Number.isFinite(n)) fail('needs a number'); return p.type === 'size' ? Math.round(Math.min(p.max ?? 12, Math.max(p.min ?? 0, n))) : n }
    case 'boolean': return v === true || v === 'true' || v === 1
    case 'enum': { const i = typeof v === 'number' ? v : p.options!.findIndex((o) => o.toLowerCase() === String(v).toLowerCase()); if (!Number.isInteger(i) || i < 0 || i >= p.options!.length) fail(`must be one of ${p.options!.join(', ')}`); return i }
    case 'color': return { ...parseColor(v), type: 'Color' }
    case 'gradient': {
      if (!Array.isArray(v) || v.length < 1) fail('needs a list like [[0,"#000000"],[1,"#ffffff"]]')
      return { type: 'Gradient', interpolation: 1, points: (v as unknown[]).map((x) => { const [pos, c] = Array.isArray(x) ? x : [(x as Json)['pos'], x]; return { pos: Math.min(1, Math.max(0, Number(pos))), ...parseColor(c) } }).sort((a, b) => a.pos - b.pos) }
    }
    default: return fail(`has the type ${p.type}, which can only be edited in Material Maker`)
  }
}

export interface MaterialsDeps {
  /** Folder of the installed Material Maker, null when it is missing. */
  program: () => Promise<string | null>
  library: string
  helper: string
  exclusive: <T>(fn: () => Promise<T>) => Promise<T>
  changed: () => void
}
export class Materials {
  private readonly d: MaterialsDeps
  private defs: Map<string, NodeDef> | null = null
  private readonly editors = new Map<string, ChildProcess>()
  constructor(d: MaterialsDeps) { this.d = d }
  get library(): string { return this.d.library }

  private async program(): Promise<string> {
    const root = await this.d.program()
    const exe = root && (await readdir(root, { recursive: true })).find((f) => /material_maker\.exe$/i.test(f))
    if (!exe) throw new Error(tr('Material Maker is not installed. You can install it under Settings → Models.'))
    return join(root, exe)
  }
  /** Material Maker 1.8 crashes on command line exports without this start-up wait. Its own files stay unchanged. */
  private async prepare(): Promise<string> {
    const exe = await this.program(), dir = dirname(exe), script = join(dir, 'cubix_wait.gd'), cfg = join(dir, 'override.cfg')
    const text = `[autoload]\n\ncubix_wait="*${script.replace(/\\/g, '/')}"\n`
    if ((await readFile(cfg, 'utf8').catch(() => '')) !== text) { await copyFile(this.d.helper, script); await writeFile(cfg, text) }
    return exe
  }

  /** All node types of the installed Material Maker with their ports and parameters. */
  async nodes(): Promise<Map<string, NodeDef>> {
    if (this.defs) return this.defs
    const dir = join(dirname(await this.program()), 'nodes'), out = new Map<string, NodeDef>()
    for (const f of (await readdir(dir)).filter((n) => n.endsWith('.mmg'))) {
      let j: Json
      try { j = parse(await readFile(join(dir, f), 'utf8')) } catch { continue }
      const type = f.slice(0, -4), sm = j['shader_model'] as Json | undefined, size = Math.max(1, Number(j['generic_size']) || 1), list = (v: unknown): Json[] => (Array.isArray(v) ? numbered(v as Json[], size) : [])
      const port = (p: Json, i: number): string => String(p['shortdesc'] || p['name'] || `port${i}`)
      if (sm) {
        out.set(type, { type, label: String(sm['name'] ?? type), description: String(sm['longdesc'] ?? sm['shortdesc'] ?? ''), inputs: type === 'material' ? MATERIAL_INPUTS : list(sm['inputs']).map(port), outputs: list(sm['outputs']).map(port), params: list(sm['parameters']).map((p) => ({
          name: String(p['name']), label: String(p['shortdesc'] || p['label'] || p['name']).replace(/^\d+:/, ''), type: String(p['type']), default: (j['parameters'] as Json | undefined)?.[String(p['name'])] ?? p['default'],
          ...(p['type'] === 'float' ? { min: Number(p['min']), max: Number(p['max']), step: Number(p['step']) } : {}), ...(p['type'] === 'size' ? { min: Number(p['first']), max: Number(p['last']) } : {}),
          ...(p['type'] === 'enum' ? { options: list(p['values']).map((x) => String(x['name'])) } : {})
        })) })
      } else if (Array.isArray(j['nodes'])) {
        const inner = list(j['nodes']), ports = (n: string): string[] => list(inner.find((x) => x['name'] === n)?.['ports']).map(port)
        out.set(type, { type, label: String(j['label'] ?? type), description: String(j['longdesc'] ?? j['shortdesc'] ?? ''), inputs: ports('gen_inputs'), outputs: ports('gen_outputs'), params: remoteParams(j as unknown as PtexNode) })
      }
    }
    return (this.defs = out)
  }

  async templates(): Promise<{ name: string; file: string }[]> {
    // Templates of Cubix come first, then the examples of Material Maker.
    const dirs = [join(dirname(this.d.helper), 'templates'), join(dirname(await this.program()), 'examples')]
    return (await Promise.all(dirs.map(async (dir) => (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.ptex')).map((f) => ({ name: f.slice(0, -5), file: join(dir, f) }))))).flat()
  }

  async search(query: string): Promise<string> {
    const q = (query.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []), defs = [...(await this.nodes()).values()]
    const score = (t: string): number => q.reduce((n, w) => n + (t.toLowerCase().includes(w) ? 1 : 0), 0)
    const hits = defs.map((d) => ({ d, n: score(`${d.type} ${d.label}`) * 3 + score(d.description) })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 10)
    const show = (d: NodeDef): string => `- ${d.type}: ${d.label}. ${d.description.slice(0, 140)}\n  inputs: ${d.inputs.map((x, i) => `${i}=${x}`).join(', ') || 'none'} | outputs: ${d.outputs.map((x, i) => `${i}=${x}`).join(', ') || 'none'}\n  params: ${d.params.filter((p) => EDITABLE.has(p.type)).slice(0, 14).map((p) => `${p.name}${p.label.toLowerCase() === p.name ? '' : ` "${p.label}"`} ${p.type}${p.min !== undefined ? ` ${p.min}..${p.max}` : ''}${p.options ? ` [${p.options.slice(0, 16).join('|')}]` : ''}`).join('; ') || 'none'}`
    return `Templates (complete materials, a good start for stone floors: stone_floor, cobblestone): ${(await this.templates()).map((t) => t.name).join(', ')}\n\nNodes for "${query}":\n${hits.map((h) => show(h.d)).join('\n') || 'none'}\n\nEvery graph ends in the node "material". Its inputs: ${MATERIAL_INPUTS.map((x, i) => `${i}=${x}`).join(', ')}.\nNoise: keep "folds" at 0 for stone, soil and moss; higher values draw rings. blend2 mixes its layer over the background where the mask is white. Look at the albedo picture with read_file before you hand the material over.\nUseful basics: perlin, fbm2, voronoi-like patterns, bricks3, colorize (gray to color through "gradient"), blend2, normal_map2, invert, uniform_greyscale, uniform.`
  }

  /** Turns the simple graph Qwen4 writes into a Material Maker project and reports every mistake at once. */
  async build(g: GraphInput): Promise<Ptex> {
    const defs = await this.nodes(), errors: string[] = [], byId = new Map<string, NodeDef>()
    const attempt = (fn: () => void): void => { try { fn() } catch (e) { errors.push((e as Error).message) } }
    const nodes: PtexNode[] = []
    const list = [...(Array.isArray(g.nodes) ? g.nodes : [])]
    if (!list.some((n) => n.type === 'material')) list.push({ id: 'Material', type: 'material' })
    const rename = new Map<string, string>()
    list.forEach((n, i) => {
      const def = defs.get(n.type)
      if (!def) { errors.push(`Node "${n.id}": the type "${n.type}" does not exist. Use material_search.`); return }
      const id = n.type === 'material' ? 'Material' : String(n.id).replace(/\W+/g, '_') || `node_${i}`
      if (byId.has(id)) { errors.push(`The node id "${n.id}" is used twice.`); return }
      rename.set(String(n.id), id); byId.set(id, def)
      const parameters: Json = Object.fromEntries(def.params.map((p) => [p.name, p.default]))
      for (const [k, v] of Object.entries(n.params ?? {})) attempt(() => {
        const p = def.params.find((x) => x.name === k) ?? def.params.find((x) => x.label.toLowerCase() === k.toLowerCase()) ?? def.params.find((x) => x.name === `${k.replace(/#$/, '')}1`)
        if (!p) throw new Error(`Node "${n.id}" (${n.type}) has no parameter "${k}". Available: ${def.params.map((x) => x.name).join(', ') || 'none'}`)
        parameters[p.name] = convert(p, v, `Node "${n.id}"`)
      })
      nodes.push({ name: id, type: n.type, node_position: { x: (i % 5) * 320 - 1000, y: Math.floor(i / 5) * 300 }, parameters, seed_int: 0 })
    })
    const connections: Connection[] = []
    for (const c of Array.isArray(g.connections) ? g.connections : []) attempt(() => {
      const from = rename.get(String(c.from)), to = rename.get(String(c.to)) ?? (/^material$/i.test(String(c.to)) ? 'Material' : undefined)
      if (!from || !to) throw new Error(`Connection ${c.from} → ${c.to}: unknown node.`)
      const inputs = byId.get(to)!.inputs, port = typeof c.to_port === 'number' ? c.to_port : /^\d+$/.test(c.to_port) ? Number(c.to_port) : inputs.findIndex((x) => x.toLowerCase().startsWith(String(c.to_port).toLowerCase()))
      if (port < 0 || port >= inputs.length) throw new Error(`Connection ${c.from} → ${c.to}: input "${c.to_port}" does not exist. Available: ${inputs.map((x, i) => `${i}=${x}`).join(', ')}`)
      const fp = Number(c.from_port ?? 0)
      if (!(fp >= 0 && fp < byId.get(from)!.outputs.length)) throw new Error(`Connection ${c.from} → ${c.to}: "${c.from}" has only ${byId.get(from)!.outputs.length} outputs.`)
      if (connections.some((x) => x.to === to && x.to_port === port)) throw new Error(`Input ${port} of "${c.to}" is connected twice.`)
      connections.push({ from, from_port: fp, to, to_port: port })
    })
    const visit = (n: string, path: string[]): void => { if (path.includes(n)) throw new Error(`The connections form a loop: ${[...path, n].join(' → ')}`); for (const c of connections) if (c.from === n) visit(c.to, [...path, n]) }
    for (const n of byId.keys()) if (!errors.length) attempt(() => visit(n, []))
    if (!connections.some((c) => c.to === 'Material' && c.to_port === 0)) errors.push('Nothing is connected to input 0 (albedo) of the material.')
    if (errors.length) throw new Error(errors.slice(0, 12).join('\n'))
    // tones_map and math leave the range 0..1. As a mask that turns colors into neon, so a plain black to white gradient limits them.
    for (const c of [...connections]) if (/^(tones_map|math)$/.test(byId.get(c.from)!.type) && /mask|opacity/i.test(byId.get(c.to)!.inputs[c.to_port] ?? '') && defs.has('colorize')) {
      const name = `${c.from}_limit_${connections.length}`, at = nodes.find((n) => n.name === c.to)!.node_position
      nodes.push({ name, type: 'colorize', node_position: { x: at.x - 160, y: at.y + 140 }, parameters: { gradient: { type: 'Gradient', interpolation: 1, points: [{ pos: 0, r: 0, g: 0, b: 0, a: 1 }, { pos: 1, r: 1, g: 1, b: 1, a: 1 }] } }, seed_int: 0 })
      connections.push({ from: c.from, from_port: c.from_port, to: name, to_port: 0 }); c.from = name; c.from_port = 0
    }
    return { name: 'graph', type: 'graph', label: 'Graph', node_position: { x: 0, y: 0 }, parameters: {}, nodes, connections }
  }

  // ---- Library: one folder per material below Documents\Cubix\Materials ----
  private dir(id: string): string { if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(id)) throw new Error(tr('Not found')); return join(this.d.library, id) }
  file(id: string): string { return join(this.dir(id), 'material.ptex') }
  private async read(id: string): Promise<Ptex> { return parse(await readFile(this.file(id), 'utf8')) as Ptex }

  async info(id: string): Promise<MaterialInfo> {
    const dir = this.dir(id), p = await this.read(id), meta = parse(await readFile(join(dir, 'info.json'), 'utf8').catch(() => '{}'))
    const maps: Record<string, string> = {}
    for (const f of await readdir(join(dir, 'preview')).catch(() => [] as string[])) { const m = /_([a-z]+)\.png$/.exec(f); if (m) maps[m[1]!] = join(dir, 'preview', f) }
    const exports = (Object.keys(MATERIAL_TARGETS) as MaterialTarget[]).filter((t) => existsSync(join(dir, 'exports', t)))
    return { id, name: String(meta['name'] ?? id), createdAt: Number(meta['createdAt'] ?? (await stat(this.file(id))).mtimeMs), nodes: p.nodes.length, maps, exports }
  }
  async list(): Promise<MaterialInfo[]> {
    const ids = (await readdir(this.d.library).catch(() => [] as string[])).filter((n) => /^[a-z0-9][a-z0-9-]*$/.test(n) && existsSync(this.file(n)))
    return (await Promise.all(ids.map((i) => this.info(i).catch(() => null)))).filter((x): x is MaterialInfo => x !== null).sort((a, b) => b.createdAt - a.createdAt)
  }
  async detail(id: string): Promise<MaterialDetail> {
    const p = await this.read(id), defs = await this.nodes()
    const params = p.nodes.flatMap((n) => paramsOf(n, defs).filter((x) => EDITABLE.has(x.type)).map((x): MaterialParam => {
      const v = n.parameters?.[x.name] ?? x.default
      return { node: n.name, name: x.name, label: x.label, type: x.type as MaterialParam['type'], ...(x.min !== undefined ? { min: x.min } : {}), ...(x.max !== undefined ? { max: x.max } : {}), ...(x.step ? { step: x.step } : {}), ...(x.options ? { options: x.options } : {}),
        value: x.type === 'color' ? hex(v) : x.type === 'gradient' ? ((v as Json)['points'] as Json[]).map((q) => [q['pos'], hex(q)]) : v }
    }))
    return { ...(await this.info(id)), params }
  }

  async create(name: string, source: Ptex | { template: string }): Promise<MaterialInfo> {
    let ptex: Ptex
    if ('template' in source) {
      const t = (await this.templates()).find((x) => x.name === source.template)
      if (!t) throw new Error(`There is no template named "${String(source.template)}".`)
      ptex = parse(await readFile(t.file, 'utf8')) as Ptex
    } else ptex = source as Ptex
    const base = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'material'
    let id = base
    for (let i = 2; existsSync(join(this.d.library, id)); i++) id = `${base}-${i}`
    await mkdir(this.dir(id), { recursive: true })
    await writeFile(this.file(id), JSON.stringify(ptex))
    await writeFile(join(this.dir(id), 'info.json'), JSON.stringify({ name, createdAt: Date.now() }))
    try { await this.preview(id) } catch (e) { await rm(this.dir(id), { recursive: true, force: true }); throw e }
    return this.info(id)
  }
  async setParams(id: string, changes: { node: string; name: string; value: unknown }[]): Promise<MaterialInfo> {
    const p = await this.read(id), defs = await this.nodes()
    for (const c of changes) {
      const n = p.nodes.find((x) => x.name === c.node)
      const def = n && paramsOf(n, defs).find((x) => x.name === c.name)
      if (!n || !def) throw new Error(`"${c.node}.${c.name}" does not exist in this material.`)
      n.parameters = { ...n.parameters, [c.name]: convert(def, c.value, `Node "${c.node}"`) }
    }
    await writeFile(this.file(id), JSON.stringify(p))
    await this.preview(id)
    return this.info(id)
  }
  async remove(id: string): Promise<void> { this.editors.get(id)?.kill(); await rm(this.dir(id), { recursive: true, force: true }); this.d.changed() }

  private async preview(id: string): Promise<void> { await this.run(this.file(id), 'godot', 512, join(this.dir(id), 'preview'), 'preview'); this.d.changed() }

  /** Exports with Material Maker itself. Without a target folder the files go to the library. */
  async export(id: string, target: MaterialTarget, size: number, folder?: string): Promise<{ folder: string; files: string[] }> {
    if (!(target in MATERIAL_TARGETS)) throw new Error(`Unknown target. Available: ${Object.keys(MATERIAL_TARGETS).join(', ')}`)
    const out = folder ?? join(this.dir(id), 'exports', target), px = [256, 512, 1024, 2048, 4096].includes(size) ? size : 2048
    const files = await this.run(this.file(id), target, px, out, `M_${id.replace(/-/g, '_')}`)
    this.d.changed()
    return { folder: out, files }
  }

  private async run(file: string, target: MaterialTarget, size: number, out: string, name: string): Promise<string[]> {
    const exe = await this.prepare(), started = Date.now() - 20
    await mkdir(out, { recursive: true })
    const log = await this.d.exclusive(() => new Promise<string>((res, rej) => {
      const p = spawn(exe, ['--export-material', '--target', MATERIAL_TARGETS[target], '--size', String(size), '--output-dir', out.replace(/\\/g, '/'), '--output-file', name, file.replace(/\\/g, '/'), '--position', '-32000,-32000'], { cwd: dirname(exe), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let text = ''
      const add = (d: Buffer): void => { text = (text + d.toString()).slice(-20_000) }
      p.stdout.on('data', add); p.stderr.on('data', add)
      const timer = setTimeout(() => { p.kill(); rej(new Error(tr('Material Maker did not finish in time.'))) }, 180_000)
      p.once('error', (e) => { clearTimeout(timer); rej(e) }); p.once('close', () => { clearTimeout(timer); res(text) })
    }))
    const files: string[] = []
    for (const f of await readdir(out)) if (f.startsWith(name) && (await stat(join(out, f))).mtimeMs >= started) files.push(f)
    // the exit code is not reliable, the files are
    if (!files.some((f) => f.endsWith('.png'))) throw new Error(`${tr('Material Maker did not create any textures.')}\n${log.split('\n').filter((l) => /error/i.test(l) && !/leaked|static string|in use at exit/.test(l)).slice(0, 5).join('\n')}`)
    return files
  }

  /** Opens a material, or a 3D model for texture painting, in Material Maker's own window. */
  async open(what: { id: string } | { model: string } | null): Promise<void> {
    const exe = await this.prepare(), key = what && 'id' in what ? what.id : ''
    if (key && this.editors.has(key)) throw new Error(tr('This material is already open in Material Maker.'))
    const file = what === null ? [] : [('id' in what ? this.file(what.id) : what.model).replace(/\\/g, '/')]
    const p = spawn(exe, ['--no-splash', ...file], { cwd: dirname(exe), stdio: 'ignore' })
    await new Promise<void>((res, rej) => { p.once('spawn', res); p.once('error', rej) })
    if (key) {
      const before = (await stat(this.file(key))).mtimeMs
      this.editors.set(key, p)
      p.once('close', () => { this.editors.delete(key); void stat(this.file(key)).then((s) => (s.mtimeMs !== before ? this.preview(key) : undefined)).catch(() => {}) })
    }
  }
  /** The color map, so that the model sees what it made. */
  look(m: MaterialInfo): string[] { const f = m.maps['albedo']; return f && existsSync(f) ? [f] : [] }
  describe(m: MaterialInfo): string { return `${m.name} (id ${m.id}): ${Object.keys(m.maps).join(', ')} at ${dirname(Object.values(m.maps)[0] ?? this.dir(m.id))}; ${m.nodes} nodes` }
}
/** Parameters of a node inside a project. Nested graphs carry their own parameter list. */
function paramsOf(n: PtexNode, defs: Map<string, NodeDef>): Param[] { return n.type === 'graph' || Array.isArray(n['nodes']) ? remoteParams(n) : defs.get(n.type)?.params ?? [] }
function remoteParams(n: PtexNode): Param[] {
  const w = (n['nodes'] as Json[] | undefined)?.find((x) => x['name'] === 'gen_parameters')?.['widgets']
  return (Array.isArray(w) ? w as Json[] : []).filter((x) => x['type'] === 'named_parameter').map((x) => ({ name: String(x['name']), label: String(x['shortdesc'] || x['label'] || x['name']), type: 'float', default: n.parameters?.[String(x['name'])] ?? x['default'], min: Number(x['min']), max: Number(x['max']), step: Number(x['step']) }))
}
