// Builds the GeoMeshy engine from source and collects its guides, example scripts and licenses.
// Usage: node scripts/build-geomeshy.mjs <source folder of GeoMeshy> [--licenses-only]
// Needs stable Rust and the Visual Studio C++ build tools. The source folder should be a copy: cargo writes into target/.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { buildEngine } from './rust-engine.mjs'

/** Tested revision of https://github.com/LucasLuchetta/GeoMeshy */
const COMMIT = 'a72c1ddba5db963e8ca17c445781795b555b83f4'
const src = resolve(process.argv[2] ?? ''), out = resolve('resources/geomeshy')
if (!process.argv[2] || !existsSync(join(src, 'crates/geomeshy-cli/Cargo.toml'))) { console.error(`Give the source folder of GeoMeshy (commit ${COMMIT}).`); process.exit(1) }
buildEngine({ src, out, pkg: 'geomeshy-cli', bin: 'geomeshy', title: 'GeoMeshy 0.2.3 command line engine', commit: COMMIT, licensesOnly: process.argv.includes('--licenses-only') })
const copy = (from, to) => { if (to.startsWith('guides/') && existsSync(join(out, to))) return; mkdirSync(dirname(join(out, to)), { recursive: true }); copyFileSync(join(src, from), join(out, to)) }
copy('LICENSE', 'LICENSE'); copy('crates/geomeshy-human/data/README.md', 'HUMAN-BASE-LICENSE.md'); copy('crates/geomeshy-render/web/vendor/three/LICENSE.txt', 'THREE-LICENSE.txt')
// The model reads these, pictures are not needed. Guides that are already there were adapted for Cubix and stay.
for (const f of ['SKILL.md', 'METHOD.md', 'AGENTS.md']) copy(f, `guides/${f}`)
for (const f of readdirSync(join(src, 'docs'))) if (f.endsWith('.md')) copy(`docs/${f}`, `guides/docs/${f}`)
for (const f of readdirSync(join(src, 'examples'), { recursive: true })) if (/\.(rhai|geo)$/.test(f)) copy(`examples/${f}`, `guides/examples/${f}`)
