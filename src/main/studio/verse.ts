import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'

interface Decl { name: string; kind: string; module: string; parents: string[]; text: string; members: Map<string, string> }
const NAME = /^(\s*)(?:\([^)]*:\))?([A-Za-z_]\w*)((?:<[\w{}/.:, ]+>)*)(.*)$/
const FILES = ['Fortnite.digest.verse', 'UnrealEngine.digest.verse', 'Verse.digest.verse']

export interface DigestSet { dir: string; same: boolean; vproject: string | null }
/** Newest set of Epic's API digests that the UEFN editor left on this computer, the one of the same project first. */
export async function findSet(root: string, project: string): Promise<DigestSet | null> {
  const sets: (DigestSet & { time: number })[] = []
  for (const p of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!p.isDirectory()) continue
    const v = join(root, p.name, 'vproject', `${p.name}.vproject`), vproject = (await stat(v).catch(() => null)) ? v : null
    for (const dir of [join(root, p.name, 'Digests', 'BuiltIn'), join(root, p.name)]) {
      const s = await stat(join(dir, 'Fortnite', FILES[0]!)).catch(() => null)
      if (s) { sets.push({ dir, vproject, time: s.mtimeMs, same: p.name.toLowerCase() === basename(project).toLowerCase() }); break }
    }
  }
  return sets.sort((x, y) => Number(y.same) - Number(x.same) || y.time - x.time)[0] ?? null
}
export async function findDigests(root: string, project: string): Promise<string[]> {
  const best = await findSet(root, project)
  return best ? Promise.all(FILES.map((f) => readFile(join(best.dir, f.split('.')[0]!, f), 'utf8').catch(() => ''))) : []
}

/** Mistakes that compile. */
export function logicProblems(source: string): string[] {
  return source.split(/\r?\n/).flatMap((l, i) => {
    if (/\bfor\s*\((?:[^()#;]|\([^()]*\))*:=(?:[^()#;]|\([^()]*\))*;(?:[^()#;]|\([^()]*\))*;/.test(l)) return [`line ${i + 1}: Verse has no for (start; condition; step). This compiles but never runs. Use for (I := 0..N - 1), or loop: with break`]
    const m = /:=\s*([A-Za-z_]\w*|\d+)\s*\.\.\s*(\d+)\b/.exec(l.replace(/#.*$/, ''))
    return m && (/^\d/.test(m[1]!) ? Number(m[1]) > Number(m[2]) : Number(m[2]) <= 1) ? [`line ${i + 1}: the range ${m[1]}..${m[2]} counts down and runs zero times. Ranges only count up. To show N down to 1: for (I := 0..N - 1) and use N - I`] : []
  })
}

/** Searchable index of the official Verse API. */
export class VerseApi {
  readonly types = new Map<string, Decl>()
  readonly functions = new Map<string, { module: string; text: string }>()
  readonly modules = new Set<string>(['/Verse.org/Simulation'])
  build = ''
  constructor(digests: string[]) { for (const d of digests) this.parse(d) }

  private parse(text: string): void {
    this.build ||= /Generated from build: (\S+)/.exec(text)?.[1] ?? ''
    const stack: { indent: number; module?: string; decl?: Decl }[] = []
    let path = '', root = '', notes: string[] = []
    for (const line of text.split(/\r?\n/)) {
      const c = /^\s*# (.*)$/.exec(line)
      if (c) { const m = /^Module import path: (\S+)/.exec(c[1]!); const r = /^Verse path: (\S+)/.exec(c[1]!); if (m) { path = m[1]!; this.modules.add(path) } else if (r) { this.modules.add(r[1]!); const top = stack.findLast((x) => x.module && x.indent < /^\s*/.exec(line)![0].length); if (top) top.module = r[1]!; else root = r[1]! } else notes.push(c[1]!); continue }
      if (!line.trim()) { notes = []; continue }
      if (/^\s*(@|using|<#|#>)/.test(line)) continue
      const m = NAME.exec(line)
      if (!m) continue
      const indent = m[1]!.length, name = m[2]!, rest = m[4]!
      while (stack.length && stack.at(-1)!.indent >= indent) stack.pop()
      const module = stack.findLast((s) => s.module)?.module ?? root, owner = stack.at(-1)?.decl, note = notes.length ? `# ${notes.join(' ')}\n` : '', code = line.trim().replace(/^\([^)]*:\)/, '').replace(/ = external \{\}$/, '')
      notes = []
      if (/:=\s*module/.test(rest)) { const at = path.endsWith(`/${name}`) ? path : `${module}/${name}`; this.modules.add(at); stack.push({ indent, module: at }); continue }
      const type = /:=\s*(class|interface|struct|enum)\b(?:<[^>]*>)*(?:\(([^)]*)\))?/.exec(rest)
      if (type && !owner) {
        const d: Decl = { name, kind: type[1]!, module, parents: (type[2] ?? '').split(',').map((x) => x.trim().replace(/^\([^)]*:\)/, '').replace(/\(.*$/, '')).filter(Boolean), text: note + code, members: new Map() }
        if (!this.types.has(name)) this.types.set(name, d)
        stack.push({ indent, decl: d })
      } else if (owner) { owner.members.set(name, note + code) } else {
        const old = this.functions.get(name)
        this.functions.set(name, { module: old?.module || module, text: `${old ? `${old.text}\n` : ''}${note}${code}`.slice(0, 1500) })
      }
    }
  }
  /** Members including those of parent classes. */
  members(name: string, seen = new Set<string>()): Map<string, string> | null {
    const d = this.types.get(name)
    if (!d || seen.has(name)) return null
    seen.add(name)
    const all = new Map<string, string>()
    for (const p of d.parents) for (const [k, v] of this.members(p, seen) ?? []) all.set(k, v)
    for (const [k, v] of d.members) all.set(k, v)
    return all
  }
  private inherited(d: Decl): string { const l = [...this.members(d.name)!.keys()].filter((k) => !d.members.has(k)); return l.length ? `\n    # inherited: ${l.slice(0, 40).join(', ')}` : '' }
  /** Whether all parents are known, so that a missing member really is a mistake. */
  complete(name: string): boolean { const d = this.types.get(name); return !!d && d.parents.every((p) => this.complete(p)) }

  similar(name: string, limit = 6): string[] {
    const w = name.toLowerCase().split('_').filter((x) => x.length > 2 && x !== 'device')
    return [...this.types.keys()].map((k) => ({ k, n: w.filter((x) => k.toLowerCase().includes(x)).length - Math.abs(k.length - name.length) / 100 })).filter((x) => x.n > 0.5).sort((a, b) => b.n - a.n).slice(0, limit).map((x) => x.k)
  }

  describe(query: string): string {
    const out: string[] = []
    for (const q of [...new Set(query.match(/[A-Za-z_]\w*/g) ?? [])].slice(0, 6)) {
      const d = this.types.get(q) ?? this.types.get(`${q}_device`), f = this.functions.get(q)
      if (d) out.push(`using { ${d.module} }\n${d.text}\n${[...d.members.values()].map((x) => `    ${x.replace(/\n/g, '\n    ')}`).join('\n')}`.slice(0, 7000) + this.inherited(d))
      if (f) out.push(`using { ${f.module} }\n${f.text}`)
      if (d || f) continue
      const in_ = [...this.types.values()].filter((t) => t.members.has(q)).slice(0, 8).map((t) => `${t.name}: ${t.members.get(q)!.split('\n').at(-1)}`), like = this.similar(q)
      out.push(`"${q}" does not exist as a type or function.${in_.length ? `\nIt is a member of:\n${in_.join('\n')}` : ''}${like.length ? `\nSimilar types: ${like.join(', ')}` : ''}`)
    }
    return out.join('\n\n') || 'Pass names of types, functions or members, for example "elimination_manager_device".'
  }

  /** Finds invented names and syntax of other languages. It does not replace a build in the UEFN editor. */
  check(source: string, own: Set<string> = new Set()): string[] {
    const found: string[] = [], clean = source.replace(/<#[\s\S]*?#>/g, (m) => m.replace(/[^\n]/g, ' ')).replace(/"(?:[^"\\\n]|\\.)*"/g, '""').replace(/#.*$/gm, '')
    const lines = clean.split(/\r?\n/), known = new Set([...own, ...[...clean.matchAll(/^\s*([A-Za-z_]\w*)(?:<[^>]*>)*\s*:=\s*(?:class|interface|struct|enum|module)/gm)].map((m) => m[1]!)])
    const add = (i: number, t: string): void => { const s = `line ${i + 1}: ${t}`; if (found.length < 25 && !found.includes(s)) found.push(s) }
    const vars = new Map<string, string>()
    lines.forEach((l, i) => {
      for (const [re, t] of PITFALLS) if (re.test(l)) add(i, t)
      const u = /^\s*using\s*\{\s*(\/(?:Fortnite|UnrealEngine|Verse)\.(?:com|org)[\w/.]*)\s*\}/.exec(l)
      if (u && !this.modules.has(u[1]!)) add(i, `module ${u[1]} does not exist`)
      for (const m of l.matchAll(/\b([a-z]\w*_(?:device|manager|component))\b/g)) if (!this.types.has(m[1]!) && !known.has(m[1]!) && !this.functions.has(m[1]!)) add(i, `type ${m[1]} does not exist${this.similar(m[1]!, 3).length ? `; similar: ${this.similar(m[1]!, 3).join(', ')}` : ''}`)
      const v = /^\s*(?:var(?:<[^>]*>)?\s+)?([A-Za-z_]\w*)(?:<[^>]*>)*\s*:\s*([a-z]\w*)\s*=/.exec(l)
      if (v && this.types.has(v[2]!)) vars.set(v[1]!, v[2]!)
      const e = /^\s*([A-Za-z_]\w*)\s*:\s*([a-z]\w*_device)\s*$/.exec(l)
      if (e) { if (this.types.has(e[2]!)) vars.set(e[1]!, e[2]!); if (/^\s*@editable\b/.test(lines.slice(0, i).findLast((x) => x.trim()) ?? '')) add(i, `@editable device needs a default: ${e[1]} : ${e[2]} = ${e[2]}{}`) }
    })
    const functions = new Map([...clean.matchAll(/^[ \t]*([A-Z]\w*)((?:<[^>]*>)*)\([^\n]*?\)((?:<[^>]*>)*)\s*:[^\n]*=\s*$/gm)].map((m) => [m[1]!, /<suspends>/.test(m[3]!)]))
    lines.forEach((l, i) => {
      const s = /\bspawn\s*\{+\s*([A-Z]\w*)\([^()]*\)\s*\}/.exec(l)
      if (s && functions.get(s[1]!) === false) add(i, `spawn needs a function with <suspends>: ${s[1]} has none. Call it directly or declare ${s[1]}()<suspends> : void =`)
    })
    lines.forEach((l, i) => { for (const m of l.matchAll(/(?<![\w.])([A-Za-z_]\w*)\.([A-Za-z_]\w*)/g)) { const t = vars.get(m[1]!); if (t && this.complete(t) && !this.members(t)!.has(m[2]!)) add(i, `${t} has no member ${m[2]}. It has: ${[...this.members(t)!.keys()].slice(0, 25).join(', ')}`) } })
    return found
  }
}
const PITFALLS: [RegExp, string][] = [
  [/\bspawn\s*\{\s*\{/, 'write spawn{ AsyncFunction() } with single braces'],
  [/\.Unsubscribe\(/, 'events have no Unsubscribe. Keep the result: Sub := Event.Subscribe(Handler), later Sub.Cancel()'],
  [/[(,=]\s*[A-Z]\w*<localizes>\([^)]*\)(?!\s*:)/, 'call a localized message without the specifier: Name(Value)'],
  [/\bif\s*\(\s*set\s+\w+\s*=/, 'setting a plain variable cannot fail. Write "set Name = Value" on its own line; only set Map[Key] = Value belongs in if (...)'],
  [/^\s*(?:\/\*|\/\/)/, 'comments start with # or stand between <# and #>'],
  [/\b(nil|null|undefined)\b/, 'Verse has no nil or null. Use an option: ?type = false'],
  [/\b(?:map|dict|array|list)</, 'wrong container type. A map is [key]value = map{}, an array is []type = array{}'],
  [/(?<![+\-*/<>=!:])==(?!=)/, 'Verse compares with a single ='],
  [/!=/, 'Verse uses <> for "not equal"'], [/&&|\|\|/, 'Verse uses the words and, or, not'],
  [/\+=\s*On[A-Z]\w*\s*$/, 'events are bound with Event.Subscribe(Handler)'],
  [/\)\s*:\s*\w+\s+(mutates|decides|suspends|transacts)\b|\)\s*(mutates|decides|suspends|transacts)\b/, 'effects are written as specifiers: Name()<suspends>:void ='],
  [/\b(?:let|const|def|func|function|fn)\s+\w+/, 'not a Verse declaration. Use Name := value, var Name : type = value, or Name(Param : type) : type ='],
  [/\b\w+\+\+|\b\w+--/, 'use set Name += 1'], [/\bCoroutines'|\bDelay\(/, 'use spawn{ AsyncFunction() } and Sleep(Seconds)'],
  [/^\s*(?!set\b|var\b)[A-Z]\w*(?:\[[^\]]*\])?\s*[+\-*]=/, 'a variable is changed with "set Name += Value"']
]
