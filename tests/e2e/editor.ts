/** Opens a material in Material Maker's own window, saves it from outside and checks that the preview follows. Usage: node tests/e2e/editor.ts <profile> <data dir> */
import { spawnSync } from 'node:child_process'
import { rmSync, statSync, utimesSync } from 'node:fs'
import { check, launch } from './app.ts'
const [profile = '', data = ''] = process.argv.slice(2)
rmSync(profile, { recursive: true, force: true })
const { app, page, call } = await launch(profile, data)
const windows = (): { Id: number; MainWindowTitle: string }[] => JSON.parse(spawnSync('powershell', ['-NoProfile', '-Command', "ConvertTo-Json -Compress @(Get-Process material_maker* -ErrorAction SilentlyContinue | Select-Object Id,MainWindowTitle)"]).stdout.toString() || '[]')
const before = new Set(windows().map((w) => w.Id))
const m = await call('materials.fromTemplate', (await call('materials.templates')).find((t) => /wood/i.test(t))!, 'Editor test')
await call('materials.open', m.id); await page.waitForTimeout(9000)
const mine = windows().filter((w) => !before.has(w.Id)); check(mine.length > 0, 'Material Maker opens the material', mine)
check(await call('materials.open', m.id).then(() => false, (e: Error) => /already open/.test(e.message)), 'a second window for the same material is refused')
const t0 = statSync(m.maps['albedo']!).mtimeMs, file = m.maps['albedo']!.replace(/preview[\\/].*$/, 'material.ptex'); utimesSync(file, new Date(), new Date())
for (const w of mine) process.kill(w.Id)
await page.waitForTimeout(8000); check(statSync(m.maps['albedo']!).mtimeMs > t0, 'preview is rendered again after closing')
await call('materials.remove', m.id); await app.close()
