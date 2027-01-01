/** Takes the pictures for the README from the real app with the real Qwen4. Usage: node tests/e2e/screenshots.ts <out dir> <data dir> */
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch } from './app.ts'

const [out = '', data = ''] = process.argv.slice(2), made: string[] = []
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
const { app, page, call } = await launch(join(out, 'app'), data), wait = (ms: number): Promise<void> => page.waitForTimeout(ms)
const shot = async (n: string): Promise<void> => { await wait(900); await page.screenshot({ path: join(out, `${n}.png`) }); console.log('shot', n) }
const until = async (id: string, minutes: number): Promise<void> => {
  const t0 = Date.now(); let started = false
  while (Date.now() - t0 < minutes * 60_000) {
    await wait(500); const i = await call('app.info'); if (i.running.includes(id)) started = true
    for (const a of i.approvals) await call('chat.approve', a.id, 'once')
    if (started && !i.running.includes(id)) return
  }
  await call('chat.stop', id)
}
try {
  await call('settings.save', { language: 'en', theme: 'dark', donateReminder: false })
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]!; w.setContentSize(1440, 900); w.showInactive() })
  await page.reload(); await page.waitForSelector('.app')
  const chat = await call('chats.create', 'chat', null)
  await call('chat.send', chat.id, 'Write a short Python function that finds the most frequent word in a text, and explain it in two sentences.', [], 'low'); await until(chat.id, 4)
  await page.reload(); await page.waitForSelector('.app'); await page.locator('.chat-link').first().click(); await shot('chat')
  const studio = async (area: string): Promise<void> => { await page.locator('aside').getByRole('button', { name: 'Game Studio' }).click(); await page.getByText(area, { exact: true }).first().click(); await wait(1200) }
  await studio('Game Development Agents').catch(() => {}); await shot('agents')
  await studio('Material Maker').catch(() => {}); await shot('materials')
  const p = await call('models.create', { goal: 'Create a medieval watchtower made of stone with a door, windows, battlements and a wooden roof.', source: '', reference: '' }); made.push(p.folder)
  await until(p.chatId, 12)
  await page.reload(); await page.waitForSelector('.app'); await studio('3D Asset Studio'); await page.locator('.model-grid button').filter({ hasText: p.name }).first().click()
  await page.waitForSelector('.stage-view[data-loading=false]', { timeout: 20_000 }); await shot('3d-studio')
} catch (e) { console.log('FEHLER', (e as Error).message); process.exitCode = 1; await shot('failed').catch(() => {}) }
finally { await app.close(); for (const f of made) if (existsSync(f) && /Cubix[\\/]3D[\\/]/.test(resolve(f))) rmSync(f, { recursive: true, force: true }) }
