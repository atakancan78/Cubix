import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import { Packs } from '../src/main/studio/packs.ts'
import { numbered } from '../src/main/studio/materials.ts'

const PACKS = join(import.meta.dirname, '..', 'resources', 'gamedev', 'packs'), dir = mkdtempSync(join(tmpdir(), 'cubix-packs-')), packs = new Packs(PACKS, join(dir, 'own'))
const agents = readdirSync(join(PACKS, 'uefn-team', 'agents')).map((f) => f.replace(/\.md$/, ''))
beforeAll(async () => { await packs.load(); await packs.prepareVault() })

test('no agent text points to a folder of the original installation or an unfilled placeholder', () => {
  expect(agents).toHaveLength(35)
  for (const a of agents) { const t = packs.agentText(a); expect(t, a).not.toMatch(/~[\\/]\.assistant[\\/](skills|agents|commands|hooks|kit-rules|kit-template[\\/]CubixTeam[\\/]hooks)/); expect(t, a).not.toContain('<SECOND_BRAIN_PATH>') }
})
test('every agent keeps the tools its original names', () => {
  for (const a of agents) {
    const named = /^tools:\s*(.+)$/m.exec(readFileSync(join(PACKS, 'uefn-team', 'agents', `${a}.md`), 'utf8'))?.[1]?.split(/,\s*/) ?? [], { tools, mcp } = packs.allowedTools(a)
    if (!named.length) { expect(tools, a).toBeNull(); continue }
    for (const [from, to] of [['Read', 'read_file'], ['Write', 'write_file'], ['Edit', 'edit_file'], ['Bash', 'run_command'], ['Grep', 'search_files'], ['WebFetch', 'fetch_url'], ['Agent', 'delegate']] as const) if (named.includes(from)) expect(tools!.has(to), `${a} ${from}`).toBe(true)
    if (named.some((n) => n.startsWith('mcp__'))) expect(mcp, a).toBe(true)
    if (!named.includes('Write')) expect(tools!.has('write_file'), a).toBe(false)
  }
})
test('agents that worked through helper scripts get the matching tools', () => {
  for (const a of ['mcp-build', 'mcp-level', 'mcp-material-vfx', 'mcp-session', 'mcp-ui-assets']) expect(packs.allowedTools(a).mcp, a).toBe(true)
  expect(packs.allowedTools('piece-orchestrator').tools!.has('delegate')).toBe(true)
  expect(packs.allowedTools('intent-gate').mcp).toBe(false); expect(packs.allowedTools('intent-gate').tools!.has('delegate')).toBe(false)
})
test('scripts of the project win, missing ones come from the pack', () => {
  const work = join(dir, 'game'); mkdirSync(join(work, 'CubixTeam', 'hooks'), { recursive: true })
  expect(packs.script('python CubixTeam/hooks/docs_lint.py check', work)).toContain(join('uefn-team', 'hooks', 'docs_lint.py') + '" check')
  expect(packs.script('python CubixTeam/hooks/unknown.py', work)).toBeNull()
  expect(existsSync(packs.reference('CubixTeam/reference/CHECK-RULES.md', work)!)).toBe(true); expect(packs.reference('CubixTeam/reference/../../x', work)).toBeNull(); expect(packs.reference('src/a.ts', work)).toBeNull()
})
test('the knowledge collection is ready for the second-brain agents', () => {
  for (const f of ['TEAM.md', 'raw', 'output', 'wiki']) expect(existsSync(join(packs.vault, f)), f).toBe(true)
})
test('every bundled script finds its modules and data files', { timeout: 60_000 }, () => {
  let python = ''; for (const p of ['python', 'python3']) try { execFileSync(p, ['--version'], { stdio: 'ignore' }); python = p; break } catch { /* not installed */ }
  if (!python) return
  const hooks = join(PACKS, 'uefn-team', 'hooks'), code = 'import sys,importlib,pathlib\nsys.dont_write_bytecode=True\nsys.path.insert(0,sys.argv[1])\nfor p in pathlib.Path(sys.argv[1]).glob("*.py"):\n importlib.import_module(p.stem)\n'
  execFileSync(python, ['-X', 'utf8', '-c', code, hooks], { cwd: dir, stdio: 'pipe', env: { ...process.env, CUBIX_STUDIO: dir } })
  for (const f of readdirSync(hooks).filter((x) => x.endsWith('.py'))) for (const m of readFileSync(join(hooks, f), 'utf8').matchAll(/os\.path\.join\((?:HERE|here), "([\w-]+\.json)"\)/g)) expect(existsSync(join(hooks, m[1]!)), `${f} ${m[1]}`).toBe(true)
})
test('repeating ports and parameters of Material Maker get numbers', () => {
  const names = (l: Record<string, unknown>[]): unknown[] => l.map((x) => x['name'])
  expect(names(numbered([{ name: 'b' }, { name: 'l#' }, { name: 'a#' }], 2))).toEqual(['b', 'l1', 'a1', 'l2', 'a2'])
  expect(names(numbered([{ name: 'x' }], 3))).toEqual(['x'])
})
