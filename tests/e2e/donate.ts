/** The donation button in the sidebar and under Settings, About. Usage: [CUBIX_EXE=…] [REAL=1] node tests/e2e/donate.ts <out dir>. REAL=1 really opens the page in the default browser once. */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DONATE_URL } from '../../src/shared/donate.ts'
import { check, launch } from './app.ts'
const [out = ''] = process.argv.slice(2); rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
process.env['CUBIX_LANG'] = 'de'
const { app, page, call } = await launch(join(out, 'profile'), 'E:/CubixData'); page.setDefaultTimeout(15_000)
try {
  await app.evaluate(({ shell }, real) => { const g = globalThis as unknown as { opened: string[] }, open = shell.openExternal.bind(shell); g.opened = []; shell.openExternal = async (u) => { if (real) { await open(u); real = false } g.opened.push(u) } }, !!process.env['REAL'])
  const opened = (): Promise<string[]> => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
  for (const theme of ['light', 'dark'] as const) {
    await call('settings.save', { theme }); await page.reload(); await page.waitForSelector('.app aside')
    const b = page.locator('aside .donate'); check(await b.innerText() === 'Cubix unterstützen' && await b.locator('svg').count() === 1, `sidebar button, ${theme}`); await page.screenshot({ path: join(out, `side-${theme}.png`) })
    const n = (await opened()).length; await b.click(); await page.waitForTimeout(1500); check((await opened()).length === n + 1 && (await opened()).at(-1) === DONATE_URL, 'click opens the PayPal page', (await opened()).at(-1))
    const u = page.locator('.support'); check(/Cubix unterstützen/.test(await u.innerText()), 'button below the chat box'); await u.click(); await page.waitForTimeout(400); check((await opened()).length === n + 2, 'it opens the page')
    await page.getByRole('button', { name: 'Einstellungen' }).click(); await page.locator('main').getByText('Über', { exact: true }).click(); await page.waitForTimeout(400)
    const card = page.locator('.card', { hasText: 'Unterstütze den Entwickler, damit Cubix weiterhin verbessert und weiterentwickelt werden kann. Vielen Dank für deine Unterstützung!' }); check(await card.count() === 1, 'text under About'); await page.screenshot({ path: join(out, `about-${theme}.png`) })
    await card.getByRole('button').click(); await page.waitForTimeout(500); check((await opened()).length === n + 3, 'button under About works')
  }
  await page.locator('aside nav button').first().click(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(480, 760)); await page.waitForTimeout(500); check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a narrow window'); await page.screenshot({ path: join(out, 'narrow.png') })
} catch (e) { check(false, 'run', (e as Error).stack) } finally { await app.close() }
