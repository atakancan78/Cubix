/** Installs version A, offers version B on a local server and lets Cubix update itself. Usage: node tests/e2e/update.ts <setup A> <dist folder B> <work dir>. Both built with CUBIX_TEST_BUILD=1 and CUBIX_UPDATE_URL=http://127.0.0.1:8099 */
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, join, resolve } from 'node:path'
import { check, launch } from './app.ts'
const [setup = '', dist = '', work = ''] = process.argv.slice(2), inst = resolve(work, 'Cubix'), exe = join(inst, 'Cubix.exe')
// After the update Cubix starts without the test profile, so it creates the normal one. It is removed at the end and must not exist before.
const real = join(process.env['APPDATA']!, 'Cubix'), cache = join(process.env['LOCALAPPDATA']!, 'cubix-updater')
if (existsSync(real) || existsSync(cache)) { console.log('A real Cubix profile exists. This test would delete it.'); process.exit(1) }
rmSync(work, { recursive: true, force: true })
const version = (): string => spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${exe}').VersionInfo.ProductVersion`]).stdout.toString().trim()
const server = createServer((q, r) => {
  const f = join(dist, basename(new URL(q.url!, 'http://x').pathname))
  if (!existsSync(f)) { r.writeHead(404).end(); return }
  const size = statSync(f).size, m = /bytes=(\d+)-(\d*)$/.exec(q.headers.range ?? '')
  if (m) { const a = Number(m[1]), b = m[2] ? Number(m[2]) : size - 1; r.writeHead(206, { 'content-length': b - a + 1, 'content-range': `bytes ${a}-${b}/${size}`, 'accept-ranges': 'bytes' }); createReadStream(f, { start: a, end: b }).pipe(r) } else { r.writeHead(200, { 'content-length': size, 'accept-ranges': 'bytes' }); createReadStream(f).pipe(r) }
}).listen(8099, '127.0.0.1')
spawnSync(setup, ['/S', `/D=${inst}`], { windowsVerbatimArguments: true }); const before = version(); check(!!before, 'version A installed', before)
process.env['CUBIX_EXE'] = exe; process.env['CUBIX_LANG'] = 'en'
const { page, call } = await launch(join(work, 'profile'), 'E:/CubixData')
await call('update.check').catch(() => {})
let s = await call('update.status')
for (let i = 0; i < 60 && s.state !== 'ready' && s.state !== 'error'; i++) { await page.waitForTimeout(1000); s = await call('update.status') }
check(s.state === 'ready', 'update found, downloaded and verified', s)
await call('update.install').catch(() => {})
let after = before
for (let i = 0; i < 60 && after === before; i++) { await new Promise((r) => setTimeout(r, 1000)); after = existsSync(exe) ? version() || before : before }
check(after !== before, 'Cubix updated itself', `${before} -> ${after}`); check(existsSync(join(work, 'profile', 'cubix.db')), 'data kept')
await new Promise((r) => setTimeout(r, 4000)); server.close()
spawnSync('powershell', ['-NoProfile', '-Command', `Get-Process Cubix -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe}' } | Stop-Process -Confirm:$false; Start-Sleep 1; Start-Process '${join(inst, 'Uninstall Cubix.exe')}' -ArgumentList '/S'`])
await new Promise((r) => setTimeout(r, 8000)); for (const d of [real, cache]) rmSync(d, { recursive: true, force: true })
check(!existsSync(exe) && !existsSync(real), 'test leaves nothing behind')
process.exit()
