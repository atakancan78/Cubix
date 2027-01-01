/** Builds the Cubix Browser Agent for Chrome, Edge and Firefox plus the native messaging host into resources/browser-agent. */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'

const src = resolve('browser-extension'), out = resolve('resources/browser-agent'), version = process.env.CUBIX_VERSION ?? JSON.parse(readFileSync('package.json', 'utf8')).version
const ids = JSON.parse(readFileSync(join(src, 'ids.json'), 'utf8')), messages = JSON.parse(readFileSync(join(src, 'messages.json'), 'utf8'))
rmSync(out, { recursive: true, force: true })
const js = {}
for (const name of ['background', 'page', 'popup']) {
  const r = await build({ configFile: false, logLevel: 'error', define: { __VERSION__: JSON.stringify(version) }, build: { write: false, minify: false, target: 'es2022', lib: { entry: join(src, 'src', `${name}.ts`), formats: ['iife'], name: `cubix_${name}` } } })
  js[name] = (Array.isArray(r) ? r[0] : r).output[0].code
}
const base = {
  manifest_version: 3, name: 'Cubix Browser Agent', version, description: '__MSG_description__', default_locale: 'en',
  icons: { 16: 'icons/16.png', 48: 'icons/48.png', 128: 'icons/128.png' }, action: { default_popup: 'popup.html', default_icon: { 16: 'icons/16.png', 48: 'icons/48.png' } },
  permissions: ['nativeMessaging', 'tabs', 'scripting', 'storage', 'alarms', 'webNavigation'], host_permissions: ['http://*/*', 'https://*/*']
}
const manifests = {
  chromium: { ...base, key: ids.publicKey, minimum_chrome_version: '120', incognito: 'not_allowed', background: { service_worker: 'background.js' } },
  firefox: { ...base, incognito: 'not_allowed', background: { scripts: ['background.js'] }, browser_specific_settings: { gecko: { id: ids.firefox[0], strict_min_version: '128.0', data_collection_permissions: { required: ['none'] } } } }
}
for (const [name, manifest] of Object.entries(manifests)) {
  const dir = join(out, name)
  mkdirSync(dir, { recursive: true })
  for (const [n, code] of Object.entries(js)) writeFileSync(join(dir, `${n}.js`), code)
  cpSync(join(src, 'src', 'popup.html'), join(dir, 'popup.html')); cpSync(join(src, 'icons'), join(dir, 'icons'), { recursive: true }); cpSync('LICENSE', join(dir, 'LICENSE'))
  for (const [l, m] of Object.entries(messages)) { mkdirSync(join(dir, '_locales', l), { recursive: true }); writeFileSync(join(dir, '_locales', l, 'messages.json'), JSON.stringify(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { message: v }])), null, 1)) }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2))
}
// The C# compiler is part of the .NET Framework that every Windows 10 and 11 contains.
const csc = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
if (!existsSync(csc)) throw new Error(`The C# compiler of Windows is missing: ${csc}`)
mkdirSync(join(out, 'host'), { recursive: true })
execFileSync(csc, ['/nologo', '/optimize+', '/target:winexe', '/platform:anycpu', `/win32icon:${resolve('resources/icon.ico')}`, `/out:${join(out, 'host', 'cubix-browser-host.exe')}`, join(src, 'host', 'CubixBrowserHost.cs')], { stdio: 'inherit' })
console.log(`Cubix Browser Agent ${version} built`)
