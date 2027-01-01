/** Reads and changes GLB files and turns foreign models into scripts for the 3D engine. */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = Record<string, any>
export interface Glb { json: Json; bin: Buffer }
const SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }, WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }
const pad = (n: number): number => (4 - (n % 4)) % 4

export function parseGlb(b: Buffer): Glb {
  if (b.length < 20 || b.toString('latin1', 0, 4) !== 'glTF' || b.readUInt32LE(4) !== 2) throw new Error('This is not a GLB file (glTF 2.0).')
  let json: Json | null = null, bin = Buffer.alloc(0)
  for (let at = 12; at + 8 <= b.length;) { const n = b.readUInt32LE(at), type = b.readUInt32LE(at + 4), data = b.subarray(at + 8, at + 8 + n); if (data.length < n) throw new Error('The GLB file is incomplete.'); if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8')) as Json; else if (type === 0x004e4942) bin = Buffer.from(data); at += 8 + n }
  if (!json) throw new Error('The GLB file has no content.')
  return { json, bin }
}
export function packGlb({ json, bin }: Glb): Buffer {
  json['buffers'] = [{ byteLength: bin.length + pad(bin.length) }]
  const j = Buffer.from(JSON.stringify(json)), a = Buffer.concat([j, Buffer.alloc(pad(j.length), 0x20)]), c = Buffer.concat([bin, Buffer.alloc(pad(bin.length))]), head = Buffer.alloc(20), mid = Buffer.alloc(8)
  head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + a.length + c.length, 8); head.writeUInt32LE(a.length, 12); head.writeUInt32LE(0x4e4f534a, 16); mid.writeUInt32LE(c.length, 0); mid.writeUInt32LE(0x004e4942, 4)
  return Buffer.concat([head, a, mid, c])
}
/** Elements of an accessor as raw bytes, without gaps. */
function raw(g: Glb, index: number): { a: Json; step: number; data: Buffer } {
  const a = g.json['accessors']?.[index]; if (!a) throw new Error('The GLB file is damaged: a data block is missing.')
  const step = SIZE[a['componentType'] as number]! * WIDTH[a['type'] as string]!, n = a['count'] as number
  if (a['sparse']) throw new Error('This GLB uses sparse data, which is not supported.')
  if (a['bufferView'] === undefined) return { a, step, data: Buffer.alloc(step * n) }
  const v = g.json['bufferViews'][a['bufferView']] as Json, from = (v['byteOffset'] ?? 0) + (a['byteOffset'] ?? 0), stride = v['byteStride'] ?? step
  if (from + stride * (n - 1) + step > g.bin.length) throw new Error('The GLB file is damaged: data is missing.')
  if (stride === step) return { a, step, data: g.bin.subarray(from, from + step * n) }
  const data = Buffer.alloc(step * n); for (let i = 0; i < n; i++) g.bin.copy(data, i * step, from + i * stride, from + i * stride + step)
  return { a, step, data }
}
function numbers(g: Glb, index: number): Float64Array {
  const { a, data } = raw(g, index), t = a['componentType'] as number, n = (a['count'] as number) * WIDTH[a['type'] as string]!, out = new Float64Array(n), s = SIZE[t]!
  const max = a['normalized'] ? ({ 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 } as Record<number, number>)[t] ?? 1 : 1
  for (let i = 0; i < n; i++) out[i] = (t === 5126 ? data.readFloatLE(i * s) : t === 5125 ? data.readUInt32LE(i * s) : t === 5123 ? data.readUInt16LE(i * s) : t === 5122 ? data.readInt16LE(i * s) : t === 5121 ? data.readUInt8(i) : data.readInt8(i)) / max
  return out
}
function add(g: Glb, data: Buffer, target?: number): number {
  const gap = pad(g.bin.length); g.bin = Buffer.concat([g.bin, Buffer.alloc(gap), data]); const views = (g.json['bufferViews'] ??= []) as Json[]
  return views.push({ buffer: 0, byteOffset: g.bin.length - data.length, byteLength: data.length, ...(target ? { target } : {}) }) - 1
}
const accessor = (g: Glb, a: Json): number => ((g.json['accessors'] ??= []) as Json[]).push(a) - 1

/** Names that can carry a material: "object/material", the object or part, or the material. */
export function partNames(g: Glb): string[] {
  const out = new Set<string>()
  for (const n of (g.json['nodes'] ?? []) as Json[]) if (n['mesh'] !== undefined) for (const p of g.json['meshes'][n['mesh']]['primitives'] as Json[]) { const m = g.json['materials']?.[p['material']]?.['name'] as string | undefined; out.add(m ? `${n['name'] ?? ''}/${m}` : String(n['name'] ?? '')) }
  return [...out].filter(Boolean)
}
export interface Maps { albedo: Buffer; normal?: Buffer; orm?: Buffer; emission?: Buffer }
export interface Paint { part: string; name: string; maps: Maps; /** Real size of one repetition of the texture. */ meters: number }

/** Puts texture sets on parts of a model. Coordinates are projected from the side each triangle faces, so every part gets the same scale. */
export function paintGlb(file: Buffer, paints: Paint[]): { glb: Buffer; painted: string[] } {
  const g = parseGlb(file), painted = new Set<string>(), made = new Map<Paint, number>()
  const image = (b: Buffer, name: string): number => { const images = (g.json['images'] ??= []) as Json[], textures = (g.json['textures'] ??= []) as Json[]; const samplers = (g.json['samplers'] ??= []) as Json[]; let s = samplers.findIndex((x) => x['name'] === 'cubix'); if (s < 0) s = samplers.push({ name: 'cubix', magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }) - 1; return textures.push({ sampler: s, source: images.push({ name, mimeType: 'image/png', bufferView: add(g, b) }) - 1 }) - 1 }
  const material = (p: Paint): number => {
    let i = made.get(p); if (i !== undefined) return i
    const orm = p.maps.orm ? image(p.maps.orm, `${p.name}_orm`) : undefined
    i = ((g.json['materials'] ??= []) as Json[]).push({ name: p.name, doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: image(p.maps.albedo, `${p.name}_albedo`) }, ...(orm === undefined ? { metallicFactor: 0, roughnessFactor: 0.8 } : { metallicRoughnessTexture: { index: orm } }) }, ...(p.maps.normal ? { normalTexture: { index: image(p.maps.normal, `${p.name}_normal`) } } : {}), ...(orm === undefined ? {} : { occlusionTexture: { index: orm } }), ...(p.maps.emission ? { emissiveTexture: { index: image(p.maps.emission, `${p.name}_emission`) }, emissiveFactor: [1, 1, 1] } : {}) }) - 1
    made.set(p, i); return i
  }
  const done = new Set<Json>()
  for (const n of (g.json['nodes'] ?? []) as Json[]) {
    if (n['mesh'] === undefined) continue
    for (const prim of g.json['meshes'][n['mesh']]['primitives'] as Json[]) {
      if (done.has(prim) || (prim['mode'] ?? 4) !== 4) continue
      const mat = (g.json['materials']?.[prim['material']]?.['name'] ?? '') as string, node = String(n['name'] ?? ''), names = [`${node}/${mat}`, node, mat]
      const p = names.map((x) => paints.find((q) => q.part === x)).find(Boolean); if (!p) continue
      done.add(prim); project(g, prim, p.meters); prim['material'] = material(p); painted.add(mat ? names[0]! : node)
    }
  }
  return { glb: packGlb(compact(g)), painted: [...painted] }
}
/** Splits the corners of every triangle, projects the texture and joins equal corners again. */
function project(g: Glb, prim: Json, meters: number): void {
  const at = prim['attributes'] as Record<string, number>, index = prim['indices'] === undefined ? null : numbers(g, prim['indices'])
  delete at['COLOR_0']; delete at['TEXCOORD_0']; delete at['TEXCOORD_1']; delete at['TANGENT']
  const pos = numbers(g, at['POSITION']!), names = Object.keys(at), parts = names.map((k) => raw(g, at[k]!)), corners = index?.length ?? pos.length / 3
  const keep: Buffer[][] = names.map(() => []), uv: number[] = [], out = new Uint32Array(corners), known = new Map<string, number>(), c = new Float32Array(2)
  for (let t = 0; t + 2 < corners; t += 3) {
    const v = [0, 1, 2].map((k) => index?.[t + k] ?? t + k), P = v.map((i) => [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!]), a = P[0]!, e = P[1]!.map((x, i) => x - a[i]!), f = P[2]!.map((x, i) => x - a[i]!)
    const N = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!], [x, y, z] = N.map(Math.abs) as [number, number, number], axis = y >= x && y >= z ? 1 : x >= z ? 0 : 2, side = Math.sign(N[axis]!) || 1
    for (let k = 0; k < 3; k++) {
      const q = P[k]!; c[0] = (axis === 1 ? q[0]! : axis === 0 ? -q[2]! * side : q[0]! * side) / meters; c[1] = (axis === 1 ? q[2]! * side : -q[1]!) / meters
      const bytes = parts.map((r) => r.data.subarray(v[k]! * r.step, (v[k]! + 1) * r.step)), key = Buffer.concat([...bytes, Buffer.from(c.buffer)]).toString('latin1')
      let i = known.get(key); if (i === undefined) { i = known.size; known.set(key, i); bytes.forEach((b, j) => keep[j]!.push(b)); uv.push(c[0], c[1]) }
      out[t + k] = i
    }
  }
  const count = known.size
  names.forEach((k, j) => { const { a } = parts[j]!; at[k] = accessor(g, { componentType: a['componentType'], type: a['type'], count, ...(a['normalized'] ? { normalized: true } : {}), ...(k === 'POSITION' ? { min: a['min'] ?? bounds(pos).min, max: a['max'] ?? bounds(pos).max } : {}), bufferView: add(g, Buffer.concat(keep[j]!), 34962) }) })
  at['TEXCOORD_0'] = accessor(g, { componentType: 5126, type: 'VEC2', count, bufferView: add(g, Buffer.from(new Float32Array(uv).buffer), 34962) })
  prim['indices'] = accessor(g, { componentType: 5125, type: 'SCALAR', count: corners, bufferView: add(g, Buffer.from(out.buffer), 34963) })
}
function bounds(p: Float64Array): { min: number[]; max: number[] } { const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < p.length; i++) { min[i % 3] = Math.min(min[i % 3]!, p[i]!); max[i % 3] = Math.max(max[i % 3]!, p[i]!) } return { min, max } }
/** Drops data nothing refers to any more. */
function compact(g: Glb): Glb {
  const j = g.json, used = new Set<number>(), acc = (j['accessors'] ?? []) as Json[], views = (j['bufferViews'] ?? []) as Json[], ref = new Set<number>()
  for (const m of (j['meshes'] ?? []) as Json[]) for (const p of m['primitives'] as Json[]) { if (p['indices'] !== undefined) ref.add(p['indices']); for (const i of Object.values(p['attributes'] as Record<string, number>)) ref.add(i); for (const t of (p['targets'] ?? []) as Record<string, number>[]) for (const i of Object.values(t)) ref.add(i) }
  for (const s of (j['skins'] ?? []) as Json[]) if (s['inverseBindMatrices'] !== undefined) ref.add(s['inverseBindMatrices'])
  for (const a of (j['animations'] ?? []) as Json[]) for (const s of a['samplers'] as Json[]) { ref.add(s['input']); ref.add(s['output']) }
  for (const i of ref) if (acc[i]?.['bufferView'] !== undefined) used.add(acc[i]!['bufferView'])
  for (const i of (j['images'] ?? []) as Json[]) if (i['bufferView'] !== undefined) used.add(i['bufferView'])
  const order = [...used].sort((a, b) => a - b), moved = new Map<number, number>(), chunks: Buffer[] = []; let at = 0
  j['bufferViews'] = order.map((i, k) => { const v = views[i]!, d = g.bin.subarray(v['byteOffset'] ?? 0, (v['byteOffset'] ?? 0) + v['byteLength']); moved.set(i, k); const gap = pad(at); chunks.push(Buffer.alloc(gap), d); at += gap + d.length; return { ...v, byteOffset: at - d.length } })
  acc.forEach((a, i) => { if (a['bufferView'] === undefined) return; const to = moved.get(a['bufferView']); if (to === undefined || !ref.has(i)) { delete a['bufferView']; a['count'] = Math.max(1, Math.min(1, a['count'])) } else a['bufferView'] = to })
  for (const i of (j['images'] ?? []) as Json[]) if (i['bufferView'] !== undefined) i['bufferView'] = moved.get(i['bufferView'])
  return { json: j, bin: Buffer.concat(chunks) }
}

// ---- Foreign models ----
export interface Part { name: string; color: number; vertices: number[]; faces: number[] }
type Mat = number[]
const mul = (a: Mat, b: Mat): Mat => Array.from({ length: 16 }, (_, i) => { const c = Math.floor(i / 4), r = i % 4; return a[r]! * b[c * 4]! + a[r + 4]! * b[c * 4 + 1]! + a[r + 8]! * b[c * 4 + 2]! + a[r + 12]! * b[c * 4 + 3]! })
function local(n: Json): Mat {
  if (n['matrix']) return n['matrix'] as Mat
  const [x, y, z, w] = (n['rotation'] ?? [0, 0, 0, 1]) as [number, number, number, number], [a, b, c] = (n['scale'] ?? [1, 1, 1]) as [number, number, number], t = (n['translation'] ?? [0, 0, 0]) as number[]
  return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0, 2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, t[0]!, t[1]!, t[2]!, 1]
}
const srgb = (l: number): number => Math.round(255 * Math.min(1, Math.max(0, l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055)))
const hex = (c: number[] | undefined): number => (c ? (srgb(c[0]!) << 16) | (srgb(c[1]!) << 8) | srgb(c[2]!) : 0xb0b4ba)
function fromGlb(b: Buffer): Part[] {
  const g = parseGlb(b), out: Part[] = [], nodes = (g.json['nodes'] ?? []) as Json[], scene = g.json['scenes']?.[g.json['scene'] ?? 0]?.['nodes'] as number[] | undefined
  if (((g.json['extensionsRequired'] ?? []) as string[]).some((x) => /draco|meshopt/i.test(x))) throw new Error('This GLB is compressed (Draco or Meshopt). Export it without compression.')
  const walk = (i: number, m: Mat, depth: number): void => {
    const n = nodes[i]; if (!n || depth > 64) return; const w = mul(m, local(n))
    if (n['mesh'] !== undefined) for (const p of g.json['meshes'][n['mesh']]['primitives'] as Json[]) {
      if ((p['mode'] ?? 4) !== 4) continue
      const v = numbers(g, p['attributes']['POSITION']), at: number[] = [], mat = g.json['materials']?.[p['material']] as Json | undefined, det = w[0]! * (w[5]! * w[10]! - w[6]! * w[9]!) - w[4]! * (w[1]! * w[10]! - w[2]! * w[9]!) + w[8]! * (w[1]! * w[6]! - w[2]! * w[5]!)
      for (let k = 0; k < v.length; k += 3) at.push(...[0, 1, 2].map((r) => w[r]! * v[k]! + w[r + 4]! * v[k + 1]! + w[r + 8]! * v[k + 2]! + w[r + 12]!))
      const faces = p['indices'] === undefined ? Array.from({ length: v.length / 3 }, (_, k) => k) : [...numbers(g, p['indices'])]; if (det < 0) for (let k = 0; k + 2 < faces.length; k += 3) [faces[k + 1], faces[k + 2]] = [faces[k + 2]!, faces[k + 1]!]
      out.push({ name: [n['name'] ?? g.json['meshes'][n['mesh']]['name'], mat?.['name']].filter(Boolean).join(' ') || 'part', color: hex(mat?.['pbrMetallicRoughness']?.['baseColorFactor']), vertices: at, faces })
    }
    for (const c of (n['children'] ?? []) as number[]) walk(c, w, depth + 1)
  }
  for (const r of scene ?? nodes.map((_, i) => i)) walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 0)
  return out
}
function fromObj(text: string): Part[] {
  const all: number[] = [], parts = new Map<string, { p: Part; ids: Map<number, number> }>(); let object = '', mat = ''
  for (const line of text.split(/\r?\n/)) {
    const [k, ...a] = line.trim().split(/\s+/)
    if (k === 'v') all.push(Number(a[0]), Number(a[1]), Number(a[2])); else if (k === 'o' || k === 'g') object = a.join(' '); else if (k === 'usemtl') mat = a.join(' ')
    else if (k === 'f') {
      const name = [object, mat].filter(Boolean).join(' ') || 'part'; let e = parts.get(name); if (!e) parts.set(name, (e = { p: { name, color: 0xb0b4ba, vertices: [], faces: [] }, ids: new Map() }))
      const ids = a.map((x) => { const n = parseInt(x, 10), i = n < 0 ? all.length / 3 + n : n - 1; let to = e.ids.get(i); if (to === undefined) { to = e.ids.size; e.ids.set(i, to); e.p.vertices.push(all[i * 3]!, all[i * 3 + 1]!, all[i * 3 + 2]!) } return to })
      for (let i = 2; i < ids.length; i++) e.p.faces.push(ids[0]!, ids[i - 1]!, ids[i]!)
    }
  }
  return [...parts.values()].map((x) => x.p)
}
function fromStl(b: Buffer): Part[] {
  const vertices: number[] = [], n = b.length >= 84 ? b.readUInt32LE(80) : 0
  if (n && b.length >= 84 + n * 50) for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) vertices.push(b.readFloatLE(84 + t * 50 + 12 + k * 4))
  else for (const m of b.toString('latin1').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) vertices.push(Number(m[1]), Number(m[2]), Number(m[3]))
  return [{ name: 'model', color: 0xb0b4ba, vertices, faces: Array.from({ length: vertices.length / 3 }, (_, i) => i) }]
}
export const MAX_IMPORT = 150_000
/** Reads a foreign model. Equal points become one, which repairing and smoothing need. */
export function readModel(file: Buffer, ext: string): { parts: Part[]; triangles: number } {
  const list = ext === '.glb' ? fromGlb(file) : ext === '.obj' ? fromObj(file.toString('utf8')) : ext === '.stl' ? fromStl(file) : null
  if (!list) throw new Error('Only GLB, OBJ and STL files can be opened.')
  const names = new Set<string>(), parts = list.map((p) => {
    const ids = new Map<string, number>(), vertices: number[] = [], map: number[] = [], faces: number[] = []
    for (let i = 0; i < p.vertices.length; i += 3) { const v = p.vertices.slice(i, i + 3).map((x) => Math.round(x * 1e5) / 1e5); if (!v.every(Number.isFinite)) throw new Error('The model contains invalid coordinates.'); const k = v.join(); let n = ids.get(k); if (n === undefined) { n = ids.size; ids.set(k, n); vertices.push(...v) } map.push(n) }
    for (let i = 0; i + 2 < p.faces.length; i += 3) { const [a, b, c] = [map[p.faces[i]!], map[p.faces[i + 1]!], map[p.faces[i + 2]!]]; if (a === undefined || b === undefined || c === undefined) throw new Error('The model is damaged: a face points to a missing vertex.'); if (a !== b && b !== c && a !== c) faces.push(a, b, c) }
    let name = p.name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'part'; for (let i = 2, n = name; names.has(name); i++) name = `${n}_${i}`; names.add(name)
    return { ...p, name, vertices, faces }
  }).filter((p) => p.faces.length)
  const triangles = parts.reduce((n, p) => n + p.faces.length / 3, 0)
  if (!triangles) throw new Error('The file contains no surfaces.')
  if (triangles > MAX_IMPORT) throw new Error(`The model has ${triangles.toLocaleString('en')} triangles. Up to ${MAX_IMPORT.toLocaleString('en')} can be edited. Reduce it in the program it comes from.`)
  return { parts, triangles }
}
/** The geometry as a module of the script language, with one function for each part. */
export function toModule(parts: Part[]): string {
  const rows = (a: number[]): string => { const o: string[] = []; for (let i = 0; i < a.length; i += 3) o.push(`[${a[i]},${a[i + 1]},${a[i + 2]}]`); return o.join(',') }
  return `// Imported geometry. Written by Cubix; change it through the functions in model.rhai.\n${parts.map((p, i) => `fn part_${i + 1}() { mesh([${rows(p.vertices)}], [${rows(p.faces)}], 0x${p.color.toString(16).padStart(6, '0')}).named("${p.name}") }`).join('\n')}\n`
}
