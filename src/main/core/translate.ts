/** Skills, agents and workflows written for another assistant name its tools. If Qwen4 follows such a text literally, the call is carried out with the matching Cubix tool instead of failing. */
type Args = Record<string, unknown>
export type Translated = { name: string; args: Args }[] | { text: string }
export interface KnownMcp { fullName: string; server: string; tool: string }

const s = (v: unknown): string => (typeof v === 'string' ? v : '')
const only = (a: Args): Args => Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined && v !== ''))
/** General agents of the original program that have no instructions of their own. */
const GENERIC = /^(general-purpose|fork|plan|)$/i

/** What the helper scripts of the UEFN team that are not shipped did, and how the same is done in Cubix. */
const UEFN_TOOLS = 'Use the tools of the connected UEFN editor directly: list_toolsets, describe_tools and call_tool. Cubix checks permissions, the open project and read-only calls itself.'
const PARALLEL = 'Cubix does this itself: split the work with update_plan and give separate parts to agents with delegate. They run one after another.'
const SCRIPTS: Record<string, string> = {
  mcp_map: `${UEFN_TOOLS} To find a tool, read the list from list_toolsets.`, mcp_lab: UEFN_TOOLS, uefn_mcp: UEFN_TOOLS, recipes_status: UEFN_TOOLS,
  skills_lib: 'The skill library is built in: find_skills searches, load_skill loads. New skills are saved by the user under Game Development Studio → Skills; give them the finished text.',
  uefn_session: 'Use the session tools of the connected UEFN editor (toolset with SessionToolset in its name) to start, stop and read a play session.',
  pieces: PARALLEL, relay_claim: PARALLEL, relay_plan: PARALLEL, demo_pilot: 'Carry out the steps of the workflow one by one with update_plan.',
  fab_lab: 'It needs its own lab project and a background server, which Cubix does not start. Check the product with fab_checklist.py and fab_pack.py, and test it by hand in an empty project.', fab_clean_cycle: 'Close and open the editor yourself, then run fab_pack.py check.',
  brain_upkeep: 'Run vault_check.py of the skill second-brain-query instead (names, links, stats, status).', learn_nudge: 'Not needed: name what is worth keeping in your answer.', kit_doctor: 'Not needed: Cubix checks its own components under Settings → Models.',
  'agent-console-server': 'Not needed: Cubix shows agents, plan, permissions and progress itself.', console_restart: 'Not needed: Cubix shows agents, plan, permissions and progress itself.', kit_sync: 'Not needed: the skills are updated together with Cubix.'
}
/** A call of a helper script that Cubix replaces. null: run the command as it is. */
export function kitScript(command: string): Translated | null {
  if (/^\s*assistant\s/.test(command)) return { text: /\bmcp\b/.test(command) ? 'Connections are not set up with a command here: the user adds them in Cubix under MCP connections. The UEFN editor has its own button under Game Development Studio → Unreal Engine and UEFN.' : 'No other assistant is used here. Do this step yourself with your tools, or give it to an agent with delegate.' }
  const m = /(?:hooks|tools)[\\/]+([\w-]+)\.(?:py|ps1|sh)\b/.exec(command)
  if (!m) return null
  if (m[1] === 'verse_check') return [{ name: 'verse_compile', args: {} }]
  const text = SCRIPTS[m[1]!.replaceAll('-', '_')] ?? SCRIPTS[m[1]!]
  return text ? { text: `${m[1]} is not part of Cubix. ${text}` } : null
}
/** Bash habits that Windows PowerShell 5.1 does not understand. Text in quotes stays as it is. */
export function shell(command: string): string {
  return command.replace(/^(\s*)(?:py(?:\s+-3)?|python3)(?=\s)/, '$1python').split(/("(?:[^"\\]|\\.)*"|'[^']*')/).map((p, i) => (i % 2 ? p : p.replace(/\s*&&\s*/g, '; if (-not $?) { exit 1 }; ').replace(/([;|]\s*)(?:py\s+-3|python3)(?=\s)/g, '$1python').replace(/\s2>\s*\/dev\/null/g, ' 2>$null').replace(/>\s*\/dev\/null/g, '> $null'))).join('')
}

export function translate(name: string, a: Args, mcp: KnownMcp[]): Translated | null {
  const path = s(a['file_path']) || s(a['notebook_path']) || s(a['path'])
  switch (name) {
    case 'Read': return [{ name: 'read_file', args: only({ path, start_line: a['offset'], lines: a['limit'] }) }]
    case 'Write': return [{ name: 'write_file', args: { path, content: a['content'] } }]
    case 'Edit': return [{ name: 'edit_file', args: only({ path, old_text: a['old_string'], all: a['replace_all'] === true ? true : undefined }) }].map((c) => ({ ...c, args: { ...c.args, new_text: s(a['new_string']) } }))
    case 'MultiEdit': return (Array.isArray(a['edits']) ? a['edits'] as Args[] : []).flatMap((e) => translate('Edit', { ...e, file_path: path }, mcp) as { name: string; args: Args }[])
    case 'NotebookEdit': return { text: 'Notebooks are JSON files here: read them with read_file and change them with edit_file.' }
    case 'LS': return [{ name: 'list_directory', args: { path: path || '.' } }]
    case 'Glob': {
      const g = s(a['pattern']).replaceAll('\\', '/'), i = g.search(/[*?{[]/), dir = i < 0 ? g.slice(0, g.lastIndexOf('/') + 1) : g.slice(0, g.lastIndexOf('/', i) + 1)
      return [{ name: 'search_files', args: { files: g.split('/').at(-1) === '**' ? '*' : g.split('/').at(-1) || '*', path: [path, dir.replace(/\/$/, '')].filter(Boolean).join('/') || '.' } }]
    }
    case 'Grep': return [{ name: 'search_files', args: only({ pattern: a['pattern'], files: s(a['glob']).split('/').at(-1) || (a['type'] ? `*.${s(a['type'])}` : undefined), path: path || undefined }) }]
    case 'Bash': case 'PowerShell': { const c = shell(s(a['command'])); return kitScript(c) ?? [{ name: 'run_command', args: only({ command: c, timeout_seconds: typeof a['timeout'] === 'number' ? Math.ceil(a['timeout'] / 1000) : undefined }) }] }
    case 'WebFetch': return [{ name: 'fetch_url', args: { url: a['url'] } }]
    case 'WebSearch': return { text: 'There is no search service. Open a known address with fetch_url, use the browser tools if they are listed, or tell the user what could not be looked up.' }
    case 'Task': case 'Agent': return GENERIC.test(s(a['subagent_type'])) ? { text: 'There is no general helper agent. Do this part yourself, or choose an agent from the list for delegate.' } : [{ name: 'delegate', args: { agent: a['subagent_type'], task: a['prompt'] } }]
    case 'Skill': case 'SlashCommand': return [{ name: 'load_skill', args: { name: (s(a['skill']) || s(a['command']) || s(a['name'])).replace(/^\//, '').split(/\s/)[0]!.split(':').at(-1) } }]
    case 'TodoWrite': return [{ name: 'update_plan', args: { steps: (Array.isArray(a['todos']) ? a['todos'] as Args[] : []).map((t) => ({ text: s(t['content']), status: t['status'] === 'completed' ? 'done' : t['status'] === 'in_progress' ? 'active' : 'pending' })) } }]
    case 'TaskCreate': case 'TaskUpdate': case 'TaskList': case 'TaskGet': return { text: 'Keep the list of tasks with update_plan: always send all steps with their status.' }
    case 'AskUserQuestion': return { text: `You cannot open a question window. If you cannot decide this yourself, end your work now and ask the user in your answer:\n${(Array.isArray(a['questions']) ? a['questions'] as Args[] : []).map((q) => `- ${s(q['question'])} ${(Array.isArray(q['options']) ? q['options'] as Args[] : []).map((o) => s(o['label'])).join(' / ')}`).join('\n')}` }
    case 'ToolSearch': return { text: 'All your tools are already listed. Use them directly.' }
    case 'EnterPlanMode': case 'ExitPlanMode': return { text: 'Show the plan with update_plan. Cubix asks the user before critical actions.' }
    case 'SendMessage': case 'TaskStop': case 'TaskOutput': case 'BashOutput': case 'KillShell': case 'Monitor': return { text: 'Agents and commands run to the end in Cubix and return their result directly. There is nothing to wait for or to stop.' }
  }
  const m = /^mcp__(.+?)__(.+)$/.exec(name)
  if (!m) return null
  const flat = (x: string): string => x.toLowerCase().replace(/[^a-z0-9]/g, ''), same = mcp.filter((t) => flat(t.tool) === flat(m[2]!)), hit = same.find((t) => flat(t.server).includes(flat(m[1]!))) ?? (same.length === 1 ? same[0] : undefined)
  if (hit) return [{ name: hit.fullName, args: a }]
  return { text: /unreal|uefn/i.test(m[1]!) && mcp.some((t) => t.tool === 'call_tool') ? `"${m[2]}" is an inner tool of the editor. Take its exact name from list_toolsets and describe_tools and run it with call_tool.` : `The connection "${m[1]}" is not set up in Cubix. The user can add it under Connections. Do what is possible without it and say what is missing.` }
}

/** Stops a model that repeats the same failing call (taken over from the hook repeat_guard of the UEFN team). */
export class RepeatGuard {
  private last = ''
  private count = 0
  private static plain(t: string): string { return t.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '#').replace(/\d+(\.\d+)?/g, '#').slice(0, 2000) }
  ok(): void { this.last = ''; this.count = 0 }
  failed(name: string, args: string, error: string): string {
    const k = `${name}|${args}|${RepeatGuard.plain(error)}`; this.count = k === this.last ? this.count + 1 : 1; this.last = k
    return this.count >= 3 ? `\nSTOP: this call has failed ${this.count} times with the same error. Change the parameters or the approach, or report what you expected, what happened and what you tried. Do not repeat it.` : ''
  }
}
const WROTE = /\b(wrote|written|created|updated|saved|geschrieben|erstellt|angelegt|aktualisiert|gespeichert|creado|escrito|actualizado|guardado|créé|écrit|enregistré|scritto|creato|aggiornato|salvato|criado|criei|escrito|salvo)\b|作成しました|保存しました|已创建|已保存|已写入/iu
/** Files an answer claims to have written (taken over from the hook claim_guard). The caller checks that they exist. */
export function claimedFiles(answer: string): string[] {
  return [...new Set(answer.replace(/```[\s\S]*?```/g, '').split(/\n|(?<=[.!?])\s/).filter((l) => WROTE.test(l) && !/\b(not|nicht|kein\w*|no|non|pas|não)\b/iu.test(l)).flatMap((l) => [...l.matchAll(/`([^`\n*?<>|"]+\.[a-z][a-z0-9]{0,7})`/gi)].map((m) => m[1]!.trim())))].filter((f) => !/\s--|^https?:|\(|^\.\w+$/.test(f)).slice(0, 12)
}
