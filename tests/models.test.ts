import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'
import { packGlb, paintGlb, parseGlb, partNames, readModel, toModule } from '../src/main/models/glb.ts'
import { badImport, fileOnly, floating, named, untyped, MODEL_TOOLS, Models } from '../src/main/models/index.ts'
import type { ToolContext } from '../src/main/core/tools.ts'

const OBJ = 'o Box\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nusemtl red\nf 1 2 3 4\no Tip\nv 0 0 2\nf -1 1 2\n'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
/** A unit quad that faces +Z, moved up by its node. */
function quad(): Buffer {
  const pos = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]).buffer), col = Buffer.alloc(16, 255), idx = Buffer.from(new Uint16Array([0, 1, 2, 0, 2, 3]).buffer)
  return packGlb({ json: { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'wall', mesh: 0, translation: [0, 5, 0], scale: [2, 1, 1] }], materials: [{ name: 'stone', pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }], meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 }, indices: 2, material: 0 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }, { bufferView: 1, componentType: 5121, normalized: true, count: 4, type: 'VEC4' }, { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 16 }, { buffer: 0, byteOffset: 64, byteLength: 12 }] }, bin: Buffer.concat([pos, col, idx]) })
}
test('GLB files survive reading and writing, broken ones are refused', () => {
  const g = parseGlb(quad()); expect(packGlb(g).equals(quad())).toBe(true); expect(partNames(g)).toEqual(['wall/stone'])
  expect(() => parseGlb(Buffer.from('hello world, no model'))).toThrow('not a GLB'); expect(() => parseGlb(quad().subarray(0, 300))).toThrow('incomplete')
})
test('textures are put on parts with real scale', () => {
  const r = paintGlb(quad(), [{ part: 'stone', name: 'Bricks', maps: { albedo: png, normal: png, orm: png }, meters: 0.5 }]), g = parseGlb(r.glb), p = g.json['meshes'][0].primitives[0]
  expect(r.painted).toEqual(['wall/stone']); expect(p.attributes.COLOR_0).toBeUndefined(); expect(g.json['images']).toHaveLength(3); expect(g.json['materials'][p.material]).toMatchObject({ name: 'Bricks', pbrMetallicRoughness: { metallicRoughnessTexture: { index: 0 } } })
  const a = g.json['accessors'][p.attributes.TEXCOORD_0], v = g.json['bufferViews'][a.bufferView], uv = [...new Float32Array(g.bin.buffer.slice(g.bin.byteOffset + v.byteOffset, g.bin.byteOffset + v.byteOffset + v.byteLength))]
  expect(a.count).toBe(4); expect(Math.max(...uv) - Math.min(...uv.filter((_, i) => i % 2 === 0))).toBe(2)
  const img = g.json['bufferViews'][g.json['images'][1].bufferView]; expect(g.bin.subarray(img.byteOffset, img.byteOffset + img.byteLength).equals(png)).toBe(true)
  expect(paintGlb(quad(), [{ part: 'roof', name: 'x', maps: { albedo: png }, meters: 1 }]).painted).toEqual([])
})
test('foreign models become script modules with named parts', () => {
  const g = readModel(quad(), '.glb'); expect(g).toMatchObject({ triangles: 2, parts: [{ name: 'wall_stone', color: 0xff0000 }] }); expect(Math.min(...g.parts[0]!.vertices.filter((_, i) => i % 3 === 1))).toBe(5); expect(Math.max(...g.parts[0]!.vertices.filter((_, i) => i % 3 === 0))).toBe(2)
  const o = readModel(Buffer.from(OBJ), '.obj'); expect(o.parts.map((p) => [p.name, p.faces.length / 3])).toEqual([['box_red', 2], ['tip_red', 1]]); expect(toModule(o.parts)).toContain('fn part_2() { mesh([[0,0,2],[0,0,0],[1,0,0]], [[0,1,2]], 0xb0b4ba).named("tip_red") }')
  const s = readModel(Buffer.from('solid a\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nvertex 1 0 0\nvertex 1 1 0\nvertex 0 1 0\nendsolid'), '.stl'); expect([s.triangles, s.parts[0]!.vertices.length / 3]).toEqual([2, 4])
  expect(() => readModel(Buffer.from('x'), '.fbx')).toThrow('Only GLB'); expect(() => readModel(Buffer.from('v 0 0 0\n'), '.obj')).toThrow('no surfaces')
})

test('scripts only import files of their own folder', () => {
  expect(badImport('import "parts" as p;\n// import "../x" as y;\nfn build() { p::a() }')).toBeNull()
  for (const x of ['import "../secret" as s;', "import 'C:/Users/x/a' as s;", 'import "sub/../../a" as s;', 'import "/etc/a" as s;', 'let n = "a"; import n as s;', 'import `${x}` as s;', 'import /* hi */ "..\\\\a" as s;']) expect(badImport(x), x).not.toBeNull()
})
test('types of parameters are taken out', () => {
  expect(untyped('fn ring(y: number, w : f64) -> array {\n  let a = #{ b: 1 };\n}\nfn plain(x, y) { }')).toBe('fn ring(y, w ) {\n  let a = #{ b: 1 };\n}\nfn plain(x, y) { }')
})
test('scripts only come from files', () => {
  expect(fileOnly({ type: 'object', properties: { model: {}, source: {}, size: {} } })).toEqual({ type: 'object', properties: { model: {}, size: {} } }); expect(fileOnly({ properties: { source: {} } })).toEqual({ properties: { source: {} } })
})
test('a list of materials under another name becomes MATERIALS', () => {
  expect(named('const MAT = #{\n  skin: #{ color: 0x3f8d5a }\n};\nlet c = global::MAT.skin; // MATT')).toBe('const MATERIALS = #{\n  skin: #{ color: 0x3f8d5a }\n};\nlet c = global::MATERIALS.skin; // MATT')
  for (const same of ['const MATERIALS = #{ a: #{ color: 1 } };\nconst MAT = #{ b: #{ color: 2 } };', 'const SIZE = #{ a: #{ w: 1 } };', 'fn build() { box(1, 1, 1) }']) expect(named(same)).toBe(same)
})
test('parts that hang in the air are named', () => {
  const c = (y0: number, y1: number): { triangles: number; bounds_m: [number[], number[]]; size_m: { width: number; height: number; depth: number }; open_edges: number } => ({ triangles: 12, bounds_m: [[0, y0, 0], [1, y1, 1]], size_m: { width: 1, height: y1 - y0, depth: 1 }, open_edges: 0 })
  expect(floating({ a: c(0, 1), b: c(1, 2) })).toEqual([]); expect(floating({ a: c(0, 1), b: c(1.5, 2) })).toEqual([{ name: 'b', gap: 0.5 }]); expect(floating({ a: c(0, 1) })).toEqual([])
})
test('a model goes from script to checked version and export', async (t) => {
  if (!existsSync('resources/geomeshy/geomeshy.exe')) { t.skip(); return }
  const dir = await mkdtemp(join(tmpdir(), 'cubix-3d-')), sent: string[] = [], off: string[] = []
  const m = new Models({ data: join(dir, 'data'), projects: join(dir, '3D'), engine: resolve('resources/geomeshy'), changed: () => {}, disabled: () => off, createChat: () => ({ chatId: 'c1', projectId: 'p1' }), send: (_, x) => { sent.push(x) }, isRunning: () => false, stop: () => {}, remove: async () => {}, picture: () => '', materials: { library: dir, list: async () => [{ id: 'stone', name: 'Stone', createdAt: 0, nodes: 1, maps: { albedo: join(dir, 'a.png') }, exports: [] }] }, render: async () => png })
  try {
    await writeFile(join(dir, 'a.png'), png); const p = await m.create({ goal: 'A box', source: '', reference: '' }); for (let i = 0; i < 100 && !sent.length; i++) await new Promise((r) => setTimeout(r, 50)); expect(sent).toEqual(['A box'])
    const ctx = { chatId: 'c1', workspace: p.folder, signal: AbortSignal.timeout(50_000) } as ToolContext, use = async (n: string, a: object): Promise<{ text: string; see?: string[]; isError?: boolean }> => m.tools('c1').find((x) => x.name === n)!.run(a as Record<string, unknown>, ctx)
    const names = m.tools('c1').map((x) => x.name); expect(names).toEqual(expect.arrayContaining(['geo_build_model', 'geo_preview_model', 'geo_discover_tools', 'model_texture', 'model_finish'])); expect(names).not.toContain('geo_open_studio'); expect(MODEL_TOOLS.has('run_command')).toBe(false)
    await expect(use('model_finish', { weaknesses: [] })).rejects.toThrow('no built version')
    const script = (gap: number): string => `fn build() {\n let o = object("crate");\n o.box([0, 0.5, 0], [1, 1, 1], "wood");\n o.finish(#{});\n let l = object("lid");\n l.box([0, ${1.05 + gap}, 0], [1, 0.1, 1], "iron");\n l.finish(#{});\n [o, l]\n}\nconst MATERIALS = #{ wood: #{ color: 0xb07a4c }, iron: #{ color: 0x5a6070, metallic: 0.7 } };\n`, file = join(p.folder, 'crate.rhai')
    await writeFile(file, 'import "../../a" as a;\nfn build() { a::b() }'); await expect(use('geo_build_model', { model: 'crate.rhai' })).rejects.toThrow('not allowed')
    await writeFile(file, 'fn build() { nothing() }'); expect(await use('geo_build_model', { model: 'crate.rhai' })).toMatchObject({ isError: true })
    await writeFile(file, script(0.5)); const a = await use('geo_build_model', { model: 'crate.rhai' }); expect(a.text).toContain('hang in the air: lid/iron'); expect(a.see).toHaveLength(1); expect((await use('model_finish', { weaknesses: [] })).text).toContain('hangs in the air')
    await writeFile(file, script(0)); expect((await use('model_finish', { weaknesses: [] })).text).toContain('changed after the last build'); await use('geo_build_model', { model: 'crate.rhai' })
    await expect(use('model_texture', { parts: [{ part: 'roof', material: 'stone' }] })).rejects.toThrow('crate/wood'); expect((await use('model_texture', { parts: [{ part: 'wood', material: 'stone', meters: 0.5 }] })).text).toContain('crate/wood')
    expect((await use('model_finish', { weaknesses: ['plain'] })).text).toContain('Finished: version 2'); expect(m.info().projects[0]).toMatchObject({ finished: true, open: ['plain'], versions: 2 })
    const d = m.detail(p.id), [v2, v1] = d.versions as [typeof d.versions[0], typeof d.versions[0]]; expect([v2.textured, v1.textured]).toEqual([true, false])
    const e = await m.export(p.id, v2.id, 'unreal'); expect(parseGlb(await readFile(join(p.folder, e.files.find((f) => f.endsWith('crate.glb'))!))).json['images']).toHaveLength(1)
    const g = await m.toGame(p.id, v1.id, { folder: join(dir, 'game'), engine: 'unity' }); expect(g.folder).toContain(join('Assets', 'CubixModels')); expect(existsSync(join(g.folder, g.files[0]!))).toBe(true)
    await m.restore(p.id, v1.id); expect(await readFile(file, 'utf8')).toBe(script(0.5)); off.push('build_model'); expect(m.tools('c1').some((x) => x.name === 'geo_build_model')).toBe(false)
    expect(m.switch('open_studio', true)).toContain('+open_studio'); await m.remove(p.id); expect(existsSync(file)).toBe(true)
  } finally { await m.close(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) }
}, 60_000)
