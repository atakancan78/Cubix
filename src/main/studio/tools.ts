import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tr } from '../../shared/i18n.ts'
import { MATERIAL_TARGETS, type GameEngine, type GraphQuestion, type MaterialTarget } from '../../shared/studio.ts'
import { locate, type Tool } from '../core/tools.ts'
import type { Graphs } from './graph.ts'
import type { GraphInput, Materials } from './materials.ts'
import type { Packs } from './packs.ts'
import type { VerseApi } from './verse.ts'

type Args = Record<string, unknown>
const str = (a: Args, k: string): string => { const v = a[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`Parameter "${k}" is missing`); return v }
const opt = (a: Args, k: string): string => (typeof a[k] === 'string' ? a[k] : '')
const S = (description: string): object => ({ type: 'string', description })
const obj = (props: Record<string, object>, required: string[]): object => ({ type: 'object', properties: props, required })
export const targetFor = (e: GameEngine): MaterialTarget => (e === 'unity' ? 'unity-urp' : e === 'godot' ? 'godot' : e === 'uefn' || e === 'unreal' ? 'unreal' : 'blender')
/** Where materials belong inside a project. Unreal and UEFN import textures through the editor, so they get a folder next to Content. */
export const materialFolder = (e: GameEngine, id: string): string => (e === 'unity' ? join('Assets', 'Materials', id) : e === 'godot' ? join('materials', id) : e === 'web' ? join('assets', 'materials', id) : join('CubixMaterials', id))

export interface StudioToolDeps {
  packs: Packs; materials: Materials; graphs: Graphs
  disabled: () => string[]
  engine: (folder: string) => Promise<GameEngine>
  has: (f: 'materials' | 'graph') => boolean
  verse: (folder: string) => Promise<VerseApi | null>
  compile: (folder: string) => Promise<string>
}
/** Tools for agents. "needs" hides a tool while its component is not installed. */
/** Versions of one material within one answer. Without a limit a model polishes a texture and never gets to the rest of the task. */
const MAX_VERSIONS = 4, versions = new WeakMap<AbortSignal, Map<string, number>>()
export function attempts(run: AbortSignal, name: string): string {
  const key = name.toLowerCase().replace(/^m[_-]/, '').replace(/[^a-z]/g, '').slice(0, 7), all = versions.get(run) ?? new Map<string, number>(), n = (all.get(key) ?? 0) + 1
  versions.set(run, all); all.set(key, n)
  if (n > MAX_VERSIONS) throw new Error(`There are already ${MAX_VERSIONS} versions of this material. Use the best one with material_to_project, tell the user what could be better, and go on with the next step of the plan. A different material needs a clearly different name.`)
  return n === MAX_VERSIONS ? ' This was the last version of this material: choose the best one now and go on with the next step.' : ''
}

export function studioTools(d: StudioToolDeps): (Tool & { needs?: 'materials' | 'graph' })[] {
  return [
    {
      name: 'find_skills', description: 'Searches the skill library (game engines, level design, gameplay, animation, lighting, physics, UI, audio, assets, Verse, UEFN and more) and returns matching names.', agentOnly: true, parameters: obj({ query: S('English keywords') }, ['query']),
      run: async (a, c) => {
        const hits = d.packs.find(str(a, 'query'), await d.engine(c.workspace), d.disabled(), 10)
        return { text: hits.length ? hits.map((s) => `- ${s.name} [${s.engine}${s.kind === 'workflow' ? ', workflow' : ''}]: ${s.description.slice(0, 260)}`).join('\n') : 'No matching skill. Try other English keywords.' }
      }
    },
    { name: 'load_skill', description: 'Loads the full instructions of a skill or workflow. Load the matching skill before you start specialized work and follow it.', agentOnly: true, parameters: obj({ name: S('Exact name') }, ['name']), run: async (a) => { const n = str(a, 'name').replace(/^\//, ''); if (d.disabled().includes(n)) throw new Error('The user has turned this skill off.'); return { text: d.packs.skillText(n) } } },
    {
      name: 'verse_api', agentOnly: true, description: 'Looks up the official Verse API of the installed UEFN version: devices, types, functions and members with exact signatures and the using path. Use it before writing Verse.', parameters: obj({ names: S('Up to 6 names, for example "elimination_manager_device end_game_device"') }, ['names']),
      run: async (a, c) => { const api = await d.verse(c.workspace); return { text: api ? api.describe(str(a, 'names')) : 'The API files of UEFN were not found on this computer. They appear after a project has been opened in UEFN once. Mark all device and member names as unconfirmed.' } }
    },
    {
      name: 'verse_compile', agentOnly: true, description: "Checks all Verse files of the project with Epic's Verse compiler front end and returns errors with file and line. Runs automatically after each written Verse file; call it for existing code and in reviews.", parameters: obj({}, []),
      run: async (_, c) => ({ text: (await d.compile(c.workspace)) || 'The Verse compiler was not found on this computer. It comes with UEFN and needs a project that was opened in UEFN once.' })
    },
    {
      name: 'project_graph', needs: 'graph', agentOnly: true, description: 'Asks the knowledge graph of the project in the working folder. Use it before reading many files. "query": find the parts that matter for a question. "explain": one symbol and its connections. "affected": what a change to a symbol touches. "path": how two symbols are connected. "hubs": the most connected parts. "cycles": circular imports. Exact and short: "def" where a symbol is defined, "callers" and "callees" of a function, "outline" of a file, "importers" of a file, "tests" of a symbol.',
      parameters: obj({ action: { type: 'string', enum: ['query', 'explain', 'affected', 'path', 'hubs', 'cycles', 'def', 'callers', 'callees', 'outline', 'importers', 'tests'] }, name: S('Question or symbol name'), other: S('Second symbol for "path"') }, ['action']),
      run: async (a, c) => ({ text: await d.graphs.ask(c.graphId, c.graphFolder ?? c.workspace, str(a, 'action') as GraphQuestion, opt(a, 'name'), opt(a, 'other'), c.signal) })
    },
    { name: 'material_search', needs: 'materials', agentOnly: true, description: 'Lists Material Maker templates and searches its nodes with ports and parameters.', parameters: obj({ query: S('English keywords, for example "bricks noise blend"') }, ['query']), run: async (a) => ({ text: await d.materials.search(str(a, 'query')) }) },
    {
      name: 'material_create', needs: 'materials', agentOnly: true, description: 'Creates a procedural, tileable PBR material with Material Maker: either from a template or from your own node graph. Look up nodes with material_search first.',
      parameters: obj({ name: S('Name of the material'), template: S('Template name; leave out when you pass nodes'), nodes: { type: 'array', items: obj({ id: S('Unique id'), type: S('Node type'), params: { type: 'object', description: 'Parameter values. Colors "#rrggbb", gradients [[0,"#000000"],[1,"#ffffff"]]' } }, ['id', 'type']) }, connections: { type: 'array', items: obj({ from: S('Node id'), from_port: { type: 'number' }, to: S('Node id, "Material" for the result'), to_port: { type: ['number', 'string'], description: 'Input number or name' } }, ['from', 'to', 'to_port']) } }, ['name']),
      run: async (a, c) => {
        const left = attempts(c.signal, str(a, 'name'))
        const m = await d.materials.create(str(a, 'name'), opt(a, 'template') ? { template: opt(a, 'template') } : await d.materials.build({ nodes: a['nodes'], connections: a['connections'] } as GraphInput))
        return { text: `Material created. ${d.materials.describe(m)}\nThe user sees it under Game Development Studio → Textures and materials. The color map follows as a picture.${left}`, see: d.materials.look(m) }
      }
    },
    { name: 'material_list', needs: 'materials', agentOnly: true, description: 'Lists the materials in the library.', parameters: obj({}, []), run: async () => ({ text: (await d.materials.list()).map((m) => `- ${d.materials.describe(m)}`).join('\n') || 'The library is empty.' }) },
    {
      name: 'material_adjust', needs: 'materials', agentOnly: true, description: 'Lists the parameters of a material, or changes them when "changes" is given.',
      parameters: obj({ id: S('Material id'), changes: { type: 'array', items: obj({ node: S('Node'), name: S('Parameter'), value: { description: 'New value' } }, ['node', 'name', 'value']) } }, ['id']),
      run: async (a, c) => {
        const ch = a['changes']
        if (Array.isArray(ch) && ch.length) { const left = attempts(c.signal, str(a, 'id')); const m = await d.materials.setParams(str(a, 'id'), ch as { node: string; name: string; value: unknown }[]); return { text: `Changed. ${d.materials.describe(m)}\nThe new color map follows as a picture.${left}`, see: d.materials.look(m) } }
        return { text: (await d.materials.detail(str(a, 'id'))).params.slice(0, 120).map((p) => `${p.node}.${p.name} "${p.label}" ${p.type} = ${JSON.stringify(p.value)}${p.min !== undefined ? ` (${p.min}..${p.max})` : ''}${p.options ? ` [${p.options.join('|')}]` : ''}`).join('\n') || 'No adjustable parameters.' }
      }
    },
    {
      name: 'material_to_project', needs: 'materials', agentOnly: true, description: 'Exports a material for a game engine straight into the project in the working folder.',
      parameters: obj({ id: S('Material id'), target: { type: 'string', enum: Object.keys(MATERIAL_TARGETS), description: 'Default: matches the project' }, size: { type: 'number', description: '512, 1024, 2048 or 4096' } }, ['id']),
      consent: async (a, c) => ({ level: 'write', title: tr('Export material to the project'), detail: join(c.workspace, materialFolder(await d.engine(c.workspace), str(a, 'id'))) }),
      run: async (a, c) => {
        const engine = await d.engine(c.workspace), { path, inside } = await locate(c.workspace, materialFolder(engine, str(a, 'id')))
        if (!inside) throw new Error('The target is outside the working folder.')
        await mkdir(dirname(path), { recursive: true })
        const r = await d.materials.export(str(a, 'id'), (opt(a, 'target') || targetFor(engine)) as MaterialTarget, Number(a['size'] ?? 2048), path)
        const note = engine === 'uefn' ? '\nUEFN cannot run the generated Python script. Import the textures in the UEFN editor (drag them into the Content Browser or use the UEFN connection) and connect them in a material.' : engine === 'unreal' ? '\nIn Unreal Engine, run the .py file with the Python Editor Script Plugin to import textures and build the material.' : ''
        return { text: `Exported to ${r.folder}:\n${r.files.join('\n')}${note}` }
      }
    }
  ]
}
