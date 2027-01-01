import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tr } from '../../shared/i18n.ts'
import { GRAPH_EXPORTS, type GraphExport, type GraphQuestion, type GraphState, type GraphView } from '../../shared/studio.ts'
import { sourceState } from './projects.ts'

export interface GraphDeps { /** Runs something while the local language model is ready and reserved for it. */ model?: <T>(use: (url: string, key: string) => Promise<T>) => Promise<T>; python: () => Promise<{ exe: string; packages: string } | null>; dir: string; script: string }
interface RawGraph { nodes: { id: string; label: string; source_file?: string; source_location?: string; community?: number }[]; links: { source: string; target: string; relation: string }[] }

/** Knowledge graphs per project, made by Graphify on this computer. The project folder itself is never written to. */
export class Graphs {
  private readonly d: GraphDeps
  private readonly running = new Map<string, Promise<GraphState>>()
  constructor(d: GraphDeps) { this.d = d }

  file(id: string): string { if (!/^[\w-]{1,64}$/.test(id)) throw new Error(tr('Not found')); return join(this.d.dir, id, 'graph.json') }

  private async run(args: string[], timeoutMs: number, signal?: AbortSignal, extra: Record<string, string> = {}): Promise<string> {
    const py = await this.d.python()
    if (!py) throw new Error(tr('Project analysis is not installed. You can install it under Settings → Models.'))
    // No API keys reach Graphify, so it cannot switch to a cloud service.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/KEY|TOKEN|SECRET|PASSWORD|^PYTHON|^GRAPHIFY|OLLAMA/i.test(k)))
    return new Promise((res, rej) => {
      const p = spawn(py.exe, args, { cwd: this.d.dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, PYTHONPATH: py.packages, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1', ...extra }, ...(signal ? { signal } : {}) })
      let out = '', err = ''
      p.stdout.setEncoding('utf8').on('data', (t: string) => { out = (out + t).slice(0, 400_000) }); p.stderr.setEncoding('utf8').on('data', (t: string) => { err = (err + t).slice(-8000) })
      const timer = setTimeout(() => { p.kill(); rej(new Error(tr('The project analysis took too long.'))) }, timeoutMs)
      p.once('error', (e) => { clearTimeout(timer); rej(e) })
      p.once('close', (code) => { clearTimeout(timer); if (code === 0) res(out.trim()); else rej(new Error(/EMPTY/.test(err) ? tr('No source code or documentation was found in this folder.') : (err || out).trim().split('\n').slice(-4).join('\n') || `Exit code ${code}`)) })
    })
  }

  async state(id: string, folder: string): Promise<GraphState | null> {
    try {
      const s = JSON.parse(await readFile(join(this.d.dir, id, 'state.json'), 'utf8')) as GraphState & { sources: number }
      const now = await sourceState(folder)
      return { builtAt: s.builtAt, files: s.files, nodes: s.nodes, edges: s.edges, groups: s.groups, ...(s.documents ? { documents: s.documents, concepts: s.concepts ?? 0 } : {}), stale: now.newest > s.builtAt || now.files !== s.sources }
    } catch { return null }
  }

  /** documents: let Qwen4 read the texts as well. Takes longer; files that did not change are not read again. */
  build(id: string, folder: string, documents = false): Promise<GraphState> {
    const active = this.running.get(id)
    if (active) return active
    const job = (async (): Promise<GraphState> => {
      if (!existsSync(folder)) throw new Error(tr('The project folder does not exist: {name}', { name: folder }))
      await mkdir(join(this.d.dir, id), { recursive: true })
      const builtAt = Date.now(), { files: sources } = await sourceState(folder)
      const model = documents ? this.d.model : undefined
      const text = model ? await model((url, key) => this.run([this.d.script, folder, this.file(id), 'documents'], 60 * 60_000, undefined, { CUBIX_LLM_URL: url, CUBIX_LLM_KEY: key })) : await this.run([this.d.script, folder, this.file(id)], 15 * 60_000)
      const r = JSON.parse(text.split('\n').at(-1)!) as { documents: number; concepts: number; files: number; nodes: number; edges: number; groups: number }
      const s = { builtAt, files: r.files, nodes: r.nodes, edges: r.edges, groups: r.groups, ...(r.documents ? { documents: r.documents, concepts: r.concepts } : {}), stale: false }
      await writeFile(join(this.d.dir, id, 'state.json'), JSON.stringify({ ...s, sources }))
      return s
    })().finally(() => this.running.delete(id))
    this.running.set(id, job)
    return job
  }

  /** Answers from the graph and rebuilds it first when the project has changed. */
  async ask(id: string, folder: string, what: GraphQuestion, a: string, b: string, signal?: AbortSignal): Promise<string> {
    const s = await this.state(id, folder)
    if (!s || s.stale) await this.build(id, folder, !!s?.documents)
    const g = ['--graph', this.file(id)], text = (t: string): string => { if (!t.trim()) throw new Error('A name or question is required.'); return t.replace(/^-+/, '').slice(0, 500) }
    const cmd = what === 'query' ? ['query', text(a), '--budget', '3000'] : what === 'explain' ? ['explain', text(a)] : what === 'affected' ? ['affected', text(a)] : what === 'path' ? ['path', text(a), text(b)] : what === 'hubs' ? ['god-nodes'] : what === 'cycles' ? ['cycles'] : (['def', 'callers', 'callees', 'outline', 'importers', 'tests'] as const).includes(what) ? [what, text(a)] : (() => { throw new Error('Unknown action.') })()
    return this.run(['-m', 'graphify', ...cmd, ...g], 60_000, signal)
  }

  /** The most connected part of the graph, small enough to draw. */
  async view(id: string, limit = 350): Promise<GraphView> {
    const g = JSON.parse(await readFile(this.file(id), 'utf8')) as RawGraph
    const degree = new Map<string, number>()
    for (const l of g.links) { degree.set(l.source, (degree.get(l.source) ?? 0) + 1); degree.set(l.target, (degree.get(l.target) ?? 0) + 1) }
    const top = [...g.nodes].sort((x, y) => (degree.get(y.id) ?? 0) - (degree.get(x.id) ?? 0)).slice(0, limit), index = new Map(top.map((n, i) => [n.id, i]))
    return {
      total: g.nodes.length, nodes: top.map((n) => ({ id: n.id, label: n.label, file: n.source_file ?? '', line: n.source_location ?? '', group: n.community ?? 0, degree: degree.get(n.id) ?? 0 })),
      links: g.links.flatMap((l) => { const s = index.get(l.source), t = index.get(l.target); return s !== undefined && t !== undefined && s !== t ? [{ source: s, target: t, relation: l.relation }] : [] })
    }
  }
  /** Writes the graph for another program into an own folder and returns that folder. */
  async export(id: string, format: GraphExport, target: string): Promise<string> {
    if (!Object.hasOwn(GRAPH_EXPORTS, format)) throw new Error('Unknown format.')
    if (!existsSync(this.file(id))) throw new Error(tr('Analyze the project first.'))
    await mkdir(target, { recursive: true })
    const graph = join(target, 'graph.json'); await copyFile(this.file(id), graph)
    await this.run(['-m', 'graphify', 'export', format, '--graph', graph, ...(format === 'obsidian' ? ['--dir', join(target, 'obsidian')] : [])], 120_000)
    return target
  }
  async remove(id: string): Promise<void> { this.file(id); await rm(join(this.d.dir, id), { recursive: true, force: true }) }
  async mcpConfig(id: string): Promise<{ command: string; args: string[]; env: Record<string, string> }> {
    const py = await this.d.python()
    if (!py || !existsSync(this.file(id))) throw new Error(tr('Analyze the project first.'))
    return { command: py.exe, args: ['-m', 'graphify.serve', '--graph', this.file(id)], env: { PYTHONPATH: py.packages, PYTHONUTF8: '1' } }
  }
}
