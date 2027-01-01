import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { Assistant, innerTool } from '../src/main/core/assistant.ts'
import { Database } from '../src/main/core/db.ts'
import type { ChatRequest, Completion } from '../src/main/core/llm.ts'
import { McpHub } from '../src/main/core/mcp.ts'
import { searchFiles } from '../src/main/core/tools.ts'
import { attempts } from '../src/main/studio/tools.ts'
import { Studio, verseExamples, verseHints } from '../src/main/studio/index.ts'
import { frontmatter, Packs } from '../src/main/studio/packs.ts'
import { createProject, detectEngine, setupTeam } from '../src/main/studio/projects.ts'
import { findDigests, logicProblems, VerseApi } from '../src/main/studio/verse.ts'
import { openProject, sameProject, shortToolsets, UefnGuard } from '../src/main/studio/uefn.ts'
import type { ChatEvent } from '../src/shared/types.ts'

const PACKS = resolve('resources/gamedev/packs'), PORT = 18000 + (process.pid % 1000)
let dir: string, packs: Packs, server: ChildProcess
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cubix-studio-'))
  packs = new Packs(PACKS, join(dir, 'own')); await packs.load()
  server = spawn(process.execPath, ['tests/fixtures/uefn-server.mjs', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((r) => server.stdout!.once('data', r))
})
afterAll(async () => { server.kill(); await rm(dir, { recursive: true, force: true }) })

test('all bundled skills and agents load with name and description', () => {
  const s = packs.skills(), a = packs.agents()
  expect(s.length).toBeGreaterThan(180); expect(a.length).toBe(35)
  expect(s.filter((x) => !x.name || !x.description).map((x) => x.name)).toEqual([])
  expect(a.filter((x) => !x.name || !x.description).map((x) => x.name)).toEqual([])
  for (const x of s) expect(packs.skillText(x.name).length).toBeGreaterThan(100)
})
test('frontmatter reads quoted and folded values', () => {
  expect(frontmatter('---\nname: "a"\ndescription: >\n  one\n  two\n---\nbody')).toEqual({ meta: { name: 'a', description: 'one two' }, body: 'body' })
  expect(frontmatter('no frontmatter').meta).toEqual({})
})
test('skill search prefers the engine of the project', () => {
  const godot = packs.find('tilemap 2d level', 'godot').map((s) => s.name), unity = packs.find('tilemap 2d level', 'unity').map((s) => s.name)
  expect(godot.slice(0, 3).join()).toMatch(/godot/); expect(unity.slice(0, 3).join()).toMatch(/unity/)
  const uefn = packs.find('verse timer elimination score', 'uefn')
  expect(uefn[0]!.engine).toBe('uefn')
  expect(packs.find('verse', 'uefn', ['verse-patterns']).some((s) => s.name === 'verse-patterns')).toBe(false)
  expect(packs.find('', 'uefn')).toEqual([])
})
test('own skills are saved, found, replace bundled ones and can be removed', async () => {
  await packs.save('skill', 'my-lasers', 'Laser grid puzzles', 'Do it like this.')
  expect(packs.find('laser grid', null)[0]!.name).toBe('my-lasers')
  const original = packs.skillSource('level-design').body
  await packs.save('skill', 'level-design', 'Mine', 'My version'); expect(packs.skillSource('level-design').body.trim()).toBe('My version')
  await packs.remove('skill', 'level-design'); expect(packs.skillSource('level-design').body).toBe(original)
  await expect(packs.save('skill', '../evil', 'x', 'y')).rejects.toThrow(); await expect(packs.remove('skill', '..')).rejects.toThrow()
})
test('agents only get the tools of their original definition', () => {
  const r = packs.allowedTools('compliance-reviewer')
  expect(r.mcp).toBe(false); expect(r.tools!.has('run_command')).toBe(false); expect(r.tools!.has('read_file')).toBe(true)
  expect(packs.allowedTools('coder').tools).toBe(null)
})
test('no text points to the original installation after adapting', () => {
  for (const a of packs.agents()) expect(packs.agentText(a.name)).not.toMatch(/~[\\/]\.assistant[\\/](skills|hooks|agents)/)
})
test('engine detection, project creation and team documents', async () => {
  const g = await createProject('godot', 'My: Game', dir), w = await createProject('web', 'Web', dir)
  expect(await detectEngine(g)).toBe('godot'); expect(await detectEngine(w)).toBe('web'); await expect(createProject('web', 'Web', dir)).rejects.toThrow()
  const u = join(dir, 'Island'); await mkdir(join(u, 'CubixTeam', 'docs-template'), { recursive: true }); await writeFile(join(u, 'Island.uefnproject'), '{}'); await writeFile(join(u, 'CubixTeam', 'docs-template', 'SPEC.md'), 'mine')
  expect(await detectEngine(u)).toBe('uefn')
  await setupTeam(u, join(PACKS, 'uefn-team'))
  expect(await readFile(join(u, 'CubixTeam', 'docs-template', 'SPEC.md'), 'utf8')).toBe('mine'); expect((await readdir(join(u, 'CubixTeam', 'docs'))).length).toBeGreaterThan(3)
  await expect(setupTeam(u, join(PACKS, 'uefn-team'))).rejects.toThrow()
})
test('UEFN guard: reads pass, writes ask, crashers are blocked', () => {
  const guard = new UefnGuard(join(PACKS, 'uefn-team'))
  const cls = (JSON.parse(readFileSync(join(PACKS, 'uefn-team/data/mcp-tool-class.json'), 'utf8')) as { tools: Record<string, string> }).tools
  const avoid = Object.keys((JSON.parse(readFileSync(join(PACKS, 'uefn-team/data/mcp-avoid.json'), 'utf8')) as { avoid: object }).avoid)
  const ask = (k: string) => { const i = k.lastIndexOf('/'); return guard.check('call_tool', { toolset_name: k.slice(0, i), tool_name: k.slice(i + 1) }) }
  for (const k of avoid) expect(ask(k).deny, k).toBeTruthy()
  for (const [k, v] of Object.entries(cls)) if (v !== 'read') expect(ask(k).allow, k).toBe(false)
  expect(Object.entries(cls).filter(([k, v]) => v === 'read' && ask(k).allow).length).toBeGreaterThan(50)
  expect(guard.check('call_tool', { tool_name: 'something.unknown' }).allow).toBe(false); expect(guard.check('list_toolsets', {}).allow).toBe(true)
  expect(UefnGuard.is({ id: '', name: '', transport: 'http', url: 'http://evil.example:8000/mcp', enabled: true, policies: {} })).toBe(false)
})
test('UEFN: learns new tools from the editor and recognises the open project', async () => {
  const guard = new UefnGuard(join(PACKS, 'uefn-team')), ask = (s: string, t: string) => guard.check('call_tool', { toolset_name: s, tool_name: t }).allow, tool = (name: string, accessMode: string) => ({ name, annotations: { accessMode } })
  expect(ask('SolarisEditor.NewSubsystem', 'ReadFile')).toBe(false)
  guard.learn(JSON.stringify({ toolsets: { a: { tools: [tool('SolarisEditor.NewSubsystem.ReadFile', 'read'), tool('SolarisEditor.NewSubsystem.WriteFile', 'write'), tool('X.VerseToolset.WriteFile', 'read')] } } })); guard.learn('no json')
  expect(ask('SolarisEditor.NewSubsystem', 'ReadFile')).toBe(true); expect(ask('SolarisEditor.NewSubsystem', 'WriteFile')).toBe(false); expect(ask('X.VerseToolset', 'WriteFile')).toBe(false)
  const p = openProject(JSON.stringify({ returnValue: { name: 'A', contentDirectory: 'C:/P/a/Content', bIsActive: true } }))!
  expect(sameProject(p, 'C:\\P\\A')).toBe(true); expect(sameProject(p, 'C:\\P\\B')).toBe(false); expect(openProject('x')).toBeNull(); expect(openProject('{"returnValue":{"bIsActive":false}}')).toBeNull()
  const w0 = await world([]), u = { id: '', name: '', transport: 'http' as const, url: 'http://127.0.0.1:8000/mcp', enabled: true, policies: {} }
  expect(w0.studio.complete(u, 'call_tool', { tool_name: 'A.B.Tool' })).toEqual({ tool_name: 'A.B.Tool', toolset_name: 'A.B' }); expect(w0.studio.complete(u, 'call_tool', { tool_name: 'Tool' })).toEqual({ tool_name: 'Tool' }); expect(w0.studio.complete({ ...u, url: 'http://x' }, 'call_tool', { tool_name: 'A.B.Tool' })).toEqual({ tool_name: 'A.B.Tool' })
  expect(w0.studio.observe(u, 'call_tool', '{"severity":"Error","message":"This function returns a value of type message, but the result is []char."}')).toMatch(/<localizes>/); expect(w0.studio.busy(u, 'Not run: the Unreal Editor is running a slow task, which')).toBe(true); w0.db.close()
  expect(innerTool({ toolset_name: 'A.B', tool_name: 'A.B.C' })).toBe(' A.B.C'); expect(innerTool({ toolset_name: 'A.B', tool_name: 'C' })).toBe(' A.B.C'); expect(innerTool({ x: 1 })).toBe('')
  expect(shortToolsets(`- a.b: One.\nmore\n- c.d: ${'x'.repeat(400)}`).split('\n').map((l) => l.length)).toEqual([11, 171])
  const w = await world([]), dirB = join(dir, 'B'); await mkdir(dirB, { recursive: true }); await writeFile(join(dirB, 'B.uefnproject'), '{}')
  const c = { id: '', name: '', transport: 'http' as const, url: 'http://127.0.0.1:8000/mcp', enabled: true, policies: {} }, info = (d: string) => async () => ({ text: JSON.stringify({ returnValue: { name: 'O', contentDirectory: d, bIsActive: true } }), isError: false })
  expect(await w.studio.checkProject(c, dirB, info('C:/Other/Content'))).toMatch(/another project open: "O"/); expect(await w.studio.checkProject(c, dirB, info(join(dirB, 'Content')))).toBeNull(); expect(await w.studio.checkProject(c, dirB, async () => { throw new Error('x') })).toBeNull(); w.db.close()
})
test('search_files finds names and lines and skips generated folders', async () => {
  const p = join(dir, 'search'); await mkdir(join(p, 'a', 'node_modules'), { recursive: true })
  await writeFile(join(p, 'a', 'x.verse'), 'one\nOnBegin<override>()\n'); await writeFile(join(p, 'a', 'y.cs'), 'OnBegin'); await writeFile(join(p, 'a', 'node_modules', 'z.verse'), 'OnBegin')
  const s = new AbortController().signal
  expect(await searchFiles(p, 'OnBegin<', '*.verse', s)).toBe(`${join('a', 'x.verse')}:2: OnBegin<override>()`)
  expect((await searchFiles(p, '', '*.{verse,cs}', s)).split('\n').length).toBe(2); expect(await searchFiles(p, 'missing', '*', s)).toMatch(/No matches/)
  expect(await searchFiles(p, '(', '*', s)).toMatch(/x\.verse/)
})

const DIGEST = `# Generated from build: ++Test-1
# Verse path: /Fortnite.com
Devices<public> := module:
    # Verse path: /Fortnite.com/Devices
    using {/Verse.org/Simulation}
    base_device<public> := class<abstract>():
        # Shows it.
        Show<public>():void = external {}

    # Counts things.
    counter_device<public> := class<concrete><final>(base_device):
        CountEvent<public>:listenable(?agent) = external {}
        (/Fortnite.com/Devices/counter_device:)Reset<public>():void = external {}
`
const GOOD = `using { /Fortnite.com/Devices }
my_thing := class(creative_device):
    @editable
    Counter : counter_device = counter_device{}
    var Scores : [player]int = map{}
    OnBegin<override>()<suspends> : void =
        Counter.CountEvent.Subscribe(OnCount)
        Counter.Show() # if (a != b) in a comment is fine
        Print("a != null")
        if (Scores[P] >= 5, X <> Y):
            set Total += 1
`
test('Verse API: index, lookup, and check without false alarms', async () => {
  const root = join(dir, 'vp'), base = join(root, 'Island', 'Digests', 'BuiltIn', 'Fortnite'); await mkdir(base, { recursive: true }); await writeFile(join(base, 'Fortnite.digest.verse'), DIGEST)
  const api = new VerseApi(await findDigests(root, 'C:/x/Island'))
  expect(api.build).toBe('++Test-1'); expect(api.describe('counter')).toMatch(/using \{ \/Fortnite\.com\/Devices \}[\s\S]*CountEvent[\s\S]*Reset[\s\S]*inherited: Show/); expect(api.describe('Reset')).toMatch(/counter_device/)
  expect(api.check(GOOD, new Set(['creative_device']))).toEqual([])
  const bad = api.check('/* x */\nusing { /Fortnite.com/Nope }\nC : counter_device = counter_device{}\nD : counter_manager = nil\nC.Foo()\nif (A == B && C != D):\nvar M : map<player, int> = x\nX.E += OnThing\n@editable\nZ : counter_device\n').join('\n')
  for (const t of ['comments start', 'Nope does not exist', 'counter_manager does not exist', 'no nil', 'no member Foo', 'single =', 'words and', 'not equal', 'wrong container', 'Event.Subscribe', 'needs a default']) expect(bad).toContain(t)
  expect(logicProblems('for (I := 1..10):\nfor (I := 0..N):\nfor (I := 10..1):\nfor (I := Max..1): # x\nfor (I := 9; I >= 0; I = I - 1):\nfor (I := 0..2) { F(1); Sleep(0.1); G() }\n').map((x) => x.slice(0, 6))).toEqual(['line 3', 'line 4', 'line 5'])
  const more = api.check('Win(P : player) : void =\n    x\nGo()<suspends> : void =\n    spawn{ Win(P) }\n    spawn{ Go() }\n    spawn{{ Go() }}\n    E.Unsubscribe(F)\n    H.Show(Text<localizes>(1))\n    if (set W = P):\n    if (set M[K] = 1) {}\nText<localizes>(N : int) : message = "{N}"\n')
  expect(more.map((x) => /^line (\d+)/.exec(x)![1])).toEqual(['6', '7', '8', '9', '4'])
  expect(await findDigests(join(dir, 'none'), 'x')).toEqual([])
})
test('a written Verse file is checked and the agent sees the problems', async () => {
  const w = await world([() => call('write_file', { path: 'a.verse', content: 'X : foo_device = nil\n' }), () => ({ content: 'ok' })], join(dir, 'vp'))
  const c = w.db.createChat('agent', null, 'studio'); await w.a.send(c.id, 'los', [], 'off')
  expect(w.db.messages(c.id).find((m) => m.role === 'tool')!.content).toMatch(/2 problems[\s\S]*foo_device does not exist/); expect(names(w.requests[0]!)).toEqual(expect.arrayContaining(['verse_api', 'verse_compile'])); w.db.close()
})

// ---- the assistant with studio, agents and a stand-in for the UEFN editor ----
const reply = (p: Partial<Completion>): Completion => ({ content: '', reasoning: '', toolCalls: [], finish: 'stop', stats: { promptTokens: 1, outputTokens: 1, tokensPerSecond: 1, ms: 1 }, ...p })
const call = (name: string, args: object): Partial<Completion> => ({ toolCalls: [{ id: name, name, arguments: JSON.stringify(args) }] })
async function world(script: ((r: ChatRequest) => Partial<Completion>)[], digests = '') {
  const db = new Database(':memory:'), hub = new McpHub(), events: ChatEvent[] = [], requests: ChatRequest[] = [], ws = await mkdtemp(join(dir, 'ws-'))
  await writeFile(join(ws, 'Island.uefnproject'), '{}')
  const no = async (): Promise<null> => null
  const studio = new Studio({ digests, compiler: { extensions: join(dir, 'none'), packages: [] }, db, packs: PACKS, own: join(dir, 'own2'), has: () => false, materials: { program: no, library: join(dir, 'mat'), helper: '', exclusive: (f) => f(), changed: () => {} }, graphs: { python: no, dir: join(dir, 'graphs'), script: '' } })
  await studio.packs.load()
  const a: Assistant = new Assistant({
    studio, db, mcp: hub, workspace: async () => ws, trash: async () => {}, media: () => null, contextTokens: () => 100_000,
    emit: (e) => { events.push(e); if (e.type === 'approval') setTimeout(() => a.decide(e.approval.id, 'once')) },
    llm: { status: { contextTokens: 100_000 }, chat: async (r) => { if (r.maxTokens === 24 || r.maxTokens === 80) return reply({ content: 'verse timer' }); requests.push(r); const s = script.shift(); if (!s) throw new Error('script is empty'); return reply(s(r)) } }
  } as ConstructorParameters<typeof Assistant>[0])
  return { db, studio, hub, events, requests, ws, a }
}
const names = (r: ChatRequest): string[] => (r.tools ?? []).map((t) => t.function.name)
test('studio lead sees skills and team, delegates, and the agent works with its own tools', async () => {
  const w = await world([
    () => call('delegate', { agent: 'coder', task: 'Write hello.verse' }), () => call('write_file', { path: 'hello.verse', content: 'hi' }), () => ({ content: 'Wrote it' }),
    () => call('delegate', { agent: 'compliance-reviewer', task: 'Check' }), () => call('run_command', { command: 'echo no' }), () => ({ content: 'PASS' }), () => ({ content: 'All done' })
  ])
  const c = w.db.createChat('agent', null, 'studio')
  await w.a.send(c.id, 'Baue einen Timer', [], 'off')
  const sys = String(w.requests[0]!.messages[0]!.content)
  expect(sys).toMatch(/Project type: uefn/); expect(sys).toMatch(/verse-patterns/); expect(sys).toMatch(/- coder:/)
  expect(await readFile(join(w.ws, 'hello.verse'), 'utf8')).toBe('hi')
  expect(w.events.filter((e) => e.type === 'approval').length).toBe(1)
  expect(names(w.requests[4]!)).not.toContain('run_command')
  expect(JSON.stringify(w.requests[5]!.messages)).toMatch(/not available to this agent/)
  const t = w.db.messages(c.id).filter((m) => m.role === 'tool')
  expect(t.map((m) => m.isError)).toEqual([false, false]); expect(t[1]!.content).toMatch(/PASS/); w.db.close()
})
test('agents cannot nest without end and unknown agents are reported', async () => {
  const w = await world([() => call('delegate', { agent: 'nobody', task: 'x' }), () => call('delegate', { agent: 'coder', task: 'x' }), () => call('delegate', { agent: 'coder', task: 'y' }), (r) => { expect(names(r)).not.toContain('delegate'); return { content: 'deep' } }, () => ({ content: 'mid' }), () => ({ content: 'end' })])
  const c = w.db.createChat('agent', null, 'studio'); await w.a.send(c.id, 'los', [], 'off')
  const t = w.db.messages(c.id).filter((m) => m.role === 'tool'); expect(t[0]!.isError).toBe(true); expect(t[0]!.content).toMatch(/no agent named/); expect(t[1]!.content).toMatch(/mid/); w.db.close()
})
test('UEFN connection: reading without question, changing with question, crashers never', async () => {
  const is = vi.spyOn(UefnGuard, 'is').mockReturnValue(true)
  const cls = (JSON.parse(readFileSync(join(PACKS, 'uefn-team/data/mcp-tool-class.json'), 'utf8')) as { tools: Record<string, string> }).tools
  const pick = (k: string): object => { const i = k.lastIndexOf('/'); return { toolset_name: k.slice(0, i), tool_name: k.slice(i + 1), arguments: {} } }
  const guard = new UefnGuard(join(PACKS, 'uefn-team'))
  const read = Object.keys(cls).find((k) => cls[k] === 'read' && guard.check('call_tool', pick(k) as never).allow)!, write = Object.keys(cls).find((k) => cls[k] === 'write' && !guard.check('call_tool', pick(k) as never).deny)!
  let tool = ''
  const w = await world([() => call(tool, pick(read)), () => call(tool, pick(write)), () => call(tool, pick('PCGToolset.PCGToolset/DrawSpline')), () => ({ content: 'ok' })])
  w.hub.register({ id: 'u', name: 'UEFN', transport: 'http', url: `http://127.0.0.1:${PORT}/mcp`, enabled: true, policies: {} })
  await w.hub.connect('u'); tool = w.hub.tools().find((t) => t.tool === 'call_tool')!.fullName
  const c = w.db.createChat('agent', null, 'studio'); await w.a.send(c.id, 'los', [], 'off')
  const t = w.db.messages(c.id).filter((m) => m.role === 'tool')
  expect(t.map((m) => m.isError)).toEqual([false, false, true]); expect(t[0]!.content).toMatch(/Player Spawner/); expect(t[2]!.content).toMatch(/blocked/)
  expect(w.events.filter((e) => e.type === 'approval').length).toBe(1)
  expect(((await (await fetch(`http://127.0.0.1:${PORT}/calls`)).json()) as unknown[]).length).toBe(2)
  is.mockRestore(); await w.hub.closeAll(); w.db.close()
})
test('every tr() text exists in the German dictionary with the same placeholders', async () => {
  const de = JSON.parse(await readFile('src/shared/locales/de.json', 'utf8')) as Record<string, string>
  const files = (await readdir('src', { recursive: true })).filter((f) => /\.tsx?$/.test(f)), missing = new Set<string>()
  for (const f of files) for (const m of (await readFile(join('src', f), 'utf8')).matchAll(/\btr\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g)) { const k = (m[1] ?? m[2]!).replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c)); if (!(k in de)) missing.add(k) }
  if (process.env['MISSING_OUT']) await writeFile(process.env['MISSING_OUT'], JSON.stringify([...missing], null, 1))
  const ph = (s: string): string => (s.match(/\{\w+\}/g) ?? []).sort().join()
  for (const l of ['de', 'es', 'fr', 'it', 'pt', 'zh', 'ja']) { const d = JSON.parse(await readFile(`src/shared/locales/${l}.json`, 'utf8')) as Record<string, string>; expect(Object.entries(d).filter(([k, v]) => ph(k) !== ph(v)).map(([k]) => `${l}: ${k}`)).toEqual([]) ; expect(Object.keys(de).filter((k) => !(k in d)).length, l).toBe(0) }
  expect([...missing]).toEqual([]); expect(existsSync('src/shared/locales/de.json')).toBe(true)
})
test('compiler messages small models misread come with the actual cause', () => {
  const h = verseHints("error a.verse:45: This invocation calls a function that has the 'no_rollback' effect\nerror a.verse:45: This function parameter expects a value of type player, but this argument is an incompatible value of type agent.\nerror a.verse:30: Unknown identifier `text`. Used")
  expect(h).toContain('<transacts>'); expect(h).toContain('player[Agent]'); expect(h).toContain('is string'); expect(h.split('\n')).toHaveLength(3); expect(verseHints('error: something else')).toBe('')
})
test('whole classes in a document are taken for the compiler check, fragments are not', () => {
  expect(verseExamples('# A\n```verse\na := class(creative_device):\n    X : int = 1\n```\ntext\n```verse\nFoo.Enable()\n```\n```js\nb := class\n```\n')).toEqual(['a := class(creative_device):\n    X : int = 1\n'])
})
test('one material gets at most four versions per answer, others are not affected', () => {
  const run = new AbortController().signal
  expect([attempts(run, 'M_ArenaFloor'), attempts(run, 'ArenaFloor2'), attempts(run, 'm-arenafloor-b')]).toEqual(['', '', '']); expect(attempts(run, 'ArenaFloorV3')).toContain('last version')
  expect(() => attempts(run, 'ArenaFloor')).toThrow('best one'); expect(attempts(run, 'Wood')).toBe(''); expect(attempts(new AbortController().signal, 'ArenaFloor')).toBe('')
})
