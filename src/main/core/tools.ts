import { replacePassage } from './passage.ts'
import { existsSync } from 'node:fs'
import { tr } from '../../shared/i18n.ts'
import { spawn } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { MediaItem, PlanStep } from '../../shared/types.ts'
import type { Database } from './db.ts'
import { extractText } from './documents.ts'

export interface ToolContext {
  /** Names the knowledge graph: the project, or the chat when it has no project. */
  graphId: string
  /** Folder the knowledge graph describes, if it is not the working folder. */
  graphFolder?: string
  /** Bundled folders that may be read without asking. */
  readRoots: string[]
  /** Checks a file an agent has just written; the text is added to the tool result. */
  review: (path: string) => Promise<string>
  delegate: (agent: string, task: string) => Promise<string>
  chatId: string; workspace: string; db: Database; signal: AbortSignal
  setPlan: (s: PlanStep[]) => void
  /** Asks the user. Throws when they decline. The key names what a permission for the whole chat would cover. */
  ask: (q: AskRequest) => Promise<void>
  trash: (path: string) => Promise<void>
  media: {
    image: (prompt: string, width: number, height: number, refs: string[], signal: AbortSignal) => Promise<MediaItem>
    music: (prompt: string, lyrics: string, seconds: number, signal: AbortSignal) => Promise<MediaItem>
    video: (prompt: string, seconds: number, image: string | undefined, signal: AbortSignal) => Promise<MediaItem>
  } | null
}
export interface AskRequest { key: string; title: string; detail: string; external: boolean; canRemember: boolean; /** The user does something themselves and then continues. */ handover?: boolean }
export interface ToolResult { text: string; media?: MediaItem[]; /** Picture files the model should look at. */ see?: string[] }
/** none: no question, write: change in the working folder, always: ask every time */
export type Consent = { level: 'none' } | { level: 'write' | 'always'; title: string; detail: string; external?: boolean }
type Args = Record<string, unknown>
export interface Tool {
  name: string; description: string; parameters: object; agentOnly?: boolean
  consent?: (a: Args, c: ToolContext) => Promise<Consent> | Consent
  run: (a: Args, c: ToolContext) => Promise<ToolResult>
}

const str = (a: Args, k: string): string => { const v = a[k]; if (typeof v !== 'string') throw new Error(`Parameter "${k}" is missing`); return v }
const num = (a: Args, k: string, d: number, min: number, max: number): number => { const v = Number(a[k] ?? d); return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d }
const obj = (props: Record<string, object>, required: string[] = Object.keys(props)): object => ({ type: 'object', properties: props, required })
const S = (description: string): object => ({ type: 'string', description })
const N = (description: string): object => ({ type: 'number', description })

const norm = (p: string): string => p.toLowerCase()
/** Resolves links even when the target does not exist yet. */
async function real(p: string): Promise<string> {
  const tail: string[] = []
  let cur = resolve(p)
  for (;;) {
    try { return join(await realpath(cur), ...tail) } catch {
      const up = dirname(cur)
      if (up === cur) return resolve(p)
      tail.unshift(relative(up, cur))
      cur = up
    }
  }
}
export async function locate(workspace: string, p: string): Promise<{ path: string; inside: boolean }> {
  if (/^\\\\|^\/\//.test(p)) throw new Error('Network and device paths are not allowed.')
  const path = await real(isAbsolute(p) ? p : join(workspace, p))
  const rel = relative(norm(await real(workspace)), norm(path))
  return { path, inside: rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)) }
}
const readConsent = async (a: Args, c: ToolContext): Promise<Consent> => {
  const l = await locate(c.workspace, typeof a['path'] === 'string' ? a['path'] : '.')
  const free = l.inside || (await Promise.all(c.readRoots.map(async (r) => { const rel = relative(norm(await real(r)), norm(l.path)); return !rel.startsWith('..') && !isAbsolute(rel) }))).some(Boolean)
  return free ? { level: 'none' } : { level: 'always', title: tr('Access outside the working folder'), detail: l.path }
}
const writeConsent = (title: () => string, detail: (a: Args) => string) => async (a: Args, c: ToolContext): Promise<Consent> => {
  const l = await locate(c.workspace, str(a, 'path'))
  return { level: l.inside ? 'write' : 'always', title: l.inside ? title() : `${title()} (${tr('outside the working folder')})`, detail: `${l.path}\n\n${detail(a)}`.slice(0, 6000) }
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase()
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v)
    return m ? isPrivateAddress(m[1]!) : v === '::1' || v === '::' || /^(fc|fd|fe[89ab]|ff|::ffff:)/.test(v)
  }
  const [a = 0, b = 0] = ip.split('.').map(Number)
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19))
}
async function fetchPublic(url: string, signal: AbortSignal): Promise<Response> {
  const host = new URL(url).hostname
  for (let i = 0; i < 6; i++) {
    const u = new URL(url)
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https are allowed.')
    if (i > 0 && u.hostname !== host) throw new Error(`The page redirects to ${u.origin}. Fetch that address yourself if needed.`)
    const addrs = await lookup(u.hostname.replace(/^\[|\]$/g, ''), { all: true })
    if (addrs.some((x) => isPrivateAddress(x.address))) throw new Error('Addresses in the local network are not allowed.')
    const res = await fetch(u, { redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), headers: { 'user-agent': 'Mozilla/5.0 (compatible; Cubix)' } })
    const loc = res.headers.get('location')
    if (res.status < 300 || res.status >= 400 || !loc) return res
    url = new URL(loc, u).href
  }
  throw new Error('Too many redirects')
}
export const htmlToText = (html: string): string => html
  .replace(/<(script|style|noscript|svg|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<(\/?(p|div|br|li|tr|h\d|section|article))\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff))).replace(/&amp;/g, '&')
  .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()

export function runCommand(command: string, cwd: string, timeoutMs: number, signal: AbortSignal): Promise<{ code: number | null; output: string; timedOut: boolean }> {
  return new Promise((res, rej) => {
    const sys = process.env['SystemRoot'] ?? 'C:\\Windows'
    const p = spawn(join(sys, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${command}`], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = '', timedOut = false
    const add = (d: string): void => { output += d; if (output.length > 60_000) output = output.slice(0, 20_000) + '\n[…]\n' + output.slice(-30_000) }
    p.stdout.setEncoding('utf8').on('data', add); p.stderr.setEncoding('utf8').on('data', add)
    const kill = (): void => { spawn(join(sys, 'System32', 'taskkill.exe'), ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }) }
    const t = setTimeout(() => { timedOut = true; kill() }, timeoutMs)
    signal.addEventListener('abort', kill, { once: true })
    const end = (): void => { clearTimeout(t); signal.removeEventListener('abort', kill) }
    p.once('error', (e) => { end(); rej(e) })
    p.once('close', (code) => { end(); res({ code, output: output.trim(), timedOut }) })
  })
}

const refs = (a: Args, k: string): string[] => (Array.isArray(a[k]) ? (a[k] as unknown[]).filter((x): x is string => typeof x === 'string') : [])
async function insideOnly(c: ToolContext, p: string): Promise<string> {
  const l = await locate(c.workspace, p)
  if (!l.inside) throw new Error('Only images from the working folder can be used.')
  return l.path
}
const needMedia = (c: ToolContext): NonNullable<ToolContext['media']> => { if (!c.media) throw new Error('This media feature is not installed.'); return c.media }

const NOISE = new Set(['.git', 'node_modules', '.godot', 'Library', 'Temp', 'Intermediate', 'Saved', 'DerivedDataCache', 'Binaries', '.urc', '__pycache__'])
export async function searchFiles(root: string, pattern: string, files: string, signal: AbortSignal): Promise<string> {
  const glob = new RegExp(`^${files.split(/[\\/]/).at(-1)!.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.').replace(/\{([^}]*)\}/g, (_, x: string) => `(${x.split(',').join('|')})`)}$`, 'i')
  let re: RegExp | null = null
  if (pattern) try { re = new RegExp(pattern, 'i') } catch { re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }
  const hits: string[] = [], queue = [root], until = Date.now() + 20_000
  let more = false
  while (queue.length && !more) {
    signal.throwIfAborted()
    const dir = queue.shift()!
    for (const d of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = join(dir, d.name)
      if (d.isDirectory()) { if (!NOISE.has(d.name)) queue.push(p); continue }
      if (!d.isFile() || !glob.test(d.name)) continue
      if (hits.length >= 200 || Date.now() > until) { more = true; break }
      const rel = relative(root, p)
      if (!re) { hits.push(rel); continue }
      if (((await stat(p).catch(() => null))?.size ?? 1e9) > 2_000_000) continue
      const text = await readFile(p, 'utf8').catch(() => '')
      if (text.includes('\0')) continue
      text.split('\n').some((l, i) => { if (l.length < 1000 && re.test(l)) hits.push(`${rel}:${i + 1}: ${l.trim().slice(0, 240)}`); return hits.length >= 200 })
    }
  }
  return (hits.join('\n') || 'No matches.') + (more ? '\n[More matches were left out. Narrow the search.]' : '')
}

export const BUILTIN_TOOLS: Tool[] = [
  {
    name: 'search_documents', description: 'Searches attached documents and project knowledge for keywords and returns the best passages.', parameters: obj({ query: S('Keywords') }),
    run: async (a, c) => {
      const docs = c.db.visibleDocuments(c.chatId)
      const hits = c.db.searchDocuments(docs.map((d) => d.id), str(a, 'query'), 6)
      return { text: hits.length ? hits.map((h) => `### ${h.name} (part ${h.part}, document_id ${h.documentId})\n${h.text}`).join('\n\n') : 'No matches.' }
    }
  },
  {
    name: 'read_document', description: 'Reads one part of an attached document. Long documents have several parts; read them in order to cover everything.',
    parameters: obj({ document_id: S('Document ID'), part: N('Part, starting at 1') }),
    run: async (a, c) => {
      const d = c.db.visibleDocuments(c.chatId).find((x) => x.id === a['document_id'])
      if (!d) throw new Error('Unknown document')
      const part = num(a, 'part', 1, 1, d.parts)
      return { text: `[${d.name}, part ${part} of ${d.parts}]\n${c.db.documentPart(d.id, part) ?? ''}` }
    }
  },
  {
    name: 'save_memory', description: 'Permanently remembers a short fact or preference of the user. Use only when the user asks for it or shares something of lasting use about themselves.', parameters: obj({ text: S('One short sentence') }),
    consent: (a) => ({ level: 'write', title: tr('Save to memory'), detail: str(a, 'text') }),
    run: async (a, c) => { if (!c.db.settings().memoryEnabled) throw new Error('Memory is turned off.'); c.db.addMemory(str(a, 'text').slice(0, 500)); return { text: 'Saved.' } }
  },
  {
    name: 'fetch_url', description: 'Fetches the text of a public web page. Needs an internet connection.', parameters: obj({ url: S('Full address') }),
    consent: (a) => ({ level: 'always', title: tr('Fetch web page'), detail: str(a, 'url'), external: true }),
    run: async (a, c) => {
      const res = await fetchPublic(str(a, 'url'), c.signal)
      const body = (await res.text()).slice(0, 3_000_000)
      return { text: `HTTP ${res.status}\n${/html/.test(res.headers.get('content-type') ?? '') ? htmlToText(body) : body}` }
    }
  },
  {
    name: 'generate_image', description: 'Creates an image locally from a description or edits images from the working folder.',
    parameters: obj({ prompt: S('Detailed image description in English'), width: N('256 to 1536'), height: N('256 to 1536'), references: { type: 'array', items: { type: 'string' }, description: 'Paths of existing images to edit' } }, ['prompt']),
    run: async (a, c) => {
      const r = await Promise.all(refs(a, 'references').slice(0, 4).map((p) => insideOnly(c, p)))
      const m = await needMedia(c).image(str(a, 'prompt'), num(a, 'width', 1024, 256, 1536), num(a, 'height', 1024, 256, 1536), r, c.signal)
      return { text: `Image created: ${m.name}. It is shown to the user.`, media: [m] }
    }
  },
  {
    name: 'generate_music', description: 'Creates a piece of music locally.', agentOnly: true,
    parameters: obj({ prompt: S('Style, instruments, mood in English'), lyrics: S('Lyrics, or empty for instrumental'), seconds: N('10 to 240') }, ['prompt']),
    run: async (a, c) => { const m = await needMedia(c).music(str(a, 'prompt'), typeof a['lyrics'] === 'string' ? a['lyrics'] : '', num(a, 'seconds', 60, 10, 240), c.signal); return { text: `Music created: ${m.name}.`, media: [m] } }
  },
  {
    name: 'generate_video', description: 'Creates a short video locally. Takes several minutes.', agentOnly: true,
    parameters: obj({ prompt: S('Scene and motion in English'), seconds: N('1 to 5'), image: S('Optional start image from the working folder') }, ['prompt']),
    run: async (a, c) => { const img = typeof a['image'] === 'string' && a['image'] ? await insideOnly(c, a['image']) : undefined; const m = await needMedia(c).video(str(a, 'prompt'), num(a, 'seconds', 3, 1, 5), img, c.signal); return { text: `Video created: ${m.name}.`, media: [m] } }
  },
  {
    name: 'update_plan', description: 'Sets or updates the work plan. Use it for multi-step tasks at the start and after every step.', agentOnly: true,
    parameters: obj({ steps: { type: 'array', items: obj({ text: S('Step'), status: { type: 'string', enum: ['pending', 'active', 'done'] } }) } }),
    run: async (a, c) => {
      const steps = (Array.isArray(a['steps']) ? a['steps'] : []) as PlanStep[]
      c.setPlan(steps.slice(0, 30).map((s) => ({ text: String(s.text), status: s.status === 'done' || s.status === 'active' ? s.status : 'pending' })))
      return { text: steps.length && steps.every((s) => s.status === 'done') ? 'Plan updated. All steps are done: now give the final answer.' : 'Plan updated.' }
    }
  },
  {
    name: 'list_directory', description: 'Lists files and folders.', agentOnly: true, parameters: obj({ path: S('Folder relative to the working folder, "." for the working folder itself') }), consent: readConsent,
    run: async (a, c) => {
      const { path } = await locate(c.workspace, str(a, 'path'))
      const items = await readdir(path, { withFileTypes: true })
      const rows = await Promise.all(items.slice(0, 500).map(async (d) => d.isDirectory() ? `${d.name}/` : `${d.name}\t${(await stat(join(path, d.name)).catch(() => null))?.size ?? '?'} Bytes`))
      return { text: rows.join('\n') + (items.length > 500 ? `\n… ${items.length - 500} more` : '') || '(empty)' }
    }
  },
  {
    name: 'read_file', description: 'Reads a file as text. Also supports PDF, Word (.docx) and Excel (.xlsx), and shows you pictures (PNG, JPEG, WebP, GIF, BMP).', agentOnly: true,
    parameters: obj({ path: S('File path'), offset: N('Start character for long files'), start_line: N('First line, instead of offset'), lines: N('Number of lines') }, ['path']), consent: readConsent,
    run: async (a, c) => {
      const file = (await locate(c.workspace, str(a, 'path'))).path
      if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(file)) { if (!existsSync(file)) throw new Error('The file does not exist.'); return { text: 'The picture is shown in the next message.', see: [file] } }
      if ((await stat(file)).isDirectory()) return { text: `This is a folder. Its content:\n${(await readdir(file, { withFileTypes: true })).slice(0, 500).map((d) => (d.isDirectory() ? `${d.name}/` : d.name)).join('\n') || '(empty)'}` }
      let t = await extractText(file)
      if (a['start_line'] || a['lines']) { const l = t.split('\n'), from = num(a, 'start_line', 1, 1, l.length + 1) - 1; t = l.slice(from, from + num(a, 'lines', l.length, 1, l.length + 1)).join('\n') }
      const at = num(a, 'offset', 0, 0, t.length), end = Math.min(t.length, at + 24_000)
      return { text: t.slice(at, end) + (end < t.length ? `\n[Characters ${at} to ${end} of ${t.length}. Continue with offset=${end}]` : '') || '(empty file)' }
    }
  },
  {
    name: 'search_files', description: 'Searches the working folder for files by name pattern and, optionally, for lines that match a regular expression.', agentOnly: true,
    parameters: obj({ pattern: S('Regular expression for the content; leave empty to list files only'), files: S('Name pattern such as *.verse or *.{cs,md}, default *'), path: S('Folder, default "."') }, []),
    consent: readConsent,
    run: async (a, c) => ({ text: await searchFiles((await locate(c.workspace, typeof a['path'] === 'string' && a['path'] ? a['path'] : '.')).path, typeof a['pattern'] === 'string' ? a['pattern'] : '', typeof a['files'] === 'string' && a['files'] ? a['files'] : '*', c.signal) })
  },
  {
    name: 'delegate', description: 'Gives a complete, self-contained task to a specialized agent and returns its report. Agents run one after another.', agentOnly: true,
    parameters: obj({ agent: S('Name of the agent'), task: S('Full task with goal, relevant files, constraints and how to check the result') }),
    run: async (a, c) => ({ text: await c.delegate(str(a, 'agent'), str(a, 'task')) })
  },
  {
    name: 'write_file', description: 'Creates a text file or overwrites it completely.', agentOnly: true, parameters: obj({ path: S('File path'), content: S('Complete content') }),
    consent: writeConsent(() => tr('Write file'), (a) => str(a, 'content')),
    run: async (a, c) => { const { path } = await locate(c.workspace, str(a, 'path')); await mkdir(dirname(path), { recursive: true }); await writeFile(path, str(a, 'content')); return { text: `Written: ${path}${await c.review(path)}` } }
  },
  {
    name: 'edit_file', description: 'Replaces one unique passage in a file.', agentOnly: true, parameters: obj({ path: S('File path'), old_text: S('Exact current text'), new_text: S('New text'), all: { type: 'boolean', description: 'Replace every occurrence' } }, ['path', 'old_text', 'new_text']),
    consent: writeConsent(() => tr('Edit file'), (a) => `– ${str(a, 'old_text')}\n\n+ ${str(a, 'new_text')}`),
    run: async (a, c) => {
      const { path } = await locate(c.workspace, str(a, 'path'))
      const t = await readFile(path, 'utf8'), old = str(a, 'old_text')
      const n = old ? t.split(old).length - 1 : 0
      if (n > 1 && a['all'] === true) { await writeFile(path, t.split(old).join(str(a, 'new_text'))); return { text: `Changed in ${n} places.${await c.review(path)}` } }
      if (n > 1) throw new Error(`The passage occurs ${n} times. Include more surrounding text.`)
      if (!n) { const r = replacePassage(t, old, str(a, 'new_text')); if (typeof r !== 'string') throw new Error(r.error); await writeFile(path, r); return { text: 'Changed.' + (await c.review(path)) } }
      const i = t.indexOf(old)
      await writeFile(path, t.slice(0, i) + str(a, 'new_text') + t.slice(i + old.length))
      return { text: 'Changed.' + (await c.review(path)) }
    }
  },
  {
    name: 'delete_file', description: 'Moves a file or folder to the Recycle Bin.', agentOnly: true, parameters: obj({ path: S('Path') }),
    consent: async (a, c) => ({ level: 'always', title: tr('Move to Recycle Bin'), detail: (await locate(c.workspace, str(a, 'path'))).path }),
    run: async (a, c) => { const l = await locate(c.workspace, str(a, 'path')); if (norm(l.path) === norm(await real(c.workspace))) throw new Error('The working folder itself cannot be deleted.'); await c.trash(l.path); return { text: 'Moved to the Recycle Bin.' } }
  },
  {
    name: 'run_command', description: 'Runs a PowerShell command in the working folder and returns its output and exit code.', agentOnly: true,
    parameters: obj({ command: S('PowerShell command'), timeout_seconds: N('Maximum duration, default 120') }, ['command']),
    consent: (a, c) => ({ level: 'always', title: tr('Run command'), detail: `${str(a, 'command')}\n\n${tr('Folder:')} ${c.workspace}` }),
    run: async (a, c) => { const r = await runCommand(str(a, 'command'), c.workspace, num(a, 'timeout_seconds', 120, 1, 900) * 1000, c.signal); return { text: `${r.timedOut ? 'Timed out, command stopped' : `Exitcode ${r.code}`}\n${r.output || '(no output)'}` } }
  }
]
