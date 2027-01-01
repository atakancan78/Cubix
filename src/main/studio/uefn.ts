import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isLoopback } from '../core/mcp.ts'
import type { McpServerConfig } from '../../shared/types.ts'

/** CUBIX_UEFN_PORT is for tests with a stand-in while the real editor is open. */
const PORT = /^\d{2,5}$/.test(process.env['CUBIX_UEFN_PORT'] ?? '') ? process.env['CUBIX_UEFN_PORT']! : '8000'
export const UEFN_URL = `http://127.0.0.1:${PORT}/mcp`
export type Verdict = { allow: boolean; deny?: string }
const last = (s: unknown): string => String(s ?? '').split(/[./]/).at(-1)!.toLowerCase()

/** Decides which UEFN editor calls only look and which change the island, using the tool classification of the UEFN team. */
export class UefnGuard {
  private readonly classes = new Map<string, string>()
  private readonly avoid = new Map<string, string>()
  constructor(pack: string) {
    const c = JSON.parse(readFileSync(join(pack, 'data', 'mcp-tool-class.json'), 'utf8')) as { tools: Record<string, string> }
    const a = JSON.parse(readFileSync(join(pack, 'data', 'mcp-avoid.json'), 'utf8')) as { avoid: Record<string, { why: string }> }
    const key = (k: string): string => { const i = k.lastIndexOf('/'); return `${last(k.slice(0, i))}/${last(k.slice(i + 1))}` }
    const rank = ['read', 'scratch', 'write', 'dangerous']
    for (const [k, v] of Object.entries(c.tools)) { const id = key(k), old = this.classes.get(id); if (!old || rank.indexOf(v) > rank.indexOf(old)) this.classes.set(id, v) }
    for (const [k, v] of Object.entries(a.avoid)) this.avoid.set(key(k), v.why)
  }
  /** The editor marks its tools as read, write or execute. Tools the list does not know yet are taken from there; known ones keep the stricter class. */
  learn(text: string): void {
    let found: unknown
    try { found = JSON.parse(text) } catch { return }
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) { v.forEach(walk); return }
      if (!v || typeof v !== 'object') return
      const t = v as { name?: unknown; annotations?: { accessMode?: unknown } }
      if (typeof t.name === 'string' && typeof t.annotations?.accessMode === 'string') { const id = `${last(t.name.split('.').slice(0, -1).join('.'))}/${last(t.name)}`; if (!this.classes.has(id)) this.classes.set(id, t.annotations.accessMode === 'read' ? 'read' : 'write') }
      Object.values(v).forEach(walk)
    }
    walk(found)
  }
  static is(c: McpServerConfig): boolean { return c.transport === 'http' && isLoopback(c.url) && (c.url ?? '').replace(/\/$/, '').endsWith(`:${PORT}/mcp`) }

  check(tool: string, args: Record<string, unknown>): Verdict {
    if (['list_toolsets', 'describe_toolsets', 'describe_tools'].includes(tool)) return { allow: true }
    if (tool !== 'call_tool') return { allow: false }
    const name = String(args['tool_name'] ?? ''), id = `${last(args['toolset_name'] ?? name.split('.').slice(0, -1).join('.'))}/${last(name)}`
    const why = this.avoid.get(id)
    if (why) return { allow: false, deny: `This editor tool is blocked because it is known to crash or block the UEFN editor: ${why}` }
    return { allow: this.classes.get(id) === 'read' }
  }
}

export interface OpenProject { name: string; content: string }
/** The project that is open in the editor, from the answer of GetProjectInfo. Null if the editor does not tell. */
export function openProject(text: string): OpenProject | null {
  try {
    const r = (JSON.parse(text) as { returnValue?: { name?: string; contentDirectory?: string; bIsActive?: boolean } }).returnValue
    return r?.bIsActive && r.contentDirectory ? { name: r.name ?? '', content: r.contentDirectory } : null
  } catch { return null }
}
export const sameProject = (p: OpenProject, folder: string): boolean => resolve(p.content).toLowerCase() === resolve(folder, 'Content').toLowerCase()
export const PROJECT_INFO = { toolset_name: 'SolarisEditor.VerseSourceEditorSubsystem', tool_name: 'GetProjectInfo', arguments: {} }
/** The full list of toolsets is long; the first sentence of each is enough to choose. */
export const shortToolsets = (text: string): string => text.split(/\r?\n(?=- )/).map((x) => { const l = x.split(/\r?\n/)[0]!; return l.length > 170 ? `${l.slice(0, 170)}…` : l }).join('\n')
