/** Writes THIRD-PARTY-NOTICES.md and, for the installer, resources/licenses/npm-packages.txt with the full licence texts from the component catalog and the installed packages. Usage: node scripts/make-notices.ts */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface Entry { name: string; version: string; license: string; text: string }
const catalog = JSON.parse(readFileSync('resources/catalog.json', 'utf8')) as { name: string; license: string; source?: string; homepage?: string }[]
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { version?: string; dev?: boolean; license?: string }> }
/** Dev packages whose code ends up in the interface bundle. */
const bundled = new Set<string>()
const deps = (name: string): void => { if (bundled.has(name)) return; const f = join('node_modules', name, 'package.json'); if (!existsSync(f)) return; bundled.add(name); for (const d of Object.keys((JSON.parse(readFileSync(f, 'utf8')) as { dependencies?: object }).dependencies ?? {})) deps(d) }
for (const n of ['react', 'react-dom', 'react-markdown', 'remark-gfm', 'rehype-highlight', 'highlight.js', 'lucide-react', '@fontsource-variable/instrument-sans', '@fontsource-variable/jetbrains-mono']) deps(n)
const list: Entry[] = []
for (const [path, p] of Object.entries(lock.packages)) {
  const name = path.split('node_modules/').at(-1)!
  if (!path || (p.dev && !bundled.has(name)) || !existsSync(path)) continue
  const file = readdirSync(path).find((f) => /^(licen[sc]e|copying)/i.test(f)), pkg = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')) as { license?: string | { type: string } }
  list.push({ name, version: p.version ?? '', license: typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? p.license ?? 'see text', text: file ? readFileSync(join(path, file), 'utf8').trim() : '' })
}
list.sort((a, b) => a.name.localeCompare(b.name))
const groups = new Map<string, string[]>()
for (const e of list) if (e.text) groups.set(e.text, [...(groups.get(e.text) ?? []), `${e.name} ${e.version}`])
writeFileSync('THIRD-PARTY-NOTICES.md', `# Third-party notices

## Shipped in the installer

- Electron and Chromium: MIT and others, see LICENSES.chromium.html in the program folder
- acestep.cpp: MIT, see resources/ace-step/LICENSE.txt
- Microsoft Visual C++ runtime: redistributable files of Microsoft
- Awesome GameDev Agent Skills (resources/gamedev/packs/gamedev-skills): Apache-2.0, see LICENSE and NOTICE there. Selected files. Three files were changed by Cubix and say so at the end.
- UEFN Dream Bot Team (resources/gamedev/packs/uefn-team): MIT, see LICENSE and THIRD-PARTY-NOTICES.md there. Selected files, adapted to Cubix: names of folders and programs were changed.
- Craft Anything command line engine (resources/craft-engine): MIT or Apache-2.0, built from commit 496d42c of https://github.com/storytold/craft-anything without changes, see LICENSE-MIT, LICENSE-APACHE, NOTICE and ATTRIBUTION.md there. The Rust packages in it and their licenses are in THIRD-PARTY-LICENSES.txt. Among them is option-ext (MPL-2.0, unchanged), whose source is at https://crates.io/crates/option-ext. This software is based in part on the work of the Independent JPEG Group.
- GeoMeshy (resources/geomeshy): MIT, see LICENSE and THIRD-PARTY-LICENSES.txt there. Built from the unchanged source. The human base mesh is CC0 (MakeHuman).
- three.js r170 (viewer): MIT, see THREE-LICENSE.txt in resources/geomeshy
- npm packages listed below

## Downloaded on demand from the original publishers

${[...new Map(catalog.map((c) => [c.name.replace(/ \((CUDA|Vulkan|CPU).*\)| UD-.*/, ''), c])).entries()].map(([n, c]) => `- ${n}: ${c.license}${c.source ?? c.homepage ? `, ${c.source ?? c.homepage}` : ''}`).join('\n')}

The licence texts of Graphify and Material Maker are in resources/licenses.

Supertonic 3 is licensed under OpenRAIL-M, which forbids certain uses of generated voices, among them deception and impersonation. These terms apply to everyone who uses the voices.

## npm packages

${list.map((e) => `- ${e.name} ${e.version}: ${e.license}`).join('\n')}

The full licence texts of these packages are written by the build to resources/licenses/npm-packages.txt and are part of every installer.
`)
writeFileSync('resources/licenses/npm-packages.txt', `Licence texts of the npm packages in Cubix\n\n${[...groups].map(([t, n]) => `${'='.repeat(78)}\n${n.join(', ')}\n${'-'.repeat(78)}\n${t}\n`).join('\n')}`)
console.log(`${list.length} packages, without licence file: ${list.filter((e) => !e.text).map((e) => `${e.name} (${e.license})`).join(', ') || 'none'}`)
