/** Starts the real app with its own test profile. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'
import type { Api, Channel } from '../../src/shared/api.ts'

export async function launch(profile: string, dataDir?: string): Promise<{ app: ElectronApplication; page: Page; call: <C extends Channel>(c: C, ...a: Parameters<Api[C]>) => Promise<Awaited<ReturnType<Api[C]>>> }> {
  mkdirSync(profile, { recursive: true })
  if (dataDir) writeFileSync(join(profile, 'location.json'), JSON.stringify({ dataDir }))
  const exe = process.env['CUBIX_EXE']
  // CUBIX_TEST_OFFLINE_LOG: no connection leaves this computer, and there is no trace of another assistant or a cloud key in the environment.
  const offline = !!process.env['CUBIX_TEST_OFFLINE_LOG'], block = offline ? ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost'] : []
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !offline || !/_api_key$|_auth_token$|_base_url$/i.test(k)))
  if (offline && !exe) block.unshift('-r', resolve('tests/fixtures/offline.cjs'))
  const app = await _electron.launch({ ...(exe ? { executablePath: exe, args: block } : { args: [...block, resolve('.')] }), env: { ...env, CUBIX_USER_DATA: resolve(profile) } as Record<string, string> })
  app.process().stderr?.on('data', (d: Buffer) => { const t = d.toString(); if (/error/i.test(t) && !/DevTools|gpu|cache/i.test(t)) console.log('[app]', t.trim().slice(0, 300)) })
  const page = await app.firstWindow()
  page.on('console', (m) => { if (m.type() === 'error') console.log('[ui]', m.text().slice(0, 300)) })
  page.on('pageerror', (e) => console.log('[ui-absturz]', e.message))
  await page.waitForSelector('.app', { timeout: 20000 })
  const call = ((c: string, ...a: unknown[]) => page.evaluate(([ch, args]) => (window as never as { cubix: { invoke: (...x: unknown[]) => unknown } }).cubix.invoke(ch, ...(args as unknown[])), [c, a] as const)) as never
  return { app, page, call }
}
export const check = (ok: boolean, name: string, info: unknown = ''): void => { console.log(ok ? 'OK    ' : 'FEHLER', name, typeof info === 'string' ? info : JSON.stringify(info)); if (!ok) process.exitCode = 1 }
