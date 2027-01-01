/** First start with an empty profile: setup, real download with stop and resume, languages. Usage: [CUBIX_EXE=…] node tests/e2e/firstrun.ts <empty dir> */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { check, launch } from './app.ts'
const [out = ''] = process.argv.slice(2), profile = join(out, 'profile'), data = join(out, 'data')
rmSync(out, { recursive: true, force: true }); mkdirSync(data, { recursive: true })
const parts = (): number => (existsSync(data) ? readdirSync(data, { recursive: true, withFileTypes: true }).filter((d) => d.isFile() && !d.name.endsWith('.json')).reduce((n, d) => n + statSync(join(d.parentPath, d.name)).size, 0) : 0)
process.env['CUBIX_LANG'] = 'en'
let a = await launch(profile, data)
a.page.setDefaultTimeout(10_000)
try {
  await a.page.waitForSelector('.setup'); check(/Cubix sets up your local AI/.test(await a.page.locator('.setup').innerText()), 'setup assistant appears'); await a.page.screenshot({ path: join(out, 'setup.png') })
  await a.page.getByRole('button', { name: /^Download and set up/ }).click()
  await a.page.waitForFunction(() => /\d.*GB of|\d.*MB of/.test(document.querySelector('.setup')?.textContent ?? ''), null, { timeout: 25_000 }); await a.page.waitForTimeout(5000)
  await a.page.screenshot({ path: join(out, 'progress.png') }); await a.page.getByRole('button', { name: 'Stop' }).click(); await a.page.waitForTimeout(1500)
  const first = parts(); check(first > 1e6, 'download runs and stops', `${(first / 1e6).toFixed(0)} MB`)
  await a.app.close(); a = await launch(profile, data); a.page.setDefaultTimeout(10_000)
  await a.page.waitForSelector('.setup'); const t = Date.now(); await a.call('setup.install', ['chat']); await a.page.waitForTimeout(5000); await a.call('setup.cancel'); await a.page.waitForTimeout(1000)
  check(parts() > first, 'download resumes after a restart', `${(parts() / 1e6).toFixed(0)} MB after ${Date.now() - t} ms`)
  await a.call('setup.install', ['graph']); for (let i = 0; i < 60 && !(await a.call('setup.info')).features.find((f) => f.feature === 'graph')?.ready; i++) await a.page.waitForTimeout(1000)
  check((await a.call('setup.info')).features.find((f) => f.feature === 'graph')?.ready === true, 'small feature installs completely'); check((await a.call('setup.verify', 'graph')).length === 0, 'checksums are right')
  await a.page.getByRole('button', { name: 'Set up later' }).click(); await a.page.waitForSelector('.composer'); check(true, 'app opens without a model')
  await a.app.close()
  for (const l of (process.env['LANGS'] ?? 'de,es,fr,it,pt,zh,ja').split(',')) {
    process.env['CUBIX_LANG'] = l; a = await launch(profile, 'E:/CubixData'); await a.page.waitForTimeout(700)
    const later = a.page.locator('.setup .row button').last(); if (await later.isVisible().catch(() => false)) await later.click()
    await a.page.locator('aside button', { has: a.page.locator('.lucide-gamepad-2') }).first().click().catch(() => {}); await a.page.waitForTimeout(500); await a.page.screenshot({ path: join(out, `lang-${l}.png`) })
    const wide = await a.page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.scrollWidth > b.clientWidth + 2 && b.clientWidth > 0).map((b) => b.textContent)), d = JSON.parse(readFileSync(`src/shared/locales/${l}.json`, 'utf8')) as Record<string, string>
    check((await a.page.locator('.games-body').innerText()).includes(d['Game development agents']!), `language ${l}`, wide.length ? `cut off: ${wide.join(' / ')}` : ''); await a.app.close()
  }
} catch (e) { check(false, 'run', (e as Error).stack); await a.page.screenshot({ path: join(out, 'failed.png') }).catch(() => {}); await a.app.close().catch(() => {}) }
