/** Qwen4 builds in the real UEFN editor. Only works in a project named CubixTest and approves only building tools. Usage: TASK=... node tests/e2e/uefn-live.ts <out dir> <data dir> <project folder> */
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { check, launch } from './app.ts'
const [out = '', data = '', work = ''] = process.argv.slice(2)
if (basename(work) !== 'CubixTest' || !existsSync(join(work, 'CubixTest.uefnproject'))) throw new Error('This test only runs in a project named CubixTest.')
rmSync(join(out, 'profile'), { recursive: true, force: true })
const OK = /(VerseSourceEditorSubsystem\.(WriteFile|Replace|CreateDirectory|BuildAll)|LevelToolset\.(AddToSceneFrom\w+|SaveCurrentLevel|SaveActor|SetActorFolder)|ActorToolset\.Set\w+|ObjectToolset\.SetProperties|CreativeDeviceSubsystem\.(SetClassicDeviceOption|AddEventBinding))$/
const { app, page, call } = await launch(join(out, 'profile'), data), t0 = Date.now(), secs = (): string => `${Math.round((Date.now() - t0) / 1000)} s`
const seen = new Set<string>(), denied: string[] = []
try {
  const p = await call('projects.save', { name: 'CubixTest', instructions: '', folder: work }); await call('studio.connectUefn')
  const c = await call('chats.create', 'agent', p.id, 'studio'); await call('chat.send', c.id, process.env['TASK']!, [], 'low')
  for (;;) {
    await page.waitForTimeout(400); const i = await call('app.info')
    for (const a of i.approvals) { const inner = a.title.split(': ').at(-1)!.trim(), yes = OK.test(inner) || a.tool === 'write_file' || a.tool === 'edit_file'; if (!yes) denied.push(`${a.tool} ${a.title}`); await call('chat.approve', a.id, yes ? 'once' : 'deny') }
    for (const m of await call('chats.messages', c.id)) for (const t of m.toolCalls ?? []) if (!seen.has(t.id)) { seen.add(t.id); console.log(`  ${secs()} ${t.name} ${t.arguments.slice(0, 230).replace(/\s+/g, ' ')}`) }
    if (!i.running.includes(c.id)) break
    if (Date.now() - t0 > 13 * 60_000) { await call('chat.stop', c.id); check(false, 'time limit'); break }
  }
  const m = await call('chats.messages', c.id); check(!!m.at(-1)?.content, 'final answer', `after ${secs()}`); console.log('declined:', denied.join(' | ') || 'none')
  console.log('--- errors ---'); for (const x of m) if (x.role === 'tool' && x.isError) console.log(x.toolName, x.content.slice(0, 420))
  console.log(`--- answer ---\n${m.at(-1)?.content}`); for (const v of readdirSync(join(work, 'Content'), { recursive: true }).map(String).filter((f) => f.endsWith('.verse'))) console.log(`--- ${v} ---\n${readFileSync(join(work, 'Content', v), 'utf8').slice(0, 6000)}`)
} catch (e) { check(false, 'run', (e as Error).stack) } finally { await app.close() }
