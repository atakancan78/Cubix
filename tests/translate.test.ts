import { expect, test } from 'vitest'
import { claimedFiles, kitScript, RepeatGuard, shell, translate } from '../src/main/core/translate.ts'

const mcp = [{ fullName: 'mcp_uefn_call_tool', server: 'UEFN Editor', tool: 'call_tool' }, { fullName: 'mcp_uefn_list_toolsets', server: 'UEFN Editor', tool: 'list_toolsets' }]
const one = (name: string, a: Record<string, unknown>): unknown => { const r = translate(name, a, mcp); return Array.isArray(r) && r.length === 1 ? r[0] : r }

test('file tools of other assistants become Cubix tools', () => {
  expect(one('Read', { file_path: 'a.txt', offset: 10, limit: 5 })).toEqual({ name: 'read_file', args: { path: 'a.txt', start_line: 10, lines: 5 } })
  expect(one('Write', { file_path: 'a.txt', content: '' })).toEqual({ name: 'write_file', args: { path: 'a.txt', content: '' } })
  expect(one('Edit', { file_path: 'a', old_string: 'x', new_string: '', replace_all: true })).toEqual({ name: 'edit_file', args: { path: 'a', old_text: 'x', new_text: '', all: true } })
  expect(translate('MultiEdit', { file_path: 'a', edits: [{ old_string: '1', new_string: '2' }, { old_string: '3', new_string: '4' }] }, mcp)).toHaveLength(2)
  expect(one('Glob', { pattern: 'src/**/*.verse' })).toEqual({ name: 'search_files', args: { files: '*.verse', path: 'src' } })
  expect(one('Grep', { pattern: 'foo', glob: '**/*.cs', path: 'x' })).toEqual({ name: 'search_files', args: { pattern: 'foo', files: '*.cs', path: 'x' } })
})
test('agents, skills, plans and questions', () => {
  expect(one('Task', { subagent_type: 'coder', prompt: 'do' })).toEqual({ name: 'delegate', args: { agent: 'coder', task: 'do' } })
  expect(translate('Agent', { subagent_type: 'general-purpose', prompt: 'x' }, mcp)).toHaveProperty('text')
  expect(one('Skill', { skill: 'pack:level-design' })).toEqual({ name: 'load_skill', args: { name: 'level-design' } })
  expect(one('TodoWrite', { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'in_progress' }, { content: 'c', status: 'pending' }] })).toEqual({ name: 'update_plan', args: { steps: [{ text: 'a', status: 'done' }, { text: 'b', status: 'active' }, { text: 'c', status: 'pending' }] } })
  expect(JSON.stringify(translate('AskUserQuestion', { questions: [{ question: 'Which?', options: [{ label: 'A' }, { label: 'B' }] }] }, mcp))).toContain('Which? A / B')
})
test('commands and helper scripts', () => {
  expect(shell('python3 a.py && echo "x && y" 2>/dev/null')).toBe('python a.py; if (-not $?) { exit 1 }; echo "x && y" 2>$null')
  expect(one('Bash', { command: 'ls', timeout: 1500 })).toEqual({ name: 'run_command', args: { command: 'ls', timeout_seconds: 2 } })
  expect(kitScript('python CubixTeam/hooks/verse_check.py')).toEqual([{ name: 'verse_compile', args: {} }])
  expect(kitScript('python CubixTeam/hooks/mcp_map.py find x')).toHaveProperty('text')
  expect(kitScript('python CubixTeam/hooks/docs_lint.py')).toBeNull()
  expect(JSON.stringify(kitScript('assistant mcp list'))).toContain('MCP connections'); expect(JSON.stringify(kitScript('assistant -p "x"'))).toContain('delegate')
})
test('editor connection of the original names', () => {
  expect(one('mcp__unreal-mcp__call_tool', { a: 1 })).toEqual({ name: 'mcp_uefn_call_tool', args: { a: 1 } })
  expect(JSON.stringify(translate('mcp__unreal-mcp__StartSession', {}, mcp))).toContain('inner tool')
  expect(JSON.stringify(translate('mcp__blender__x', {}, []))).toContain('not set up')
  expect(translate('made_up', {}, mcp)).toBeNull()
})
test('repeated failures are stopped, a success resets', () => {
  const g = new RepeatGuard()
  expect(g.failed('a', '{}', 'line 3')).toBe(''); expect(g.failed('a', '{}', 'line 4')).toBe(''); expect(g.failed('a', '{}', 'line 5')).toContain('STOP')
  g.ok(); expect(g.failed('a', '{}', 'line 5')).toBe('')
})
test('claimed files are found, plans and negations are not', () => {
  expect(claimedFiles('Ich habe `src/a.verse` erstellt. `b.md` wurde nicht erstellt.\nSieh dir `c.md` an.')).toEqual(['src/a.verse'])
  expect(claimedFiles('Created `index.html` and `game.js`.')).toEqual(['index.html', 'game.js'])
})
