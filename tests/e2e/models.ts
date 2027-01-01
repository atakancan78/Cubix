/** 3D Asset Studio with the real engine and the real Qwen4. Usage: node tests/e2e/models.ts <out dir> <data dir> [task ...]; "engine" runs without the model. */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ModelStart, ModelSummary } from '../../src/shared/models.ts'
import { parseGlb, readModel } from '../../src/main/models/glb.ts'
import { check, launch } from './app.ts'

const [out = '', data = '', ...only] = process.argv.slice(2), wanted = (t: string): boolean => only.includes(t) || !only.length
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
const { app, page, call } = await launch(join(out, 'app'), data), made: string[] = []
const wait = (ms: number): Promise<void> => page.waitForTimeout(ms), now = async (id: string): Promise<ModelSummary> => (await call('models.info')).projects.find((x) => x.id === id)!
const save = (name: string, url: string): void => { if (url) writeFileSync(join(out, name), Buffer.from(url.split(',')[1]!, 'base64')) }
const until = async (chatId: string, minutes: number, label: string): Promise<string[]> => {
  const t0 = Date.now(), asked: string[] = []; let started = false
  for (;;) {
    await wait(400); const i = await call('app.info'); if (i.running.includes(chatId)) started = true
    for (const a of i.approvals) { asked.push(`${a.title}: ${a.detail.slice(0, 100)}`); await call('chat.approve', a.id, 'once') }
    if (started && !i.running.includes(chatId)) return asked
    if (!started && Date.now() - t0 > 60_000) { check(false, `${label}: did not start`); return asked }
    if (Date.now() - t0 > minutes * 60_000) { await call('chat.stop', chatId); check(false, `${label}: time limit`); return asked }
  }
}
/** Lets Qwen4 work and reports what it did. */
const run = async (key: string, s: Partial<ModelStart> & { goal: string }, minutes = 10): Promise<ModelSummary> => {
  const t0 = Date.now(), p = await call('models.create', { source: '', reference: '', ...s }); made.push(p.folder)
  const asked = await until(p.chatId, minutes, key); return report(key, p.id, t0, asked)
}
const report = async (key: string, id: string, t0: number, asked: string[]): Promise<ModelSummary> => {
  const p = await now(id), d = await call('models.detail', id), m = await call('chats.messages', p.chatId), v = d.versions[0]
  console.log(`\n### ${key} (${Math.round((Date.now() - t0) / 1000)} s) finished=${p.finished} versions=${d.versions.length}${v ? ` triangles=${v.triangles} size=${Object.values(v.size).map((x) => x.toFixed(2)).join('x')} ${v.state}` : ''}\n  tools: ${m.flatMap((x) => x.toolCalls ?? []).map((t) => t.name).join(' ')}\n  errors: ${m.filter((x) => x.role === 'tool' && /^Error/.test(x.content)).map((x) => x.content.slice(0, 220).replace(/\n/g, ' ')).join(' || ')}\n  asked: ${asked.join(' | ')}\n  open: ${p.open.join(' | ')}\n  answer: ${m.at(-1)?.content.slice(0, 700)}`)
  for (const [i, x] of [d.versions.at(-1), v].entries()) if (x) save(`${key}-${i ? 'last' : 'first'}.jpg`, await call('models.sheet', id, x.id))
  check(p.finished && !!v && v.state !== 'failed', `${key} built, improved and checked by Qwen4`, `${d.versions.length} versions`)
  return p
}
const bytes = async (id: string, v: string, t: boolean): Promise<Buffer> => Buffer.from(Object.values(await call('models.glb', id, v, t)))
try {
  check((await call('models.info')).available, 'engine present')
  if (wanted('engine')) {
    const src = join(out, 'box.obj'); writeFileSync(src, 'o Box\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\nf 4 3 2 1\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n')
    const p = await call('models.create', { goal: 'Test', source: src, reference: '' }); made.push(p.folder)
    for (let i = 0; i < 80 && !(await now(p.id)).versions; i++) await wait(250)
    for (let i = 0; i < 40 && !(await call('app.info')).running.includes(p.chatId); i++) await wait(150)
    await call('chat.stop', p.chatId); for (let i = 0; i < 40 && (await call('app.info')).running.includes(p.chatId); i++) await wait(250)
    const d = await call('models.detail', p.id), v = d.versions[0]!; check(v.triangles === 12 && v.size.width === 1, 'foreign model opened', v)
    const tools = await call('models.tools', p.id); check(tools.length >= 24 && tools.filter((t) => t.enabled).length >= 13 && !tools.find((t) => t.name === 'open_studio')!.enabled, 'tools found by themselves', `${tools.length}`)
    await call('models.toggle', 'bake_model', false); check(!(await call('models.tools', p.id)).find((t) => t.name === 'bake_model')!.enabled, 'tool switched off'); await call('models.toggle', 'bake_model', true); check((await call('models.tools', p.id)).find((t) => t.name === 'bake_model')!.enabled, 'and on again')
    const x = await call('models.version', p.id, v.id); save('engine-sheet.jpg', x.picture); check(x.parts.length === 1 && x.findings.length > 2 && x.findings.find((f) => f.id === 'contact')!.level === 'ok', 'parts and checks', x.parts)
    const mat = (await call('materials.list'))[0]
    if (mat) { await call('models.paint', p.id, v.id, x.parts[0]!.name, mat.id, 0.5); const g = parseGlb(await bytes(p.id, v.id, true)); check(g.json['images'].length >= 3 && (await bytes(p.id, v.id, false)).length < 20_000, 'texture of Material Maker on the model', `${g.json['images'].length} pictures`) } else console.log('       no material on this computer')
    for (const t of ['glb', 'obj', 'stl', 'godot', 'unity', 'unreal', 'gltf'] as const) { const e = await call('models.export', p.id, v.id, t); check(e.files.length > 0 && e.files.every((f) => existsSync(join(p.folder, f))), `export ${t}`, e.files.join(', ')); const f = e.files.find((y) => /\.(glb|obj|stl)$/.test(y) && !/collision|lod/i.test(y)); if (f && t !== 'gltf') check(readModel(readFileSync(join(p.folder, f)), f.slice(f.lastIndexOf('.'))).triangles === 12, `  ${t} read back`) }
    writeFileSync(join(out, 'secret.rhai'), 'fn build() { box(1, 1, 1) }'); const main = d.models[0]!; const before = readFileSync(join(p.folder, main), 'utf8')
    writeFileSync(join(p.folder, main), 'import "../../secret" as s;\nfn build() { s::build() }'); check(await call('models.restore', p.id, v.id).then(() => readFileSync(join(p.folder, main), 'utf8') === before, () => false), 'older version brought back')
    check((await call('models.detail', p.id)).versions.length === 1, 'the same content is not stored twice')
    await page.reload(); await page.waitForSelector('.app'); await open(p.name); await page.waitForSelector('.stage-view[data-loading=false]', { timeout: 15_000 }); await wait(500)
    check(await drawn() > 1500, 'model visible in Cubix', `${await drawn()} pixels`); await page.screenshot({ path: join(out, 'studio.png') })
    await page.locator('.stage-view canvas').click(); await wait(300); check((await page.locator('.taskbox .tag').innerText().catch(() => '')).length > 1, 'part chosen by click')
    for (const [i, n] of ['versions', 'parts', 'checks', 'export', 'tools'].entries()) { await page.locator('.model-work > .stack').nth(1).locator('.segmented [role=radio]').nth(i).click(); await wait(500); await page.screenshot({ path: join(out, `tab-${n}.png`) }) }
    await call('models.remove', p.id); check((await call('models.info')).projects.length === 0 && existsSync(join(p.folder, main)), 'removed, folder stays')
  }
  if (wanted('sword')) await run('sword', { goal: 'Erstelle ein Fantasy-Schwert für mein Spiel: breite Stahlklinge mit Hohlkehle, goldene geschwungene Parierstange, Ledergriff, Knauf mit rotem Edelstein.' })
  if (wanted('robot')) await run('robot', { goal: 'Erstelle einen mechanischen Roboter, etwa 1,8 m groß, mit metallischer Rüstung, blauen Leuchtelementen und sichtbaren Gelenken an Schultern, Ellbogen, Hüfte und Knien.' }, 12)
  if (wanted('creature')) await run('creature', { goal: 'Erstelle ein organisches Lebewesen: einen kleinen Drachen mit Flügeln, vier Beinen, langem Schwanz und Hörnern.' }, 18)
  if (wanted('building')) await run('building', { goal: 'Erstelle einen mittelalterlichen Wachturm aus Stein mit Tür, Fenstern, Zinnen und einem Holzdach.' })
  if (wanted('landscape')) await run('landscape', { goal: 'Erstelle eine kleine Landschaft: eine Insel mit Hügel, Bäumen, Felsen und einem Teich, etwa 20 m breit.' }, 12)
  if (wanted('edit')) {
    const src = join(out, 'kiste.glb'); copyFileSync(process.env['MODEL_GLB'] ?? '', src); const p = await run('edit', { goal: 'Verbessere dieses vorhandene Modell: Die Kanten sollen sauberer wirken, und es soll oben einen Metallgriff bekommen. Die Grundform bleibt erhalten.', source: src }); check((await call('models.detail', p.id)).versions.length >= 2, 'foreign model improved')
  }
  if (wanted('parts')) await run('parts', { goal: 'Setze ein Modell aus mehreren einzelnen Teilen zusammen: eine Schubkarre aus Wanne, Rahmen, Rad mit Achse, zwei Griffen und zwei Stützen. Jedes Teil ist ein eigenes benanntes Objekt.' })
  if (wanted('texture')) {
    const p = await run('texture', { goal: 'Erstelle einen einfachen runden Steinbrunnen mit Holzdach. Erstelle dafür mit Material Maker ein Steinmaterial und lege es auf die Steinteile.' }, 12), v = (await call('models.detail', p.id)).versions[0]!
    check(v.textured, 'Qwen4 put a Material Maker texture on the model'); if (v.textured) { const g = parseGlb(await bytes(p.id, v.id, true)); check(g.json['images'].length >= 3, 'textures inside the GLB', g.json['materials'].map((m: { name: string }) => m.name)); const e = await call('models.export', p.id, v.id, 'glb'); const f = readFileSync(join(p.folder, e.files[0]!)); check(parseGlb(f).json['images'].length >= 3 && readModel(f, '.glb').triangles > 100, 'exported GLB read back with textures') }
  }
  // A hidden window paints no pictures, so it is shown for the last check without taking the focus.
  if (only.length && !only.includes('engine')) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.showInactive())
  if (only.length && !only.includes('engine')) for (const p of (await call('models.info')).projects) { await page.reload(); await page.waitForSelector('.app'); await open(p.name); await page.waitForSelector('.stage-view[data-loading=false]', { timeout: 20_000 }); await wait(600); await page.screenshot({ path: join(out, `cubix-${only.join('-')}-${p.id}.png`) }); check(await drawn() > 1500, `${p.name}: visible in Cubix`) }
} catch (e) { check(false, 'run', (e as Error).stack) } finally { await app.close(); for (const f of made) { if (existsSync(f)) cpSync(f, join(out, 'projects', f.split(/[\\/]/).at(-1)!), { recursive: true }); if (/Cubix[\\/]3D[\\/]/.test(resolve(f)) && process.env['KEEP'] !== '1') rmSync(f, { recursive: true, force: true }) } }
async function open(name: string): Promise<void> { await page.locator('aside').getByRole('button', { name: 'Game Studio' }).click(); await page.getByText('3D Asset Studio', { exact: true }).first().click(); await page.locator('.model-grid button').filter({ hasText: name }).first().click() }
/** Pixels of the 3D view that are not background. */
async function drawn(): Promise<number> { const png = (await page.locator('.stage-view').last().screenshot()).toString('base64'); return page.evaluate(async (b) => { const i = new Image(); i.src = `data:image/png;base64,${b}`; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d')!; x.drawImage(i, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data, m = ((c.height >> 1) * c.width + (c.width >> 1)) * 4; let n = 0; const e = 4 * 5; for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k]! - d[e]!) + Math.abs(d[k + 1]! - d[e + 1]!) + Math.abs(d[k + 2]! - d[e + 2]!) > 60) n++; return d[m + 3] ? n : 0 }, png) }
