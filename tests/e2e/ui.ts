import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { check, launch } from './app.ts'
const [shots, data] = process.argv.slice(2) as [string, string]
const profile = join(shots, 'profil-ui'); rmSync(profile, { recursive: true, force: true })
const { app, page, call } = await launch(profile, data)
const shot = (n: string): Promise<unknown> => page.screenshot({ path: join(shots, `${n}.png`) })
await call('settings.save', { theme: 'dark', effort: 'low' }); await page.reload(); await page.waitForSelector('.app aside')
await shot('1-start')
await page.getByLabel('Nachricht').fill('Schreibe eine kurze Python-Funktion, die prüft, ob eine Zahl prim ist, und erkläre sie in zwei Sätzen.')
await page.keyboard.press('Enter')
await page.waitForSelector('.msg.assistant .md', { timeout: 90000 }); await page.waitForSelector('.send[aria-label="Senden"]', { timeout: 60000 })
const chat = (await call('chats.list', ''))[0]!, msgs = await call('chats.messages', chat.id)
check(msgs.at(-1)!.content.includes('def '), 'Chat-Antwort mit Code', msgs.at(-1)!.stats); check(chat.title !== 'Neuer Chat', 'Automatischer Titel', chat.title)
await page.waitForTimeout(300); await shot('2-chat')
for (const [n, l] of [['3-bilder', 'Bilder'], ['4-videos', 'Videos'], ['5-musik', 'Musik'], ['6-verbindungen', 'Verbindungen'], ['7-projekte', 'Projekte'], ['8-einstellungen', 'Einstellungen']] as const) { await page.getByRole('button', { name: l, exact: true }).click(); await page.waitForTimeout(250); if (l === 'Einstellungen') await page.getByRole('radio', { name: 'Modelle' }).click(); await page.waitForTimeout(250); await shot(n) }
await call('settings.save', { theme: 'light' }); await page.reload(); await page.waitForSelector('.app aside'); await page.locator('.chat-link').first().click(); await page.waitForTimeout(400); await shot('9-hell')
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(480, 760)); await page.waitForTimeout(400); await shot('10-schmal')
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth); check(!overflow, 'Kein Überlauf im schmalen Fenster')
const remote = await page.evaluate(() => fetch('https://example.com').then(() => 'erreicht', () => 'blockiert')); check(remote === 'blockiert', 'Oberfläche hat keinen Internetzugriff')
await app.close()
