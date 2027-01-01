/** Gives every agent of the Fortnite team a small task of its field with the real Qwen4. The editor is a stand-in on port 8123.
 * Usage: node tests/e2e/agents.ts <out dir> <data dir> [agent ...] */
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch } from './app.ts'

const [out = '', data = '', ...only] = process.argv.slice(2)
rmSync(out, { recursive: true, force: true })
const work = resolve(out, 'Island'), content = join(work, 'Content')
const put = (f: string, t: string): void => { mkdirSync(join(work, f, '..'), { recursive: true }); writeFileSync(join(work, f), t) }
put('Island.uefnproject', '{"title":"Island"}')
put('Content/door_device.verse', `using { /Fortnite.com/Devices }
using { /Verse.org/Simulation }

door_device := class(creative_device):
    @editable Button : button_device = button_device{}
    @editable Door : barrier_device = barrier_device{}

    OnBegin<override>()<suspends> : void =
        Button.InteractedWithEvent.Subscribe(OnPressed)

    OnPressed(Agent : agent) : void =
        Print("Door opens")
        Door.Disable()
`)
put('CubixTeam/docs/SPEC.md', '# Island\nCo-op escape map, 1 to 4 players. A button opens a door for 5 seconds, then it closes again.\n')
put('CubixTeam/docs/ROADMAP.md', '# ROADMAP\n| ID | Task | Acceptance criteria | Status |\n| --- | --- | --- | --- |\n| T-001 | Door | Button opens the door. It closes again after 5 seconds. | In progress |\n| T-002 | Fun | Make it more fun. | To do |\n')
put('CubixTeam/docs/STATUS.md', '# STATUS\nIn progress: T-001\n'); put('CubixTeam/docs/BUGS.md', '# BUGS\n- B-1 (high, open): the door never closes again.\n')

const EDITOR = 'Read only, change nothing: use the UEFN connection to find the actors of the open level, and report which editor tool you called and exactly what it returned.'
/** Task, and what the answer or the project must contain to show that the agent really worked. */
const TASKS: Record<string, [string, RegExp]> = {
  Explore: ['Which file subscribes to a button event, and in which line? Change nothing.', /door_device\.verse/],
  'codebase-auditor': ['Audit this small project. Report at most 3 findings with file and line. Change nothing.', /door_device/],
  'coder-prep': ['Write Content/lamp_device.verse: a creative_device with a button_device and a customizable_light_device; pressing the button turns the light on. Nothing else.', /lamp_device/],
  coder: ['Task T-001, approved: make the door in Content/door_device.verse close again after 5 seconds.', /door_device/],
  'compliance-reviewer': ['Review T-001. intent-reviewer has passed it. Check Content/door_device.verse against the rules and give the verdict.', /PASS|REJECT|FAIL/i],
  'growth-manager': ['Give this island a title, a short description and 3 tags. Use the matching skill. Change no files.', /door|tür|escape|flucht/i],
  'intent-gate': ['Check T-002 in CubixTeam/docs/ROADMAP.md and give the verdict.', /AMBIGUOUS/i],
  'intent-reviewer': ['Check whether Content/door_device.verse fulfils T-001 in CubixTeam/docs/ROADMAP.md and give the verdict.', /FAIL|REJECT|NOT|nicht/i],
  'learn-slicer': ['Slice: code. Read Content/door_device.verse and answer in three lines what was learned. Write nothing.', /door|button|barrier/i],
  'materials-expert': ['Find a ready template for wet stone with the material tools of Cubix and name it. Create nothing.', /stone|stein|rock|wet/i],
  'piece-orchestrator': ['Cut this into 2 pieces and have each done by the agent Explore: 1. list the Verse files, 2. list the open bugs. Report both results.', /B-1/],
  'planner-docs': ['Add a new task T-003 to CubixTeam/docs/ROADMAP.md: a sound plays when the door opens. Status To do.', /T-003/],
  'project-bootstrap': ['CubixTeam/docs already exists. Do not write anything. Report in 5 lines what is there and what is missing.', /SPEC|ROADMAP/],
  'qa-regression': ['Look for bugs in Content/door_device.verse that prevent T-001. Change nothing.', /clos|schlie/i],
  'release-gate': ['Is this project ready for a release? Give the verdict with the reason.', /B-1|door|tür/i],
  'second-brain-librarian': ['Query mode: does the vault say anything about barrier_device? Answer in 3 lines and write nothing.', /barrier/i],
  'second-brain-scout': ['Analyze the folder Content and report reusable device patterns.', /door|button|barrier/i],
  'second-brain-trainer': ['Only plan: into which areas would you split this project for a training pass? Delegate nothing and write nothing.', /Content|door/i],
  'skill-reflector': ['Propose one lesson from BUGS.md for the owner in your report. Do not change any skill.', /door|tür|clos/i],
  'template-reader': ['Treat this project as a template and report the pattern it shows. Write nothing.', /door|button|barrier/i],
  'verse-dev': ['Check whether the Verse code of this project compiles and report the result. Change nothing.', /compil|kompil|error|fehler|build/i]
}
const editor = spawn(process.execPath, ['tests/fixtures/uefn-server.mjs', process.env['CUBIX_UEFN_PORT'] = '8123'], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, UEFN_CONTENT: content } })
await new Promise((r) => editor.stdout.once('data', r))
const { app, call, page } = await launch(join(out, 'profile'), data)
const rows: string[] = []
try {
  const p = await call('projects.save', { name: 'Island', instructions: '', folder: work }); await call('studio.connectUefn')
  const names = readdirSync('resources/gamedev/packs/uefn-team/agents').map((f) => f.slice(0, -3)).filter((n) => !only.length || only.includes(n))
  for (const name of names) {
    const [task, proof] = TASKS[name] ?? [EDITOR, /./], t0 = Date.now(), c = await call('chats.create', 'agent', p.id, name)
    await call('chat.send', c.id, `${task} Keep it short.`, [], 'low'); let late = false
    for (;;) {
      await page.waitForTimeout(400); const i = await call('app.info')
      for (const a of i.approvals) await call('chat.approve', a.id, 'once')
      if (!i.running.includes(c.id)) break
      if (Date.now() - t0 > (name === 'coder' ? 12 : 5) * 60_000) { await call('chat.stop', c.id); late = true; break }
    }
    const m = await call('chats.messages', c.id), done = m.filter((x) => x.role === 'tool'), good = done.filter((x) => !x.isError), last = m.filter((x) => x.role === 'assistant').at(-1)?.content ?? ''
    const files = (readdirSync(work, { recursive: true }) as string[]).filter((f) => /\.(md|verse)$/.test(f)).map((f) => readFileSync(join(work, f), 'utf8')).join('\n')
    const worked = TASKS[name] ? proof.test(name === 'planner-docs' ? files : last) : good.some((x) => /^(mcp|uefn).*|call_tool/.test(x.toolName ?? ''))
    const ok = !late && worked && good.length > 0 && last.length > 20; if (!ok) process.exitCode = 1
    const row = `${ok ? 'OK    ' : 'FEHLER'} ${name} | ${Math.round((Date.now() - t0) / 1000)} s | ${[...new Set(done.map((x) => x.toolName + (x.isError ? '!' : '')))].join(', ')}${late ? ' | time limit' : ''}`; rows.push(row)
    console.log(`${row}\n       ${last.slice(0, 420).replace(/\s+/g, ' ')}`); for (const x of done) if (x.isError) console.log(`       error ${x.toolName}: ${x.content.slice(0, 200).replace(/\s+/g, ' ')}`)
  }
  writeFileSync(join(out, 'agents.txt'), rows.join('\n'))
} catch (e) { console.log('FEHLER run', (e as Error).stack); process.exitCode = 1 } finally { await app.close(); editor.kill() }
console.log('END'); process.exit()
