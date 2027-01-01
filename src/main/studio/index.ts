import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Database } from '../core/db.ts'
import type { Chat, McpServerConfig, Project } from '../../shared/types.ts'
import type { AgentInfo, GameEngine, GameProject, VerseResult } from '../../shared/studio.ts'
import { searchFiles, type Tool } from '../core/tools.ts'
import { Graphs, type GraphDeps } from './graph.ts'
import { Materials, type MaterialsDeps } from './materials.ts'
import { COMPATIBILITY, Packs } from './packs.ts'
import { detectEngine, sourceState, teamFolder } from './projects.ts'
import { studioTools } from './tools.ts'
import { findDigests, findSet, logicProblems, VerseApi } from './verse.ts'
import { compileVerse, findCompiler } from './verse-compiler.ts'
import { UefnGuard, type Verdict, openProject, sameProject, shortToolsets } from './uefn.ts'

export const STUDIO_AGENT = 'studio'
export interface StudioDeps { db: Database; packs: string; own: string; materials: MaterialsDeps; graphs: GraphDeps; /** Where the UEFN editor keeps its API digests */ digests: string; /** Where Epic's Verse language server may be */ compiler: { extensions: string; packages: string[] }; has: (f: 'materials' | 'graph') => boolean }

/** Joins skills, agents, materials, project graphs and the UEFN connection, and offers them to the assistant. */
export class Studio {
  readonly packs: Packs
  readonly materials: Materials
  readonly graphs: Graphs
  readonly guard: UefnGuard
  private readonly all: (Tool & { needs?: 'materials' | 'graph' })[]
  private readonly d: StudioDeps
  private readonly engines = new Map<string, { engine: GameEngine; at: number }>()
  constructor(d: StudioDeps) {
    this.d = d
    this.packs = new Packs(d.packs, d.own)
    this.materials = new Materials(d.materials)
    this.graphs = new Graphs(d.graphs)
    this.guard = new UefnGuard(join(d.packs, 'uefn-team'))
    this.all = studioTools({ packs: this.packs, materials: this.materials, graphs: this.graphs, disabled: () => d.db.settings().disabledSkills, engine: (f) => this.engine(f), has: d.has, verse: (f) => this.verse(f), compile: (f) => this.compileText(f) })
  }
  tools(): Tool[] { return this.all.filter((t) => !t.needs || this.d.has(t.needs)) }
  private readonly apis = new Map<string, Promise<VerseApi | null>>()
  verse(folder: string): Promise<VerseApi | null> {
    let a = this.apis.get(folder)
    if (!a) { a = findDigests(this.d.digests, folder).then((t) => (t.some(Boolean) ? new VerseApi(t) : null)); this.apis.set(folder, a); void a.then((x) => { if (!x) this.apis.delete(folder) }) }
    return a
  }
  /** Analyses all Verse files of a project with Epic's own compiler front end, without the editor. */
  async compile(folder: string): Promise<VerseResult> {
    const api = await this.verse(folder), exe = await findCompiler(this.d.compiler.extensions, this.d.compiler.packages), set = await findSet(this.d.digests, folder)
    if (!api || !exe || !set?.vproject) return { state: 'none' }
    const content = join(folder, 'Content'), found = await compileVerse(exe, { file: set.vproject, same: set.same }, existsSync(content) ? content : folder)
    return found ? { state: 'done', build: api.build, files: (await sourceState(folder)).verse, found: found.sort((a, b) => Number(b.error) - Number(a.error)) } : { state: 'none' }
  }
  async compileText(folder: string): Promise<string> {
    const r = await this.compile(folder).catch(() => ({ state: 'none' as const }))
    if (r.state === 'none') return ''
    const errors = r.found.filter((x) => x.error), list = r.found.slice(0, 20).map((x) => `${x.error ? 'error' : 'warning'} ${x.file}:${x.line}: ${x.message.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')
    return errors.length ? `[Verse compiler ${r.build}: ${errors.length} errors in this project. The code does not compile. Fix every error; further errors can appear once syntax errors are gone. You are not finished while errors remain.]\n${list}${verseHints(list) ? `\nHow to fix this:\n${verseHints(list)}` : ''}` : `[Verse compiler ${r.build}: no errors.${list ? `\n${list}` : ''}]`
  }
  /** Complete Verse examples in a document are compiled in a temporary folder, because others copy them. */
  private async examples(text: string): Promise<string> {
    const code = verseExamples(text); if (!code.length) return ''
    const dir = await mkdtemp(join(tmpdir(), 'cubix-example-'))
    try {
      for (const [i, c] of code.entries()) { await mkdir(join(dir, 'Content', `example_${i + 1}`), { recursive: true }); await writeFile(join(dir, 'Content', `example_${i + 1}`, 'code.verse'), c) }
      const found = await this.compileText(dir)
      return found ? `\n[The ${code.length} Verse examples of this document were checked.]\n${found}` : ''
    } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}) }
  }
  /** Runs after an agent has written a file and adds mistakes to the result, so that the agent corrects them. */
  async review(folder: string, path: string): Promise<string> {
    if (/\.md$/i.test(path)) return this.examples(await readFile(path, 'utf8'))
    if (!/\.verse$/i.test(path)) return ''
    const api = await this.verse(folder)
    const compiled = await this.compileText(folder)
    if (compiled && !/ errors in this/.test(compiled)) { const logic = logicProblems(await readFile(path, 'utf8')); return `\n${compiled}${logic.length ? `\nIt compiles, but this does not work as intended, fix it:\n${logic.join('\n')}` : ''}` }
    if (!api) return '\n[Not checked against the Verse API: no UEFN API files on this computer. Names of devices and members are unconfirmed.]'
    const own = new Set<string>()
    for (const m of (await searchFiles(folder, '^\\s*[A-Za-z_]\\w*(<[^>]*>)*\\s*:=\\s*(class|interface|struct|enum)', '*.verse', AbortSignal.timeout(10_000))).matchAll(/:\d+: ([A-Za-z_]\w*)/g)) own.add(m[1]!)
    const bad = api.check(await readFile(path, 'utf8'), own)
    if (compiled) return `\n${compiled}${bad.length ? `\nHints:\n${bad.join('\n')}` : ''}`
    return bad.length ? `\n[Check against the official Verse API ${api.build}: ${bad.length} problems. Fix all of them, look up names with verse_api.]\n${bad.join('\n')}` : `\n[Check against the official Verse API ${api.build}: no invented names or foreign syntax found. Only a build in UEFN proves that it compiles.]`
  }
  async engine(folder: string): Promise<GameEngine> {
    const c = this.engines.get(folder)
    if (c && Date.now() - c.at < 30_000) return c.engine
    const engine = await detectEngine(folder)
    this.engines.set(folder, { engine, at: Date.now() })
    return engine
  }
  async projects(): Promise<GameProject[]> {
    return Promise.all(this.d.db.projects().filter((p): p is Project & { folder: string } => !!p.folder && existsSync(p.folder)).map(async (p) => ({
      id: p.id, name: p.name, folder: p.folder, engine: await this.engine(p.folder), verseFiles: (await sourceState(p.folder)).verse, teamSetup: !!teamFolder(p.folder), graph: await this.graphs.state(p.id, p.folder)
    })))
  }
  /** Reading calls of the UEFN editor run without a question, known crashers never run, everything else asks. */
  check(server: McpServerConfig, tool: string, args: Record<string, unknown>): Verdict { return UefnGuard.is(server) ? this.guard.check(tool, args) : { allow: false } }
  /** The editor works on whatever project is open there. Changes are refused if that is not the project of this chat. */
  async checkProject(server: McpServerConfig, folder: string, info: () => Promise<{ text: string; isError: boolean }>): Promise<string | null> {
    if (!UefnGuard.is(server) || (await this.engine(folder)) !== 'uefn') return null
    const r = await info().catch(() => null), open = r && !r.isError ? openProject(r.text) : null
    return open && !sameProject(open, folder) ? `The UEFN editor has another project open: "${open.name}" (${open.content}). This chat works on ${folder}. Nothing was changed. Ask the user to open the right project in UEFN; do not open or close projects yourself.` : null
  }
  /** The editor only finds a tool if its toolset is named separately. Fills it in from "Toolset.Tool". */
  complete(server: McpServerConfig, tool: string, args: Record<string, unknown>): Record<string, unknown> {
    const name = args['tool_name']
    if (!UefnGuard.is(server) || tool !== 'call_tool' || typeof name !== 'string' || args['toolset_name'] || name.split('.').length < 3) return args
    return { ...args, toolset_name: name.slice(0, name.lastIndexOf('.')) }
  }
  busy(server: McpServerConfig, text: string): boolean { return UefnGuard.is(server) && /^Not run: the Unreal Editor is running a slow task/.test(text) }
  /** Learns from the editor's own descriptions and shortens long lists. */
  observe(server: McpServerConfig, tool: string, text: string): string {
    if (!UefnGuard.is(server)) return text
    if (tool === 'describe_tools' || tool === 'describe_toolsets') this.guard.learn(text)
    if (tool === 'list_toolsets') return shortToolsets(text)
    const help = tool === 'call_tool' && text.includes('"severity":"Error"') ? verseHints(text) : ''
    return help ? `${text}\n\nHow to fix this:\n${help}` : text
  }

  active(chat: Chat): boolean { return chat.agent !== null }
  agentInfo(name: string): AgentInfo { const a = this.packs.agent(name); if (!a) throw new Error(`There is no agent named "${name}". Available: ${this.packs.agents().map((x) => x.name).join(', ')}`); return a }

  /** Instructions for a studio chat: the project, the matching skills and the team. "keywords" are English words for the current task. */
  async instructions(chat: Chat, workspace: string, keywords: string): Promise<string> {
    const engine = await this.engine(workspace), out: string[] = []
    const skills = this.packs.find(keywords, engine === 'other' ? null : engine, this.d.db.settings().disabledSkills, 8)
    if (chat.agent === STUDIO_AGENT) out.push(`You lead the Cubix Game Development Studio. Project type: ${engine}.
Work like this:
1. Plan with update_plan. If important design decisions are open, make sensible choices and state them; ask only when the result would otherwise be wrong.
2. Load the matching skills with load_skill before specialized work and follow them.
3. Give clearly separated special tasks to an agent with delegate. Describe the task completely: the agent sees only your text and the project.
4. Use project_graph to understand an existing project before reading many files.
5. Create materials with material_search and material_create, then hand them over with material_to_project. A plausible look is enough: at most three attempts for one material, then use the best one and go on with the other steps.
6. Check results: read files again, run tests, let a reviewing agent look at larger changes, fix what it finds.
7. End with what is finished, what was checked, what is missing and what only the user can do in the engine's editor.`)
    else if (chat.agent) out.push(`You work as the specialist "${chat.agent}". Project type: ${engine}. Your instructions:\n\n${this.packs.agentText(chat.agent)}`)
    if (skills.length) out.push(`Skills that match this task (load with load_skill, more with find_skills):\n${skills.map((s) => `- ${s.name}: ${s.description.slice(0, 160)}`).join('\n')}`)
    if (chat.agent === STUDIO_AGENT) {
      const all = this.packs.agents(), main = all.filter((a) => a.source === 'own' || engine === 'uefn' || engine === 'unreal' || GENERAL.has(a.name)), rest = all.filter((a) => !main.includes(a))
      out.push(`Agents for delegate:\n${main.map((a) => `- ${a.name}: ${a.description.split(/(?<=\.)\s/)[0]!.slice(0, 150)}`).join('\n')}${rest.length ? `\nMore agents, mainly for Fortnite: ${rest.map((a) => a.name).join(', ')}` : ''}`)
    }
    if (engine === 'uefn') out.push(VERSE_RULES)
    if (engine === 'uefn') out.push('New UEFN projects can only be created in the UEFN editor, and only the editor compiles Verse. Never claim that Verse code compiles unless a build through the UEFN connection has confirmed it. Toolset names of the editor change between releases, for example VerseToolset is now SolarisEditor.VerseSourceEditorSubsystem: take the names from list_toolsets, and read the schema with describe_tools before the first call of a tool. Write and change Verse files with write_file and edit_file directly in the folder Content (Content/my_device.verse), because Cubix checks them right away; then build with BuildAll of the editor.')
    out.push(COMPATIBILITY)
    return out.join('\n\n')
  }
  /** Skills for a Craft Studio task; agents of the game team can be called with delegate. */
  async craftInstructions(workspace: string, keywords: string): Promise<string> {
    const engine = await this.engine(workspace), skills = this.packs.find(keywords, engine === 'other' ? null : engine, this.d.db.settings().disabledSkills, 6)
    return `${skills.length ? `Skills that match this task (load with load_skill before specialized work):\n${skills.map((s) => `- ${s.name}: ${s.description.slice(0, 140)}`).join('\n')}\n\n` : ''}${engine === 'uefn' ? VERSE_RULES : ''}`
  }
  async delegatePrompt(name: string, task: string, folder: string): Promise<string> {
    const engine = await this.engine(folder), skills = this.packs.find(task, engine === 'other' ? null : engine, this.d.db.settings().disabledSkills, 5)
    return `You are the agent "${name}" in the Cubix Game Development Studio. Carry out exactly the task you are given and finish with a short report: result, changed files, checks, open points. You cannot ask questions; state open questions in the report.\n\n${this.packs.agentText(name)}\n\n${skills.length ? `Skills that may help (load_skill): ${skills.map((s) => s.name).join(', ')}\n\n` : ''}${engine === 'uefn' ? `${VERSE_RULES}\n\n` : ''}${COMPATIBILITY}`
  }
}
/** Compact, correct Verse. Small models otherwise mix in Python, Kotlin and invented device names. */
/** Compiles without errors; tests/e2e/verse.ts checks that with Epic's compiler. */
export const VERSE_EXAMPLE = `using { /Fortnite.com/Devices }
using { /Verse.org/Simulation }
my_device := class(creative_device):
    @editable
    Button : button_device = button_device{}
    @editable
    Hud : hud_message_device = hud_message_device{}
    var Scores : [player]int = map{}
    var Leader : ?player = false
    var Busy : logic = false
    ScoreText<localizes>(A : agent, N : int) : message = "{A}: {N}"
    OnBegin<override>()<suspends> : void =
        Button.InteractedWithEvent.Subscribe(OnPressed)
        loop:
            Sleep(1.0)
    OnPressed(Agent : agent) : void =
        if (P := player[Agent], not Busy?):
            set Busy = true
            set Leader = option{P}
            AddPoint(P)
    AddPoint(P : player) : void =
        Old := if (N := Scores[P]) then N else 0
        if (set Scores[P] = Old + 1) {}
        Hud.Show(P, ScoreText(P, Old + 1))
        if (Old + 1 >= 5):
            spawn{ Finish() }
        else if (L := Leader?):
            Print("Still leading")
    Finish()<suspends> : void =
        for (I := 0..9):
            Print("{10 - I}")
            Sleep(1.0)
        set Busy = false`
const VERSE_RULES = `Verse rules. Your memory of the Verse API is unreliable: look up every device and type with verse_api before you use it, and never invent names. This example compiles:
${VERSE_EXAMPLE}
- Failable expressions ([] calls, map access, ? options) stand inside if (...). Compare with = and <>; combine with and, or, not.
- Test a logic variable with ? inside if: if (Busy?), if (not Busy?).
- Events of type listenable(?agent) call the handler with MaybeAgent : ?agent; unpack with if (Agent := MaybeAgent?).
- Text for the player is of type message. Players have no function for their name: pass the agent to the message as above, {A} shows the name. The declaration needs the specifier <localizes>, exactly like ScoreText<localizes>(...) : message = "..." above; only the call goes without it: ScoreText(P, 1).
- Setting a plain variable cannot fail and stands on its own line, never inside if (...).
- Ranges only count up, both ends included. 5..1 runs zero times and the compiler does not report it. To show 5, 4, 3, 2, 1 write for (I := 0..4) and use 5 - I. Check the first and the last value of every loop.
- There is no for (start; condition; step): it compiles but never runs.
- Every block needs at least one expression; a comment alone is not enough.
- Events have no Unsubscribe: keep Sub := Event.Subscribe(Handler) and call Sub.Cancel().
- spawn{ F() } has single braces and only takes functions with <suspends>. No null, no ++.`
/** Code blocks of a document that contain a whole class. */
export function verseExamples(text: string): string[] {
  return [...text.matchAll(/^```verse[^\n]*\n([\s\S]*?)^```/gim)].map((m) => m[1]!).filter((c) => /:=\s*class/.test(c)).slice(0, 8)
}
/** Compiler messages that small models misread, with the actual cause. */
export function verseHints(text: string): string {
  const out: string[] = []
  if (/type message|:message/.test(text) && /\[\]char/.test(text)) out.push('- Text for the player: declare a function in the class with the specifier <localizes>, for example DoorText<localizes>(N : int) : message = "Opens in {N}", and call it as DoorText(3). A plain string is never a message, and without <localizes> the declaration fails with exactly this error.')
  const say = (found: RegExp, hint: string): void => { if (found.test(text)) out.push(`- ${hint}`) }
  say(/Unknown identifier `(text|str|String)`/, 'The type for text is string: Log(Message : string) : void = Print(Message).')
  say(/type player, but this argument is .{0,40}type agent/, 'Events deliver an agent, maps per player need a player. Convert once and use the result from then on: if (P := player[Agent]): ...')
  say(/no_rollback/, 'Inside if (...), not and other conditions only functions with <transacts> may be called. Declare your own helper with it: GetScore(P : player)<transacts> : int = ... A yes/no helper is easiest without a function: compare directly, if (Score >= Target).')
  say(/must be called with square brackets|'decides' effect/, 'A function with <decides> is called with square brackets inside a condition: if (IsDone[P]): ... It is declared as IsDone(P : player)<decides><transacts> : void = Score >= Target.')
  say(/can fail in the operand of 'not'/, 'not needs something that can fail: a comparison, a map lookup or a <decides> function called with [].')
  say(/`ToString` matches the provided arguments \(:(player|agent)\)/, 'Players have no name as text. Leave the player out of log lines, or show the name to players with a message function that takes the agent.')
  return out.join('\n')
}
/** Agents that also make sense outside of UEFN. */
const GENERAL = new Set(['intent-gate', 'compliance-reviewer', 'release-gate', 'codebase-auditor', 'qa-regression', 'intent-reviewer', 'planner-docs', 'coder', 'Explore'])
