// Builds the Craft Anything command line engine from source and collects the licenses of everything in it.
// Usage: node scripts/build-craft.mjs <source folder of craft-anything> [--licenses-only]
// Needs Rust (see rust-toolchain.toml of the source) and the Visual Studio C++ build tools. The source folder should be a copy: cargo writes into target/.
import { copyFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildEngine } from './rust-engine.mjs'

/** Tested revision of https://github.com/storytold/craft-anything */
const COMMIT = '496d42c751dc5fa2bd26b7fd57d23c02a8ad9c02'
const src = resolve(process.argv[2] ?? ''), out = resolve('resources/craft-engine')
if (!process.argv[2] || !existsSync(join(src, 'apps/craft-anything-cli/Cargo.toml'))) { console.error(`Give the source folder of craft-anything (commit ${COMMIT}).`); process.exit(1) }
buildEngine({ src, out, pkg: 'craft-anything-cli', bin: 'craft-anything-cli', title: 'Craft Anything command line engine', commit: COMMIT, licensesOnly: process.argv.includes('--licenses-only') })
for (const f of ['LICENSE', 'LICENSE-MIT', 'LICENSE-APACHE', 'NOTICE', 'ATTRIBUTION.md']) if (existsSync(join(src, f))) copyFileSync(join(src, f), join(out, f))
