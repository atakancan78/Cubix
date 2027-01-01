// Builds a Rust command line engine from source and collects the licenses of everything in it. Used by build-craft.mjs and build-geomeshy.mjs.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

export function buildEngine({ src, out, pkg, bin, title, commit, licensesOnly }) {
  mkdirSync(out, { recursive: true })
  if (!licensesOnly) {
    // Without this the program would contain the folders, and with them the user name, of whoever builds it.
    const home = process.env.CARGO_HOME ?? join(homedir(), '.cargo'), rustup = process.env.RUSTUP_HOME ?? join(homedir(), '.rustup')
    const flags = ['-C', 'target-feature=+crt-static', '-C', 'link-arg=/PDBALTPATH:%_PDB%', `--remap-path-prefix=${homedir()}=home`, `--remap-path-prefix=${rustup}=rustup`, `--remap-path-prefix=${home}=cargo`, `--remap-path-prefix=${src}=src`]
    execFileSync('cargo', ['build', '--release', '--locked', '-p', pkg, '--bin', bin], { cwd: src, stdio: 'inherit', env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') } })
    const file = join(src, `target/release/${bin}.exe`), data = readFileSync(file)
    for (const enc of ['utf8', 'utf16le']) if (data.includes(Buffer.from(basename(homedir()), enc))) throw new Error(`${bin}.exe contains the name of your user folder.`)
    copyFileSync(file, join(out, `${bin}.exe`))
  }
  const meta = JSON.parse(execFileSync('cargo', ['metadata', '--locked', '--format-version', '1', '--filter-platform', 'x86_64-pc-windows-msvc'], { cwd: src, maxBuffer: 1 << 28 }))
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n])), packages = new Map(meta.packages.map((p) => [p.id, p])), used = new Set(), queue = [meta.packages.find((p) => p.name === pkg).id]
  while (queue.length) { const id = queue.pop(); if (used.has(id)) continue; used.add(id); for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind !== 'dev')) queue.push(d.pkg) }
  const texts = new Map(), rows = [], without = []
  for (const p of [...used].map((id) => packages.get(id)).filter((p) => p.source).sort((a, b) => a.name.localeCompare(b.name))) {
    // Packages from a git workspace keep their license files in the root folder of the workspace.
    let files = [], dir = dirname(p.manifest_path)
    for (let i = 0; i < 4 && !files.length && !/^(src|checkouts|registry)$/.test(basename(dir)); i++, dir = dirname(dir)) files = readdirSync(dir).filter((f) => /^(licen[sc]e|copying|notice|unlicense)/i.test(f) && !/\.(rs|toml)$/i.test(f)).map((f) => join(dir, f))
    rows.push(`${p.name} ${p.version} | ${p.license ?? 'see file'} | ${p.repository ?? ''}`)
    if (!files.length) without.push(`${p.name} ${p.version} (${p.license})`)
    for (const f of files) try { const t = readFileSync(f, 'utf8').replace(/\r\n/g, '\n').trim(); texts.set(t, [...(texts.get(t) ?? []), `${p.name} ${p.version}`]) } catch { /* a folder of licenses */ }
  }
  writeFileSync(join(out, 'THIRD-PARTY-LICENSES.txt'), `${title}, built from commit ${commit}\nPackages that are part of the program or were used to build it: ${rows.length}\n\nname version | license | source\n${rows.join('\n')}\n${without.length ? `\nThese packages contain no license file of their own; the license named above applies:\n${without.join('\n')}\n` : ''}\n${[...texts].map(([t, n]) => `${'='.repeat(78)}\n${n.join(', ')}\n${'-'.repeat(78)}\n${t}\n`).join('\n')}`)
  const bad = rows.filter((r) => /\b(A?GPL|SSPL|BUSL)/.test(r.split('|')[1]) && !/ OR /.test(r.split('|')[1]))
  console.log(`${rows.length} packages, ${texts.size} license texts, ${without.length} without own file${bad.length ? `\nCHECK: ${bad.join('\n')}` : ', no copyleft license that forbids bundling'}`)
}
