import { execFile, spawn } from 'node:child_process'
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { VerseDiagnostic as Diagnostic } from '../../shared/studio.ts'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

interface Package { desc: { name: string; dirPath: string; settings: { role?: string; versePath?: string } }; readOnly: boolean }
interface Message { id?: number; method?: string; params?: { uri?: string; diagnostics?: { range: { start: { line: number } }; severity?: number; message: string }[]; items?: unknown[] } }

/** Epic's Verse language server, from the Verse extension of VS Code or from the package that UEFN brings along. Cubix does not contain it, it only starts it. */
export async function findCompiler(extensions: string, packages: string[] = []): Promise<string | null> {
  const all = (await readdir(extensions).catch(() => [])).filter((d) => /^epicgames\.verse-\d/.test(d)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).reverse()
  return all.map((d) => join(extensions, d, 'bin', 'Win64', 'verse-lsp.exe')).concat(packages).find((f) => existsSync(f)) ?? null
}

/**
 * Analyses the Verse files of a folder with Epic's compiler front end. Works on a copy: the server runs in a temporary
 * folder and never sees the project itself. Returns null if the server gives no answer.
 */
export async function compileVerse(exe: string, vproject: { file: string; same: boolean }, content: string, timeout = 40_000): Promise<Diagnostic[] | null> {
  const box = await mkdtemp(join(tmpdir(), 'cubix-verse-'))
  try {
    const src = join(box, 'Content'), project = join(box, 'vproject'), server = join(box, 'verse-lsp.exe')
    await mkdir(src); await mkdir(project)
    if (exe.toLowerCase().endsWith('.vsix')) { await promisify(execFile)(join(process.env['SystemRoot'] ?? 'C:/Windows', 'System32', 'tar.exe'), ['-xf', exe, '-C', box, 'extension/bin/Win64/verse-lsp.exe'], { windowsHide: true }); await copyFile(join(box, 'extension', 'bin', 'Win64', 'verse-lsp.exe'), server) } else await copyFile(exe, server)
    const files: string[] = []
    for (const e of await readdir(content, { recursive: true, withFileTypes: true })) {
      if (!e.isFile() || !e.name.endsWith('.verse') || e.name.endsWith('.digest.verse')) continue
      const from = join(e.parentPath, e.name), to = join(src, relative(content, from))
      await cp(from, to); files.push(to)
    }
    const spec = JSON.parse(await readFile(vproject.file, 'utf8')) as { packages: Package[] }
    for (const p of spec.packages) if (!p.readOnly) p.desc.dirPath = src.replaceAll('\\', '/')
    // Settings of another project: only the official packages are used, not its assets or its name.
    if (!vproject.same) for (const p of spec.packages) if (p.desc.settings.role === 'Source' || p.desc.name.endsWith('/Assets')) { if (p.readOnly) { p.desc.dirPath = join(box, 'Assets').replaceAll('\\', '/'); await mkdir(p.desc.dirPath, { recursive: true }) } p.desc.settings.versePath = '/localhost/Project' }
    await writeFile(join(project, 'Cubix.vproject'), JSON.stringify(spec))
    const folders = [...spec.packages.map((p) => ({ name: p.desc.name, uri: pathToFileURL(p.desc.dirPath).href })), { name: 'vproject', uri: pathToFileURL(project).href }]
    return await new Promise((done) => {
      const p = spawn(server, [], { cwd: box, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }), found = new Map<string, Diagnostic[]>()
      let buf = Buffer.alloc(0), quiet: NodeJS.Timeout | undefined, answered = false
      const finish = (): void => { clearTimeout(limit); clearTimeout(quiet); p.once('close', () => done(answered ? [...found.values()].flat() : null)); if (p.exitCode === null && p.pid) p.kill(); else done(answered ? [...found.values()].flat() : null) }
      const limit = setTimeout(finish, timeout)
      p.on('error', () => { clearTimeout(limit); done(null) }); p.stdin.on('error', () => {})
      const send = (m: object): void => { const s = JSON.stringify({ jsonrpc: '2.0', ...m }); p.stdin.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`) }
      const receive = (m: Message): void => {
        if (m.id === 1 && !m.method) {
          send({ method: 'initialized', params: {} })
          void Promise.all(files.map(async (f) => send({ method: 'textDocument/didOpen', params: { textDocument: { uri: pathToFileURL(f).href, languageId: 'verse', version: 1, text: await readFile(f, 'utf8') } } })))
        } else if (m.id !== undefined && m.method) send({ id: m.id, result: m.method === 'workspace/configuration' ? (m.params?.items ?? []).map(() => null) : m.method === 'workspace/workspaceFolders' ? folders : null })
        else if (m.method === 'textDocument/publishDiagnostics') {
          answered = true; const file = fileURLToPath(m.params!.uri!)
          if (file.toLowerCase().startsWith(src.toLowerCase())) {
            const now = (m.params!.diagnostics ?? []).map((d) => ({ file: relative(src, file), line: d.range.start.line + 1, error: (d.severity ?? 1) === 1, message: d.message }))
            // The server withdraws syntax errors of a file as soon as the next file is opened, although the text is the same.
            const kept = (found.get(file) ?? []).filter((x) => /^vErr:S/.test(x.message) && !now.some((n) => n.line === x.line && n.message === x.message))
            found.set(file, [...kept, ...now])
          }
          clearTimeout(quiet); quiet = setTimeout(finish, 2500)
        }
        if (process.env['CUBIX_VERSE_TRACE']) console.log(JSON.stringify(m).slice(0, 400))
      }
      p.stdout.on('data', (d: Buffer) => {
        buf = Buffer.concat([buf, d])
        for (;;) {
          const h = buf.indexOf('\r\n\r\n'), n = h < 0 ? NaN : Number(/Content-Length: (\d+)/i.exec(buf.toString('latin1', 0, h))?.[1])
          if (!(buf.length >= h + 4 + n)) break
          const body = buf.toString('utf8', h + 4, h + 4 + n); buf = buf.subarray(h + 4 + n); receive(JSON.parse(body) as Message)
        }
      })
      send({ id: 1, method: 'initialize', params: { processId: process.pid, rootUri: null, workspaceFolders: folders, capabilities: { workspace: { workspaceFolders: true, configuration: true }, textDocument: { publishDiagnostics: {} } } } })
    })
  } finally { await rm(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {}) }
}
