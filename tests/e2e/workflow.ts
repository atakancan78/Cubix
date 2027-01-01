/** The whole studio workflow with the real Qwen4 and a stand-in for the UEFN editor. Usage: node tests/e2e/workflow.ts <out dir> <data dir> */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, launch } from './app.ts'

const [out = '', data = ''] = process.argv.slice(2)
const work = join(out, 'Island'), profile = join(out, 'profile')
for (const d of [work, profile]) rmSync(d, { recursive: true, force: true })
mkdirSync(join(work, 'Content'), { recursive: true }); writeFileSync(join(work, 'Island.uefnproject'), '{"title":"Island"}')
const editor = spawn(process.execPath, ['tests/fixtures/uefn-server.mjs', process.env['CUBIX_UEFN_PORT'] = '8123'], { stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise((r) => editor.stdout.once('data', r))
const { app, page, call } = await launch(profile, data)
const t0 = Date.now(), asked: string[] = [], seen = new Set<string>()
const secs = (): string => `${Math.round((Date.now() - t0) / 1000)} s`
try {
  const p = await call('projects.save', { name: 'Island', instructions: '', folder: work })
  await call('studio.connectUefn')
  check((await call('mcp.list')).some((s) => s.status === 'connected' && s.tools.length === 4), 'UEFN connection (stand-in)')
  const c = await call('chats.create', 'agent', p.id, 'studio')
  await call('chat.send', c.id, process.env['TASK'] ?? 'Erstelle in diesem Fortnite-Projekt eine kleine Arena-Umgebung mit einem passenden PBR-Material für den Steinboden und einem einfachen Gameplay-System: ein Verse-Gerät, das Eliminierungen pro Spieler zählt und bei 5 die Runde beendet. Sieh vorher nach, welche Akteure im Level sind, und lass den Code am Ende von einem Agenten prüfen.', [], 'low')
  for (;;) {
    await page.waitForTimeout(500)
    const i = await call('app.info')
    for (const a of i.approvals) { asked.push(a.tool); await call('chat.approve', a.id, 'once') }
    for (const m of await call('chats.messages', c.id)) for (const t of m.toolCalls ?? []) if (!seen.has(t.id)) { seen.add(t.id); console.log(`  ${secs()} ${t.name} ${t.arguments.slice(0, 170).replace(/\s+/g, ' ')}`) }
    if (!i.running.includes(c.id)) break
    if (Date.now() - t0 > 13 * 60_000) { await call('chat.stop', c.id); check(false, 'time limit'); break }
  }
  const messages = await call('chats.messages', c.id), used = new Set(messages.flatMap((m) => m.toolCalls ?? []).map((t) => t.name)), files = readdirSync(work, { recursive: true }).map(String)
  const verse = files.filter((f) => f.endsWith('.verse'))
  check(used.has('load_skill'), 'skills loaded'); check(used.has('update_plan'), 'plan made'); if (!process.env['TASK']) check([...used].some((u) => /call_tool|list_toolsets/.test(u)), 'UEFN connection used'); if (!process.env['TASK']) check(used.has('material_create'), 'material created'); if (!process.env['TASK']) check(files.some((f) => /CubixMaterials.*albedo\.png$/.test(f)), 'material in project')
  check(verse.length > 0 && verse.some((v) => (!!process.env['TASK'] || /elimin/i.test(readFileSync(join(work, v), 'utf8')))), 'Verse written', verse); if (!process.env['TASK']) check(used.has('delegate'), 'agent involved'); check(asked.length > 0, 'user was asked', asked.join(', '))
  check(!!messages.at(-1)?.content, 'final answer', `after ${secs()}`)
  console.log('\n--- errors ---'); for (const m of messages) if (m.role === 'tool' && m.isError) console.log(m.toolName, m.content.slice(0, 260))
  console.log('\n--- reports ---'); for (const m of messages) if (m.toolName === 'delegate') console.log(m.content.slice(0, 1800))
  console.log(`\n--- answer ---\n${messages.at(-1)?.content}`); for (const v of verse) console.log(`\n--- ${v} ---\n${readFileSync(join(work, v), 'utf8').slice(0, 5000)}`)
  await page.reload(); await page.waitForSelector('.app'); await page.screenshot({ path: join(out, 'workflow.png') }); void existsSync
} catch (e) { check(false, 'run', (e as Error).stack) } finally { await app.close(); editor.kill() }
