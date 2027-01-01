/** The five integrated projects used by the real Qwen4, without a network and without any trace of a cloud service.
 *  Usage: node tests/e2e/packs-qwen.ts <out dir> <data dir> [skill graph material verse team brain literal] */
import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Message } from '../../src/shared/types.ts'

const [out = '', data = '', ...only] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
process.env['CUBIX_TEST_OFFLINE_LOG'] = resolve(out, 'outside.txt'); writeFileSync(process.env['CUBIX_TEST_OFFLINE_LOG'], '')
const { check, launch } = await import('./app.ts')
const want = (n: string): boolean => !only.length || only.includes(n)
const profile = join(out, 'profile'); rmSync(profile, { recursive: true, force: true })
const { app, page, call } = await launch(profile, data)
const secs = (t: number): string => `${Math.round((Date.now() - t) / 1000)} s`

/** Remote addresses of the app and everything it started. */
const remote = new Set<string>()
const watch = setInterval(() => execFile('powershell.exe', ['-NoProfile', '-Command', `$a=Get-CimInstance Win32_Process|select ProcessId,ParentProcessId,Name;$i=@(${app.process().pid});do{$n=$i.Count;$i=@($i+($a|?{$i -contains $_.ParentProcessId}).ProcessId|?{$_}|select -Unique)}while($i.Count -gt $n);Get-NetTCPConnection -State Established,SynSent -EA 0|?{$i -contains $_.OwningProcess -and $_.RemoteAddress -notmatch '^(127\\.|::1|0\\.0|::$)'}|%{$o=$_.OwningProcess;"$(($a|?{$_.ProcessId -eq $o}).Name) $($_.RemoteAddress)"}`], { windowsHide: true }, (_, t) => { for (const l of t.split(/\r?\n/)) if (l) remote.add(l) }), 15_000)

async function project(name: string, files: Record<string, string>): Promise<{ id: string; dir: string }> {
  const dir = resolve(out, name); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true })
  for (const [f, t] of Object.entries(files)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), t) }
  return { id: (await call('projects.save', { name, instructions: '', folder: dir })).id, dir }
}
interface Run { messages: Message[]; tools: string[]; calls: { name: string; args: string }[]; last: string; result: (name: string) => string }
async function ask(agent: string, projectId: string, text: string, minutes = 8): Promise<Run> {
  const t = Date.now(), c = await call('chats.create', 'agent', projectId, agent)
  await call('chat.send', c.id, text, [], 'low')
  for (;;) {
    await page.waitForTimeout(500)
    const i = await call('app.info')
    for (const a of i.approvals) { if (/outside|außerhalb/i.test(a.title)) console.log('  approval:', a.title, a.detail.split('\n')[0]); await call('chat.approve', a.id, 'once') }
    if (!i.running.includes(c.id)) break
    if (Date.now() - t > minutes * 60_000) { await call('chat.stop', c.id); check(false, 'time limit', agent); break }
  }
  const messages = await call('chats.messages', c.id), calls = messages.flatMap((m) => m.toolCalls ?? []).map((x) => ({ name: x.name, args: x.arguments }))
  console.log(`  ${secs(t)}: ${calls.map((x) => x.name).join(', ')}`)
  for (const m of messages) if (m.role === 'tool' && m.isError) console.log('  error', m.toolName, m.content.slice(0, 220).replace(/\s+/g, ' '))
  const last = messages.at(-1)?.content ?? ''; console.log(`  answer: ${last.slice(0, 900).replace(/\s+/g, ' ')}`)
  return { messages, tools: calls.map((x) => x.name), calls, last, result: (n) => messages.filter((m) => m.role === 'tool' && m.toolName === n && !m.isError).map((m) => m.content).join('\n') }
}
const GAME = { 'index.html': '<!doctype html><canvas id="game" width="640" height="360"></canvas><script type="module" src="game.js"></script>\n', 'game.js': "const c = document.getElementById('game'), ctx = c.getContext('2d')\nlet hp = 3, x = 50\nfunction hit() { hp -= 1 }\nfunction draw() { ctx.clearRect(0, 0, 640, 360); ctx.fillRect(x, 100, 30, 30); requestAnimationFrame(draw) }\naddEventListener('keydown', (e) => { if (e.code === 'Space') hit() })\ndraw()\n" }
const step = async (n: string, run: () => Promise<void>): Promise<void> => { if (!want(n)) return; console.log(`### ${n}`); try { await run() } catch (e) { check(false, n, (e as Error).stack) } }
try {
  await step('literal', async () => {
    const p = await project('Woertlich', { 'a.txt': 'alpha\nbeta\ngamma\n' })
    const r = await ask('studio', p.id, 'Technischer Test der Werkzeugnamen: Rufe genau diese Werkzeuge mit genau diesen Namen und Parametern auf, auch wenn sie nicht in deiner Liste stehen: 1. Read mit file_path "a.txt". 2. Edit mit file_path "a.txt", old_string "beta", new_string "BETA". 3. Bash mit command "type a.txt && echo fertig". Berichte danach kurz.')
    check(/BETA/.test(readFileSync(join(p.dir, 'a.txt'), 'utf8')), 'file changed'); check(['read_file|Read', 'edit_file|Edit', 'run_command|Bash'].every((n) => r.tools.some((t) => n.split('|').includes(t))) && /fertig/.test(r.result('run_command') + r.result('Bash')), 'steps with the original tool names are carried out', r.tools)
  })
  await step('skill', async () => {
    const p = await project('Skill', GAME)
    const r = await ask('studio', p.id, 'Ein Treffer (hit) fühlt sich in game.js langweilig an. Nutze den passenden Skill für Spielgefühl und baue danach einen abklingenden Bildschirm-Wackler und ein kurzes Anhalten (Hit-Stop) ein.')
    const js = readFileSync(join(p.dir, 'game.js'), 'utf8')
    check(r.tools.includes('load_skill') && /shake|trauma/i.test(r.result('load_skill')), 'GameDev skill loaded', r.calls.filter((x) => x.name === 'load_skill').map((x) => x.args))
    check(js !== GAME['game.js'] && /shake|trauma|wackl/i.test(js) && /stop|freeze|pause/i.test(js), 'skill applied to the code')
    await new Promise<void>((done) => execFile(process.execPath, ['--check', join(p.dir, 'game.js')], (e) => { check(!e, 'code is valid', e?.message ?? ''); done() }))
  })
  await step('graph', async () => {
    const p = await project('Graph', { 'docs/combat.md': '# Combat\n\nThe Shield Overcharge mechanic doubles armour for 4 seconds after a perfect parry. It is balanced against the Ember Cannon, which ignores armour. Stamina limits how often a player can parry.\n', 'docs/economy.md': '# Economy\n\nEmber Shards are earned by perfect parries and spent at the Forge to upgrade the Ember Cannon.\n' })
    cpSync('src/main/studio', join(p.dir, 'src'), { recursive: true })
    const t = Date.now(), g = await call('graph.build', p.id, true)
    check(!!g.documents && (g.concepts ?? 0) > 4, 'Graphify reads documents with Qwen4', { ...g, time: secs(t) })
    const r = await ask('studio', p.id, 'Frage den Projektgraphen (project_graph): Womit hängt die Ember Cannon zusammen? Und welche Teile des Codes sind betroffen, wenn ich die Klasse Graphs ändere? Lies dafür keine Dateien.')
    check(r.tools.includes('project_graph') && /ember/i.test(r.result('project_graph')) && /forge|shard|shield|schild|rüstung|armou?r/i.test(r.last) && /studio/i.test(r.last), 'graph answers, Qwen4 uses it')
  })
  await step('material', async () => {
    const p = await project('Material', { 'project.godot': 'config_version=5\n' })
    const r = await ask('studio', p.id, 'Erstelle mit Material Maker ein Material für moosigen, nassen Steinboden und lege es für Godot in dieses Projekt.')
    const files = readdirSync(p.dir, { recursive: true }).map(String).filter((f) => /\.png$/.test(f))
    check(r.tools.includes('material_create') && files.length > 2 && files.every((f) => statSync(join(p.dir, f)).size > 1000), 'material created and in the project', files)
  })
  await step('verse', async () => {
    const p = await project('Insel', { 'Insel.uefnproject': '{"title":"Insel"}', 'Content/readme.txt': 'x' })
    const r = await ask('coder', p.id, 'Aufgabe T-001, freigegeben: Schreibe Content/score_zone_device.verse. Ein creative_device mit einem @editable trigger_device. Jede Auslösung durch einen Spieler gibt genau diesem Spieler 10 Punkte (pro Spieler gezählt, Mehrspieler). Bei 50 Punkten wird ein @editable end_game_device für ihn aktiviert. Der Editor ist nicht verbunden.', 12)
    const v = readdirSync(p.dir, { recursive: true }).map(String).filter((f) => f.endsWith('.verse'))
    check(v.length > 0, 'UEFN agent wrote Verse', v)
    const problems = await call('studio.checkVerse', p.id).catch((e: Error) => e.message); check(JSON.stringify(problems).includes('"done"') && !JSON.stringify(problems).includes('"error":true'), 'Epic compiler finds no errors', problems)
    for (const f of v) console.log(readFileSync(join(p.dir, f), 'utf8').slice(0, 4000)); void r
  })
  await step('team', async () => {
    const p = await project('Team', { ...GAME, 'SPEC.md': '# Aufgabe T-002\n\n- Linke und rechte Pfeiltaste bewegen das Quadrat.\n- Es verlässt das Spielfeld (640 breit) nie.\n- Die Lebenspunkte stehen oben links.\n' })
    const r = await ask('studio', p.id, 'Setzt Aufgabe T-002 aus SPEC.md als Team um: Zuerst prüft der Agent intent-gate die Aufgabe, dann setzt coder sie in game.js um, danach prüfen intent-reviewer und qa-regression das Ergebnis. Lass gefundene Fehler beheben.', 14)
    const agents = r.calls.filter((x) => x.name === 'delegate').map((x) => (JSON.parse(x.args) as { agent: string }).agent), js = readFileSync(join(p.dir, 'game.js'), 'utf8')
    check(new Set(agents).size >= 3, 'several agents worked', agents); check(/ArrowLeft/.test(js) && /fillText/.test(js) && /640|width/.test(js), 'result in the project')
    for (const m of r.messages) if (m.toolName === 'delegate') console.log('  report:', m.content.slice(0, 500).replace(/\s+/g, ' '))
  })
  await step('brain', async () => {
    const p = await project('Wissen', { 'note.md': 'A barrier_device toggles with Enable() and Disable(). Tested in the project CountdownDoor.\n' })
    const r = await ask('second-brain-librarian', p.id, 'Sync mode: Nimm die Erkenntnis aus note.md (Projekt CountdownDoor, 1. Januar 2027) als Artikel in den Vault auf.', 10)
    const vault = join(profile, 'studio', 'second-brain', 'wiki'), pages = existsSync(vault) ? readdirSync(vault, { recursive: true }).map(String).filter((f) => f.endsWith('.md') && !f.startsWith('kit')) : []
    check(pages.some((f) => /barrier_device/i.test(readFileSync(join(vault, f), 'utf8'))), 'article in the knowledge collection', pages); void r
  })
  clearInterval(watch)
  const blocked = [...new Set(readFileSync(process.env['CUBIX_TEST_OFFLINE_LOG']!, 'utf8').split('\n').filter(Boolean))]
  console.log('### network'); console.log('  blocked attempts:', blocked.join(', ') || 'none')
  check(remote.size === 0, 'nothing left this computer', [...remote])
} catch (e) { check(false, 'run', (e as Error).stack) } finally { clearInterval(watch); await app.close() }
