/** The donation reminder. Usage: [CUBIX_EXE=…] [REAL_TIME=1] node tests/e2e/reminder.ts <out dir>. REAL_TIME=1 waits two real periods of ten minutes instead of moving the clock forward. */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DONATE_URL } from '../../src/shared/donate.ts'
import { check, launch } from './app.ts'
const [out = ''] = process.argv.slice(2), real = !!process.env['REAL_TIME']; rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
process.env['CUBIX_LANG'] = 'de'
const { app, page, call } = await launch(join(out, 'profile'), 'E:/CubixData'); page.setDefaultTimeout(15_000)
const card = page.locator('.donate-card'), shown = (): Promise<number> => card.count(), wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
let x = 300
/** Uses Cubix for a while: the mouse moves at least every 30 seconds. */
const use = async (s: number): Promise<void> => { for (let left = s; left > 0; left -= 30) { await page.mouse.move((x = x === 300 ? 320 : 300), 300); const n = Math.min(30, left) * 1000; if (real) await wait(n); else await page.clock.runFor(n) } }
const reload = async (): Promise<void> => { await page.reload(); await page.waitForSelector('.app aside') }
try {
  await app.evaluate(({ shell }) => { const g = globalThis as unknown as { opened: string[] }; g.opened = []; shell.openExternal = async (u) => { g.opened.push(u) } })
  const opened = (): Promise<string[]> => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
  if (!real) await page.clock.install()
  await call('settings.save', { theme: 'light' }); await reload()
  const begin = Date.now()
  await use(585); check(await shown() === 0, 'nothing before ten minutes'); await use(25); check(await shown() === 1, 'appears after ten minutes of use', real ? `${Math.round((Date.now() - begin) / 1000)} s` : ''); check((await opened()).length === 0, 'PayPal does not open by itself')
  const text = await card.innerText(); check(text.includes('Unterstütze Cubix ❤️') && text.includes('Gefällt dir Cubix? Unterstütze den Entwickler, damit diese Software weiterentwickelt und verbessert werden kann. Jeder Beitrag hilft. Vielen Dank!') && text.includes('Jetzt spenden'), 'wording'); await page.screenshot({ path: join(out, 'light.png') })
  await page.locator('aside').getByRole('button', { name: 'Chat', exact: true }).click()
  const input = page.locator('.composer textarea, main textarea').first(); await input.click(); await page.keyboard.type('Hallo'); check(await input.inputValue() === 'Hallo' && await shown() === 1, 'typing goes on while it is visible')
  await card.getByRole('button', { name: 'Schließen' }).first().click(); check(await shown() === 0, 'closes')
  await use(580); check(await shown() === 0, 'stays away for ten minutes'); await use(30); check(await shown() === 1, 'comes back after ten more minutes')
  if (!real) {
    await use(1300); check(await shown() === 1, 'never more than one')
    await call('settings.save', { theme: 'dark' }); await page.evaluate(() => { document.documentElement.dataset['theme'] = 'dark' }); await wait(300); await page.screenshot({ path: join(out, 'dark.png') })
    await card.getByRole('button', { name: 'Jetzt spenden' }).click(); await wait(400); check(JSON.stringify(await opened()) === JSON.stringify([DONATE_URL]) && await shown() === 0, 'a click opens the PayPal page once', (await opened()).join())
    await page.clock.runFor(1_500_000); check(await shown() === 0, 'time stands still while nobody uses Cubix')
    await use(420); await wait(300); await reload(); await use(300); check(await shown() === 1, 'the time already used survives a restart'); await card.getByRole('button', { name: 'Schließen' }).last().click()
    // A running answer: the state comes from the main process like in everyday use.
    const busy = (status: string): Promise<void> => app.evaluate(({ BrowserWindow }, s) => { BrowserWindow.getAllWindows()[0]!.webContents.send('cubix:chat', { type: 'status', chatId: 'x', status: s }) }, status)
    await busy('thinking'); await wait(300); await use(900); check(await shown() === 0, 'does not disturb a running answer'); await busy('idle'); await wait(300); await use(10); check(await shown() === 1, 'appears once the work is done')
    await page.getByRole('button', { name: 'Einstellungen' }).click(); await page.locator('main').getByText('Über', { exact: true }).click(); await page.getByLabel('Spendenhinweis alle 10 Minuten aktiver Nutzung anzeigen').click(); await use(10); check(await shown() === 0, 'the switch hides it at once'); await use(1400); check(await shown() === 0, 'and it stays off')
    await reload(); await use(1400); check(await shown() === 0, 'also after a restart')
  }
} catch (e) { check(false, 'run', (e as Error).stack) } finally { await app.close() }
