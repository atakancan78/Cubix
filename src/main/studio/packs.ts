import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { tr } from '../../shared/i18n.ts'
import type { AgentInfo, GameEngine, PackSource, SkillInfo } from '../../shared/studio.ts'

interface Entry { file: string; body: string }
type SkillEntry = Omit<SkillInfo, 'enabled'> & Entry
type AgentEntry = AgentInfo & Entry

/** Frontmatter of SKILL.md and agent files: plain, quoted and folded (">", "|") values. */
export function frontmatter(text: string): { meta: Record<string, string>; body: string } {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { meta: {}, body: text }
  const meta: Record<string, string> = {}
  let key = ''
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (kv) { key = kv[1]!; meta[key] = /^[>|][+-]?$/.test(kv[2]!) ? '' : kv[2]!.replace(/^(["'])([\s\S]*)\1$/, '$2') } else if (key && /^\s+\S/.test(line)) meta[key] = `${meta[key]} ${line.trim()}`.trim()
  }
  return { meta, body: text.slice(m[0].length) }
}

const ENGINE: Record<string, GameEngine> = { godot: 'godot', unity: 'unity', unreal: 'unreal', 'web-engines': 'web' }
const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []
const STOP = new Set('the and for with use when not from into that this what how you your are its a of to in on is it or an be by as at'.split(' '))
const SAFE_NAME = /^[a-z0-9][a-z0-9-]{1,48}$/

/** What the original instructions call a tool, and what Cubix offers for it. */
const TOOL_MAP: Record<string, string[]> = {
  Read: ['read_file', 'list_directory', 'read_document', 'search_documents'], Grep: ['search_files', 'list_directory'], Glob: ['search_files', 'list_directory'], Bash: ['run_command'],
  Edit: ['edit_file'], Write: ['write_file'], WebFetch: ['fetch_url'], Agent: ['delegate'], Task: ['delegate']
}
const MATERIAL_TOOLS = ['material_search', 'material_list', 'material_create', 'material_adjust', 'material_to_project']
const ALWAYS = ['update_plan', 'find_skills', 'load_skill', 'verse_api', 'verse_compile', 'project_graph', 'read_file', 'list_directory', 'search_files']

export class Packs {
  private skillList: SkillEntry[] = []
  private agentList: AgentEntry[] = []
  readonly root: string
  readonly own: string
  constructor(root: string, own: string) { this.root = root; this.own = own }

  /** Folders whose files the assistant may read without asking. */
  roots(): string[] { return [this.root, this.own] }

  async load(): Promise<void> {
    const skills: SkillEntry[] = [], agents: AgentEntry[] = []
    const read = async (dir: string, pick: (f: string) => boolean): Promise<{ file: string; text: string }[]> => {
      if (!existsSync(dir)) return []
      const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((d) => d.isFile() && pick(d.name)).map((d) => join(d.parentPath, d.name)).sort()
      return Promise.all(files.map(async (file) => ({ file, text: await readFile(file, 'utf8') })))
    }
    const addSkill = (file: string, text: string, source: PackSource, kind: SkillInfo['kind'], engine: SkillInfo['engine'], category: string): void => {
      const { meta, body } = frontmatter(text)
      const name = (meta['name'] || (kind === 'workflow' ? basename(file, '.md') : basename(dirname(file)))).trim()
      skills.push({ name, title: name.replace(/-/g, ' '), description: meta['description'] ?? '', source, kind, engine, category, chars: text.length, file, body })
    }
    for (const { file, text } of await read(join(this.root, 'gamedev-skills', 'skills'), (n) => n === 'SKILL.md')) {
      const [area = '', dir = ''] = relative(join(this.root, 'gamedev-skills', 'skills'), file).split(sep)
      addSkill(file, text, 'gamedev-skills', 'skill', dir.startsWith('roblox') ? 'roblox' : area === 'other-engines' || area === 'ebitengine' ? 'other' : ENGINE[area] ?? 'any', area)
    }
    for (const { file, text } of await read(join(this.root, 'uefn-team', 'skills'), (n) => n === 'SKILL.md')) addSkill(file, text, 'uefn-team', 'skill', 'uefn', relative(join(this.root, 'uefn-team', 'skills'), file).startsWith(`genre${sep}`) ? 'genres' : 'uefn')
    for (const { file, text } of await read(join(this.root, 'uefn-team', 'commands'), (n) => n.endsWith('.md'))) addSkill(file, text, 'uefn-team', 'workflow', 'uefn', 'workflows')
    for (const { file, text } of await read(join(this.own, 'skills'), (n) => n === 'SKILL.md')) addSkill(file, text, 'own', 'skill', 'any', 'own')
    const addAgent = (file: string, text: string, source: PackSource): void => {
      const { meta, body } = frontmatter(text)
      const name = meta['name'] || basename(file, '.md')
      const tools = meta['tools'] && !/all tools|\*/i.test(meta['tools']) ? meta['tools'].split(',').map((t) => t.trim()).filter(Boolean) : null
      agents.push({ name, title: name.replace(/-/g, ' '), description: meta['description'] ?? '', source, tools, file, body })
    }
    for (const { file, text } of await read(join(this.root, 'uefn-team', 'agents'), (n) => n.endsWith('.md'))) addAgent(file, text, 'uefn-team')
    for (const { file, text } of await read(join(this.own, 'agents'), (n) => n.endsWith('.md'))) addAgent(file, text, 'own')
    // the user's own version replaces a bundled one of the same name
    const latest = <T extends { name: string }>(list: T[]): T[] => [...new Map(list.map((x) => [x.name, x])).values()]
    this.skillList = latest(skills); this.agentList = latest(agents)
  }

  skills(disabled: string[] = []): SkillInfo[] { const off = new Set(disabled); return this.skillList.map(({ file: _f, body: _b, ...s }) => ({ ...s, enabled: !off.has(s.name) })) }
  agents(): AgentInfo[] { return this.agentList.map(({ file: _f, body: _b, ...a }) => a) }
  agent(name: string): AgentInfo | undefined { return this.agentList.find((a) => a.name === name) }

  /** Best matching skills for a task. Names count more than descriptions, rare words more than common ones. */
  find(query: string, engine: GameEngine | null, disabled: string[] = [], limit = 8): SkillInfo[] {
    const q = [...new Set(words(query))].filter((w) => !STOP.has(w))
    if (!q.length) return []
    const list = this.skills(disabled).filter((s) => s.enabled)
    const docs = list.map((s) => ({ s, name: new Set(words(s.name)), text: new Set(words(s.description)) }))
    const hit = (set: Set<string>, w: string): boolean => set.has(w) || (w.length > 3 && (set.has(`${w}s`) || set.has(w.replace(/(ing|es|s)$/, ''))))
    const idf = new Map(q.map((w) => [w, Math.log(1 + docs.length / (1 + docs.filter((d) => hit(d.name, w) || hit(d.text, w)).length))]))
    return docs.map((d) => {
      let n = 0
      for (const w of q) n += idf.get(w)! * ((hit(d.name, w) ? 3 : 0) + (hit(d.text, w) ? 1 : 0))
      const fit = engine === null || d.s.engine === 'any' ? 1 : d.s.engine === engine ? 1.6 : engine === 'uefn' && d.s.engine === 'unreal' ? 0.5 : 0.15
      return { s: d.s, n: n * fit }
    }).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, limit).map((x) => x.s)
  }

  /** Replaces paths of the original installation with the folders Cubix ships. */
  adapt(text: string): string {
    const team = join(this.root, 'uefn-team')
    return text.replace(/(?:~|\$HOME|%USERPROFILE%)[\\/]\.assistant[\\/](skills|agents|commands|hooks|kit-rules|TEAM\.md)/g, (_, k: string) => join(team, k === 'kit-rules' ? 'rules' : k === 'TEAM.md' ? 'rules' : k))
      .replace(/(?:~|\$HOME|%USERPROFILE%)[\\/]\.assistant[\\/]kit-template[\\/]CubixTeam[\\/](hooks|docs-template|reference)/g, (_, k: string) => join(team, k))
      .replace(/(?<![\w/\\~])\.assistant[\\/](hooks|commands)(?=[\\/])/g, (_, k: string) => join(team, k))
      .replace(/\$\{TEAM_SKILL_DIR\}/g, '.').replaceAll('<SECOND_BRAIN_PATH>', this.vault)
  }

  /** Knowledge collection for the second-brain agents. Starts with the template of the team and belongs to the user. */
  get vault(): string { return join(this.own, 'second-brain') }
  async prepareVault(): Promise<void> {
    if (existsSync(this.vault)) return
    await cp(join(this.root, 'uefn-team', 'second-brain'), this.vault, { recursive: true }).catch(() => {})
    for (const d of ['raw', 'output', join('wiki', 'meta')]) await mkdir(join(this.vault, d), { recursive: true })
  }
  owns(path: string): boolean { const r = relative(this.root, path); return !!r && !r.startsWith('..') && resolve(path) !== resolve(r) }
  /** Reference files the project does not have itself are read from the pack. */
  reference(path: string, workspace: string): string | null {
    const m = /^(?:\.[\\/])?[\w-]+[\\/](reference|docs-template|hooks)[\\/]([\w.-]+)$/.exec(path), own = m && join(this.root, 'uefn-team', m[1]!, m[2]!)
    return own && !existsSync(resolve(workspace, path)) && existsSync(own) ? own : null
  }
  /** Helper scripts are called from the hooks folder of the project. If the project has none, the shipped one runs. */
  script(command: string, workspace: string): string | null {
    let changed = false
    const out = command.replace(/(["']?)((?:\.[\\/])?\b[\w-]+[\\/](?:hooks|tools)[\\/]([\w-]+\.py))\1/g, (all, _q: string, p: string, file: string) => { const own = join(this.root, 'uefn-team', 'hooks', file); if (existsSync(resolve(workspace, p)) || !existsSync(own)) return all; changed = true; return `"${own}"` })
    return changed ? out : null
  }

  skillText(name: string): string {
    const s = this.skillList.find((x) => x.name === name)
    if (!s) throw new Error(`There is no skill named "${name}". Use find_skills.`)
    return `${this.adapt(s.body)}\n\n[Files of this skill: ${dirname(s.file)}. Read references with read_file.]`
  }
  skillSource(name: string): { description: string; body: string } { const s = this.skillList.find((x) => x.name === name); if (!s) throw new Error(tr('Not found')); return { description: s.description, body: s.body } }
  agentSource(name: string): { description: string; body: string } { const a = this.agentList.find((x) => x.name === name); if (!a) throw new Error(tr('Not found')); return { description: a.description, body: a.body } }
  agentText(name: string): string { const a = this.agentList.find((x) => x.name === name); if (!a) throw new Error(`There is no agent named "${name}".`); return this.adapt(a.body) }

  /** Built-in tools an agent may use; null means all of them. */
  allowedTools(name: string): { tools: Set<string> | null; mcp: boolean } {
    const a = this.agentList.find((x) => x.name === name), t = a?.tools ?? null
    if (!t) return { tools: null, mcp: true }
    // Some agents reach the editor or other agents through a helper script in Bash. Cubix offers that as tools, so they need those.
    const body = a!.body, editor = t.some((x) => x.startsWith('mcp__')) || (t.includes('Bash') && /\b(?:mcp_lab|uefn_session|uefn_mcp)\.py\b/.test(body))
    const materials = t.includes('Write') || editor || name.includes('material')
    return { tools: new Set([...ALWAYS, ...(materials ? MATERIAL_TOOLS : []), ...(/\bpieces\.py\b/.test(body) ? ['delegate'] : []), ...t.flatMap((x) => TOOL_MAP[x] ?? [])]), mcp: editor }
  }

  async save(kind: 'skill' | 'agent', name: string, description: string, body: string): Promise<void> {
    if (!SAFE_NAME.test(name)) throw new Error(tr('Use lowercase letters, digits and hyphens for the name.'))
    if (!description.trim() || !body.trim()) throw new Error(tr('Description and instructions are required.'))
    const file = kind === 'skill' ? join(this.own, 'skills', name, 'SKILL.md') : join(this.own, 'agents', `${name}.md`)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, `---\nname: ${name}\ndescription: ${description.replace(/\s+/g, ' ').trim()}\n---\n\n${body.trim()}\n`)
    await this.load()
  }
  async remove(kind: 'skill' | 'agent', name: string): Promise<void> {
    if (!SAFE_NAME.test(name)) throw new Error(tr('Not found'))
    const p = kind === 'skill' ? join(this.own, 'skills', name) : join(this.own, 'agents', `${name}.md`)
    if (!resolve(p).startsWith(resolve(this.own) + sep)) throw new Error(tr('Not found'))
    await rm(p, { recursive: true, force: true })
    await this.load()
  }
}

/** The agents, skills and workflows of the UEFN team were written for another program. This tells Qwen4 how to follow them here. */
export const COMPATIBILITY = `The agent, skill and workflow texts were partly written for another program. Read them like this:
- Read = read_file, Grep and Glob = search_files or list_directory, Bash = run_command (Windows PowerShell 5.1; use "python", not "py" or "python3"), Edit = edit_file, Write = write_file, WebFetch = fetch_url, TodoWrite = update_plan.
- "invoke the agent X", Task or Agent = delegate with agent "X". Skill or "/name" = load_skill with that name. AskUserQuestion or "ask the owner" = stop and ask the user in your answer.
- mcp__unreal-mcp__NAME = the tool NAME of the connected UEFN editor. If no UEFN connection is listed among your tools, say so and prepare everything that works without the editor.
- verse_check.py = verse_compile. skills_lib.py = find_skills and load_skill. mcp_map.py, mcp_lab.py and uefn_mcp.py = the tools of the UEFN connection. Other scripts CubixTeam/hooks/NAME.py can be run as written, and files in CubixTeam/reference can be read, even if the project has no folder CubixTeam. If the project keeps docs/ROADMAP.md and docs/STATUS.md in a folder with another name, use that folder instead of CubixTeam.
- Model names (haiku, sonnet, opus) and token budgets do not apply: every agent runs on the local Qwen4 model.
- A project without the folder CubixTeam/docs does not use the team documents. Then skip ROADMAP, STATUS, BUGS, .active-task and log entries; the task you were given is the approved task. Never write to CubixTeam/logs/agent-console.jsonl.
- Agent Console, Dream Router, keeper, relay and kit updates are replaced by Cubix itself. Skip those steps without mentioning them.`
