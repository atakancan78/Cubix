/** Game Development Studio in the real app with the real Material Maker and Graphify. Usage: node tests/e2e/studio.ts <profile> <data dir> <shots dir> */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { check, launch } from './app.ts'

const [profile = '', data = '', shots = ''] = process.argv.slice(2)
mkdirSync(shots, { recursive: true })
const game = resolve(shots, 'project')
rmSync(game, { recursive: true, force: true }); mkdirSync(game, { recursive: true })
writeFileSync(join(game, 'project.godot'), 'config_version=5\n')
cpSync('src/main', join(game, 'src'), { recursive: true })
rmSync(profile, { recursive: true, force: true })
const { app, page, call } = await launch(profile, data)
page.setDefaultTimeout(10_000)
const shot = (n: string): Promise<unknown> => page.screenshot({ path: join(shots, `${n}.png`) })
try {
  await page.setViewportSize({ width: 1360, height: 860 }).catch(() => {})
  await call('settings.save', { theme: 'dark' })
  const skip = page.getByRole('button', { name: /Start Cubix|Set up later/ }); if (await skip.isVisible().catch(() => false)) await skip.click()
  const p = await call('projects.save', { name: 'Test game', instructions: '', folder: game })
  await page.reload(); await page.waitForSelector('.app'); if (await skip.isVisible().catch(() => false)) await skip.click()
  await page.getByRole('button', { name: 'Game Studio' }).click()
  for (const t of ['Agents', 'Skills', 'Unreal Engine and UEFN', 'Fortnite Development', 'Material Maker', 'Textures and materials', 'Project analysis', 'MCP connections', 'Project management', 'Code analysis and reviews']) {
    await page.locator('.games > nav').getByRole('button', { name: t, exact: true }).click(); await page.waitForTimeout(500)
    check((await page.locator('.games-body').innerText()).length > 60, `area ${t}`); await shot(`tab-${t.replace(/ /g, '-').toLowerCase()}`)
  }
  check((await call('studio.projects')).find((x) => x.id === p.id)?.engine === 'godot', 'engine detected')
  let t0 = Date.now()
  const g = await call('graph.build', p.id); check(g.nodes > 100 && g.edges > 100, 'graph built', { ...g, ms: Date.now() - t0 })
  check(/assistant/i.test(await call('graph.ask', p.id, 'explain', 'Assistant', '')), 'graph explains a class')
  writeFileSync(join(game, 'src', 'fresh.ts'), 'export class FreshThing { run(): void {} }\n')
  check((await call('studio.projects')).find((x) => x.id === p.id)?.graph?.stale === true, 'graph knows it is out of date')
  check(/FreshThing/.test(await call('graph.ask', p.id, 'explain', 'FreshThing', '')), 'graph updates itself')
  await page.locator('.games > nav').getByRole('button', { name: 'Skills', exact: true }).click(); await page.locator('.games > nav').getByRole('button', { name: 'Project analysis' }).click()
  await page.waitForSelector('.graph canvas'); await page.waitForTimeout(5000); await shot('graph')
  const templates = await call('materials.templates'); check(templates.length > 20, 'templates', templates.length)
  t0 = Date.now()
  const m = await call('materials.fromTemplate', templates.find((t) => /brick/i.test(t)) ?? templates[0]!, 'Test bricks'); check(!!m.maps['albedo'] && !!m.maps['normal'], 'material rendered', { maps: Object.keys(m.maps), ms: Date.now() - t0 })
  const d = await call('materials.detail', m.id), f = d.params.find((x) => x.type === 'float')
  if (f) { const v = ((f.min ?? 0) + (f.max ?? 1)) / 2; await call('materials.set', m.id, [{ node: f.node, name: f.name, value: v }]); check((await call('materials.detail', m.id)).params.find((x) => x.node === f.node && x.name === f.name)?.value === v, 'parameter changed') }
  for (const t of ['godot', 'unity-urp', 'unreal'] as const) { const r = await call('materials.export', m.id, t, 512, p.id); check(r.files.length > 2 && r.files.every((x) => existsSync(join(r.folder, x)) || existsSync(x)), `export ${t}`, r.files) }
  check(existsSync(join(game, 'materials', m.id)) && readdirSync(join(game, 'materials', m.id)).length > 3, 'material is in the project')
  await page.locator('.games > nav').getByRole('button', { name: 'Textures and materials' }).click(); await page.waitForSelector('.material img'); await page.waitForTimeout(400); await shot('materials')
  await page.locator('.material').first().click(); await page.waitForSelector('.sphere'); await page.waitForTimeout(1500); await shot('material')
  await page.keyboard.press('Escape'); await call('settings.save', { theme: 'light' }); await page.waitForTimeout(300); await shot('materials-light')
  await call('materials.remove', m.id)
} catch (e) { check(false, 'run', (e as Error).stack); await shot('failed').catch(() => {}) } finally { await app.close() }
