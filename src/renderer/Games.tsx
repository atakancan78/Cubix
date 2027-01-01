import { locale, tr } from './i18n.ts'
import { Bot, Box, Boxes, ChevronRight, Compass, ExternalLink, FolderOpen, FolderPlus, Hammer, Layers, Network, Pencil, Play, Plug, Plus, RefreshCw, Search, ShieldCheck, Sparkles, Trash2, Trophy } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ENGINE_NAMES, GRAPH_EXPORTS, MATERIAL_TARGETS, type AgentInfo, type GameProject, type GraphExport, type GraphQuestion, type GraphView, type MaterialDetail, type MaterialInfo, type MaterialTarget, type SkillInfo, type VerseResult } from '../shared/studio.ts'
import { GraphCanvas } from './GraphCanvas.tsx'
import { McpView } from './Mcp.tsx'
import { ModelsView } from './Models.tsx'
import { FeatureProgressRow } from './Settings.tsx'
import { Sphere } from './Sphere.tsx'
import { act, api, get, loadChats, loadProjects, openChat, saveSettings, set, toast, useReady, useStore, type StudioTab } from './store.ts'
import { Button, Dialog, Field, IconButton, Segmented, Toggle } from './ui.tsx'

const TABS: { tab: StudioTab; label: string; icon: ReactNode }[] = [
  { tab: 'agents', label: tr('Agents'), icon: <Bot size={16} /> }, { tab: 'skills', label: tr('Skills'), icon: <Sparkles size={16} /> }, { tab: 'uefn', label: tr('Unreal Engine and UEFN'), icon: <Compass size={16} /> }, { tab: 'fortnite', label: tr('Fortnite Development'), icon: <Trophy size={16} /> },
  { tab: 'models', label: tr('3D Asset Studio'), icon: <Box size={16} /> }, { tab: 'maker', label: tr('Material Maker'), icon: <Hammer size={16} /> }, { tab: 'materials', label: tr('Textures and materials'), icon: <Layers size={16} /> }, { tab: 'graph', label: tr('Project analysis'), icon: <Network size={16} /> },
  { tab: 'mcp', label: tr('MCP connections'), icon: <Plug size={16} /> }, { tab: 'projects', label: tr('Project management'), icon: <Boxes size={16} /> }, { tab: 'review', label: tr('Code analysis and reviews'), icon: <ShieldCheck size={16} /> }
]
/** Starts an agent chat with a task and opens it. */
async function startTask(agent: string, projectId: string | null, text: string): Promise<void> {
  const c = await act(api('chats.create', 'agent', projectId, agent))
  if (!c) return
  await loadChats('')
  await openChat(c.id)
  await act(api('chat.send', c.id, text, [], get().settings.effort))
}
const useProjects = (): { list: GameProject[]; reload: () => void } => {
  const [list, setList] = useState<GameProject[]>([]), projects = useStore((s) => s.projects)
  const reload = useCallback(() => { void act(api('studio.projects')).then((p) => p && setList(p)) }, [])
  useEffect(reload, [projects, reload])
  return { list, reload }
}
function ProjectSelect({ list, optional }: { list: GameProject[]; optional?: boolean }): ReactNode {
  const id = useStore((s) => s.studioProject)
  useEffect(() => { if (list.length && !list.some((p) => p.id === id) && !optional) set({ studioProject: list[0]!.id }) }, [list, id, optional])
  return <select aria-label={tr('Project')} value={list.some((p) => p.id === id) ? id! : ''} onChange={(e) => set({ studioProject: e.target.value || null })}>{(optional || !list.length) && <option value="">{tr('No project')}</option>}{list.map((p) => <option key={p.id} value={p.id}>{p.name} ({ENGINE_NAMES[p.engine]})</option>)}</select>
}
const addProject = (): void => { void act(api('studio.addProject')).then(async (p) => { if (p) { await loadProjects(); set({ studioProject: p.id }) } }) }
const Head = ({ title, lead, children }: { title: string; lead: string; children?: ReactNode }): ReactNode => <header className="page-head"><div><h2>{title}</h2><p>{lead}</p></div>{children && <div className="row">{children}</div>}</header>
function NeedsFeature({ f, children }: { f: 'materials' | 'graph'; children: ReactNode }): ReactNode {
  const ready = useReady(f), busy = useStore((s) => { const p = s.progress[f]; return !!p && !p.error })
  if (ready) return children
  return <div className="blank">{f === 'materials' ? <Hammer size={28} /> : <Network size={28} />}<p>{f === 'materials' ? tr('Material Maker creates the textures. Cubix downloads it once from its official release (110 MB) and then uses it offline.') : tr('Graphify builds knowledge graphs of your projects. Cubix downloads it once together with Python (67 MB). Your code never leaves this computer.')}</p>{busy ? <Button onClick={() => void api('setup.cancel')}>{tr('Stop')}</Button> : <Button kind="primary" onClick={() => void act(api('setup.install', [f]))}>{tr('Download and set up')}</Button>}<div className="wide-progress"><FeatureProgressRow f={f} /></div></div>
}

function TaskBox({ agent, projects }: { agent: string; projects: GameProject[] }): ReactNode {
  const [text, setText] = useState(''), project = useStore((s) => s.studioProject), ready = useReady('chat')
  const go = (): void => { if (text.trim()) void startTask(agent, projects.some((p) => p.id === project) ? project : null, text.trim()) }
  return (
    <div className="card taskbox">
      <textarea rows={3} aria-label={tr('Task')} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && e.ctrlKey) go() }} placeholder={agent === 'studio' ? tr('For example: create PBR materials for a medieval village and add a door system in Verse') : tr('Describe the task')} />
      <div className="row"><ProjectSelect list={projects} optional /><Button icon={<FolderPlus size={15} />} onClick={addProject}>{tr('Add project folder')}</Button><span className="grow" /><Button kind="primary" icon={<Play size={15} />} disabled={!text.trim() || !ready} onClick={go}>{tr('Start')}</Button></div>
      {!ready && <p className="hint">{tr('Qwen4 is not installed yet')}</p>}
    </div>
  )
}

function Agents({ projects }: { projects: GameProject[] }): ReactNode {
  const [list, setList] = useState<AgentInfo[]>([]), [pick, setPick] = useState('studio'), [edit, setEdit] = useState<{ name: string; own: boolean } | 'new' | null>(null)
  const load = (): void => { void act(api('studio.agents')).then((a) => a && setList(a)) }
  useEffect(load, [])
  return (
    <>
      <Head title={tr('Game development agents')} lead={tr('The studio lead plans the work, loads skills and calls in specialists one after another. You can also talk to a specialist directly.')}><Button icon={<Plus size={16} />} onClick={() => setEdit('new')}>{tr('Create agent')}</Button></Head>
      <TaskBox agent={pick} projects={projects} />
      <div className="picks" role="radiogroup" aria-label={tr('Agent')}>
        {[{ name: 'studio', title: tr('Studio lead'), description: tr('Plans, delegates and checks. The right choice for most tasks.'), source: 'uefn-team' as const }, ...list].map((a) => (
          <div key={a.name} className={`pick ${pick === a.name ? 'on' : ''}`}>
            <button type="button" role="radio" aria-checked={pick === a.name} onClick={() => setPick(a.name)}><b>{a.title}</b><span className="hint">{a.description}</span></button>
            {a.name !== 'studio' && <IconButton label={a.source === 'own' ? tr('Edit {name}', { name: a.title }) : tr('View {name}', { name: a.title })} onClick={() => setEdit({ name: a.name, own: a.source === 'own' })}><Pencil size={14} /></IconButton>}
          </div>
        ))}
      </div>
      {edit && <Editor kind="agent" target={edit} onClose={() => { setEdit(null); load() }} />}
    </>
  )
}

function Skills(): ReactNode {
  const [list, setList] = useState<SkillInfo[]>([]), [q, setQ] = useState(''), [group, setGroup] = useState('all'), [edit, setEdit] = useState<{ name: string; own: boolean } | 'new' | null>(null), disabled = useStore((s) => s.settings.disabledSkills)
  const load = (): void => { void act(api('studio.skills')).then((a) => a && setList(a)) }
  useEffect(load, [disabled])
  const groups = useMemo(() => [...new Set(list.map((s) => s.category))].sort(), [list])
  const shown = list.filter((s) => (group === 'all' || s.category === group) && `${s.name} ${s.description}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <>
      <Head title={tr('Game development skills')} lead={tr('{n} guides from two open source projects and your own. For every task, Cubix picks the ones that fit and loads them when needed.', { n: list.length })}><Button icon={<Plus size={16} />} onClick={() => setEdit('new')}>{tr('Create skill')}</Button></Head>
      <div className="row"><div className="search grow"><Search size={15} /><input type="search" aria-label={tr('Search skills')} placeholder={tr('Search skills')} value={q} onChange={(e) => setQ(e.target.value)} /></div><select className="auto" aria-label={tr('Category')} value={group} onChange={(e) => setGroup(e.target.value)}><option value="all">{tr('All categories')}</option>{groups.map((g) => <option key={g} value={g}>{g.replace(/-/g, ' ')}</option>)}</select></div>
      <ul className="rows card">{shown.map((s) => <li key={s.name}><span className="grow"><b>{s.title}</b> <span className="tag plain">{s.source === 'own' ? tr('Own') : s.engine === 'any' ? s.category : ENGINE_NAMES[s.engine]}</span><span className="hint clamp">{s.description}</span></span>
        <IconButton label={s.source === 'own' ? tr('Edit {name}', { name: s.title }) : tr('View {name}', { name: s.title })} onClick={() => setEdit({ name: s.name, own: s.source === 'own' })}><Pencil size={15} /></IconButton>
        <label className="toggle"><input type="checkbox" role="switch" aria-label={tr('Use {name}', { name: s.title })} checked={s.enabled} onChange={(e) => void saveSettings({ disabledSkills: e.target.checked ? disabled.filter((x) => x !== s.name) : [...disabled, s.name] })} /></label></li>)}{!shown.length && <li className="hint">{tr('Nothing found')}</li>}</ul>
      {edit && <Editor kind="skill" target={edit} onClose={() => { setEdit(null); load() }} />}
    </>
  )
}
function Editor({ kind, target, onClose }: { kind: 'skill' | 'agent'; target: { name: string; own: boolean } | 'new'; onClose: () => void }): ReactNode {
  const isNew = target === 'new', bundled = !isNew && !target.own
  const [name, setName] = useState(isNew ? '' : target.name), [d, setD] = useState(''), [body, setBody] = useState(''), [ready, setReady] = useState(isNew)
  useEffect(() => { if (!isNew) void act(api('studio.source', kind, target.name)).then((s) => { if (s) { setD(s.description); setBody(s.body); setReady(true) } }) }, [])
  const save = (): void => { void act(api('studio.save', kind, name.trim(), d, body).then(() => true)).then((ok) => { if (ok) { toast(tr('Saved')); onClose() } }) }
  return (
    <Dialog wide title={isNew ? (kind === 'skill' ? tr('Create skill') : tr('Create agent')) : name} onClose={onClose}>
      {bundled && <p className="hint">{tr('This one ships with Cubix. Saving stores your own version, which replaces it until you delete it.')}</p>}
      <Field label={tr('Name')} hint={tr('Lowercase letters, digits and hyphens')}><input value={name} disabled={!isNew} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label={tr('When to use it')} hint={tr('English keywords help Cubix pick it for the right tasks.')}><textarea rows={3} value={d} onChange={(e) => setD(e.target.value)} /></Field>
      <Field label={tr('Instructions')}><textarea className="mono" rows={14} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
      <div className="row">{!isNew && target.own && <Button kind="danger" icon={<Trash2 size={15} />} onClick={() => void act(api('studio.remove', kind, name)).then(onClose)}>{tr('Delete')}</Button>}<span className="grow" /><Button onClick={onClose}>{tr('Cancel')}</Button><Button kind="primary" disabled={!ready || !name.trim() || !d.trim() || !body.trim()} onClick={save}>{tr('Save')}</Button></div>
    </Dialog>
  )
}

function Uefn({ projects, reload }: { projects: GameProject[]; reload: () => void }): ReactNode {
  const server = useStore((s) => s.mcp.find((m) => m.config.transport === 'http' && /^http:\/\/(127\.0\.0\.1|localhost):8000\/mcp/.test(m.config.url ?? '')))
  const mine = projects.filter((p) => p.engine === 'uefn' || p.engine === 'unreal'), [busy, setBusy] = useState(false)
  return (
    <>
      <Head title={tr('Unreal Engine and UEFN')} lead={tr('Connect the running UEFN editor, so that agents can read the level, place devices and build Verse.')} />
      <div className="card connect"><span className="grow"><b>{server?.status === 'connected' ? tr('Connected to the UEFN editor') : tr('UEFN editor')}</b><span className="hint">{server?.status === 'connected' ? tr('Reading runs without questions. Every change to the island asks you first. Calls known to crash the editor are blocked.') : tr('Open your project in UEFN and turn on the MCP server in the editor preferences. The connection stays on this computer (127.0.0.1:8000).')}</span>{server?.status === 'error' && <span className="hint bad">{tr('The editor does not answer. Is UEFN open with the MCP server turned on?')}</span>}</span>
        {server?.status === 'connected' ? <Button onClick={() => void act(api('mcp.disconnect', server.config.id))}>{tr('Disconnect')}</Button> : <Button kind="primary" disabled={busy || server?.status === 'connecting'} onClick={() => { setBusy(true); void act(api('studio.connectUefn')).then(() => setBusy(false)) }}>{tr('Connect')}</Button>}</div>
      <h3>{tr('Unreal and UEFN projects')}</h3>
      {!mine.length && <div className="blank small"><p>{tr('Add the folder of your project. New UEFN projects are created in the UEFN editor.')}</p><Button icon={<FolderPlus size={15} />} onClick={addProject}>{tr('Add project folder')}</Button></div>}
      <ul className="stack plainlist">{mine.map((p) => <li key={p.id} className="card connect"><span className="grow"><b>{p.name}</b><span className="hint">{p.folder}</span><span className="hint">{ENGINE_NAMES[p.engine]}, {tr('{n} Verse files', { n: p.verseFiles })}</span></span>
        {p.engine === 'uefn' && !p.teamSetup && <Button title={tr('Copies plan, specification and check scripts of the team to the project folder. Existing files are not changed.')} onClick={() => void act(api('studio.setupTeam', p.id).then(() => true)).then((ok) => { if (ok) { toast(tr('Team documents added')); reload() } })}>{tr('Add team documents')}</Button>}
        <Button onClick={() => { set({ studioProject: p.id, studioTab: 'graph' }) }}>{tr('Analyze')}</Button><Button kind="primary" onClick={() => set({ studioProject: p.id, studioTab: 'agents' })}>{tr('Give a task')}</Button></li>)}</ul>
    </>
  )
}

const FLOW: [string, string, string][] = [
  ['spec', tr('Specification'), tr('From the idea to an approved game design with risks')], ['game-plan', tr('Plan'), tr('Devices, Verse files, assets and build order')], ['task-list', tr('Task list'), tr('Small tasks with a check for each one')],
  ['mechanic', tr('Look up a mechanic'), tr('Needs, edge cases and known bugs from the catalog')], ['environment', tr('Environment'), tr('Check scenery, lighting and play area')], ['audit', tr('Audit'), tr('Find bugs and fix minor ones')], ['performance', tr('Performance'), tr('Measure in the editor and write a report')], ['delivery', tr('Delivery'), tr('What is missing before publishing')]
]
const TOOLS: [string, string, string][] = [
  ['verse-dev', tr('Write Verse'), tr('Devices, game logic and errors')], ['fortnite-title-description', tr('Title and description'), tr('Texts and tags for publishing')], ['fortnite-thumbnail-pro', tr('Thumbnail'), tr('Ideas and image drafts')], ['fortnite-retention-gamedesign', tr('Player retention'), tr('Onboarding, core loop and pacing')], ['economy-sim', tr('Economy'), tr('Plan prices and progress with numbers')], ['fortnite-update-writer', tr('Update notes'), tr('Patch notes and announcements')]
]
function Fortnite({ projects }: { projects: GameProject[] }): ReactNode {
  const id = useStore((s) => s.studioProject), [ask, setAsk] = useState<{ title: string; name: string; workflow: boolean } | null>(null), [text, setText] = useState(''), ready = useReady('chat')
  const uefn = projects.filter((p) => p.engine === 'uefn')
  const go = (): void => { if (!ask) return; const pid = uefn.some((p) => p.id === id) ? id : null; void startTask('studio', pid, `${ask.workflow ? tr('Load the workflow "{name}" with load_skill and carry it out.', { name: ask.name }) : ask.name === 'verse-dev' ? tr('Work on this Verse task. Use the skill verse-patterns and have the result reviewed.') : tr('Load the skill "{name}" with load_skill and apply it.', { name: ask.name })}\n\n${text.trim()}`) }
  const tile = (t: [string, string, string], workflow: boolean): ReactNode => <button type="button" key={t[0]} className="card tilebtn" disabled={!ready} onClick={() => { setText(''); setAsk({ title: t[1], name: t[0], workflow }) }}><b>{t[1]}</b><span className="hint">{t[2]}</span></button>
  return (
    <>
      <Head title={tr('Fortnite Development')} lead={tr('The workflows of the UEFN team, from the idea to a published island.')}><ProjectSelect list={uefn} optional /></Head>
      <h3>{tr('Workflows')}</h3><div className="tiles">{FLOW.map((t) => tile(t, true))}</div>
      <h3>{tr('Single tasks')}</h3><div className="tiles">{TOOLS.map((t) => tile(t, false))}</div>
      {ask && <Dialog title={ask.title} onClose={() => setAsk(null)}><Field label={tr('What is it about?')}><textarea autoFocus rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={tr('Idea, goal or question')} /></Field><div className="row end"><Button onClick={() => setAsk(null)}>{tr('Cancel')}</Button><Button kind="primary" disabled={!text.trim()} onClick={go}>{tr('Start')}</Button></div></Dialog>}
    </>
  )
}

function Maker(): ReactNode {
  const [templates, setTemplates] = useState<string[]>([]), [q, setQ] = useState(''), [busy, setBusy] = useState(''), [idea, setIdea] = useState('')
  useEffect(() => { void act(api('materials.templates')).then((t) => t && setTemplates(t)) }, [])
  const pretty = (t: string): string => t.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
  const create = async (t: string): Promise<void> => { setBusy(t); const m = await act(api('materials.fromTemplate', t, pretty(t))); setBusy(''); if (m) { toast(tr('{name} created', { name: m.name })); set({ studioTab: 'materials' }) } }
  return (
    <>
      <Head title={tr('Material Maker')} lead={tr('Procedural, tileable PBR materials. Describe one, start from a template or build the node graph yourself.')}><Button icon={<ExternalLink size={15} />} onClick={() => void act(api('materials.open', null))}>{tr('Open node editor')}</Button><Button onClick={() => void act(api('materials.paint'))}>{tr('Paint a 3D model')}</Button></Head>
      <div className="card taskbox"><textarea rows={2} aria-label={tr('Describe the material')} value={idea} onChange={(e) => setIdea(e.target.value)} placeholder={tr('For example: old red bricks with moss in the joints')} /><div className="row"><p className="hint grow">{tr('Qwen4 builds the node graph and Material Maker renders it.')}</p><Button kind="primary" disabled={!idea.trim()} onClick={() => void startTask('studio', null, `${tr('Create a PBR material with material_search and material_create:')} ${idea.trim()}`)}>{tr('Create material')}</Button></div></div>
      <div className="row"><h3 className="grow">{tr('Templates')}</h3><div className="search"><Search size={15} /><input type="search" aria-label={tr('Search templates')} placeholder={tr('Search templates')} value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
      <div className="tiles compact">{templates.filter((t) => pretty(t).toLowerCase().includes(q.toLowerCase())).map((t) => <button type="button" key={t} className="card tilebtn" disabled={!!busy} onClick={() => void create(t)}><b>{pretty(t)}</b>{busy === t && <span className="hint">{tr('Rendering')}</span>}</button>)}</div>
      <p className="hint">{tr('The node editor and 3D painting run in Material Maker\'s own window. When you save a material there and close it, Cubix updates the preview.')}</p>
    </>
  )
}
function MaterialCard({ m, onOpen }: { m: MaterialInfo; onOpen: () => void }): ReactNode {
  const [src, setSrc] = useState('')
  useEffect(() => { if (m.maps['albedo']) void api('files.preview', m.maps['albedo']).then((u) => setSrc(`${u}?${Date.now()}`)).catch(() => {}) }, [m])
  return <button type="button" className="material" onClick={onOpen}>{src && <img src={src} alt="" />}<b>{m.name}</b></button>
}
function MaterialsTab({ projects }: { projects: GameProject[] }): ReactNode {
  const [list, setList] = useState<MaterialInfo[] | null>(null), [open, setOpen] = useState<string | null>(null), version = useStore((s) => s.materialVersion)
  useEffect(() => { void act(api('materials.list')).then((l) => l && setList(l)) }, [version])
  return (
    <>
      <Head title={tr('Textures and materials')} lead={tr('Your material library in Documents\\Cubix\\Materials. Adjust, preview and hand over to a game project.')}><Button onClick={() => void act(api('materials.import')).then((m) => m && setOpen(m.id))}>{tr('Import .ptex')}</Button><Button kind="primary" icon={<Plus size={16} />} onClick={() => set({ studioTab: 'maker' })}>{tr('New material')}</Button></Head>
      {list && !list.length && <div className="blank"><Layers size={28} /><p>{tr('No materials yet.')}</p></div>}
      <div className="materials">{list?.map((m) => <MaterialCard key={m.id} m={m} onOpen={() => setOpen(m.id)} />)}</div>
      {open && <MaterialDialog id={open} projects={projects} onClose={() => setOpen(null)} />}
    </>
  )
}
const TARGET_LABEL: Record<MaterialTarget, string> = { unreal: 'Unreal Engine 5 / UEFN', 'unity-urp': 'Unity (URP)', 'unity-hdrp': 'Unity (HDRP)', 'unity-builtin': 'Unity (Built-in)', godot: 'Godot 4', 'godot-orm': 'Godot 4 (ORM)', blender: 'Blender' }
function MaterialDialog({ id, projects, onClose }: { id: string; projects: GameProject[]; onClose: () => void }): ReactNode {
  const [m, setM] = useState<MaterialDetail | null>(null), [maps, setMaps] = useState<Record<string, Uint8Array> | null>(null), [draft, setDraft] = useState<Record<string, unknown>>({}), [busy, setBusy] = useState(''), [target, setTarget] = useState<MaterialTarget>('unreal'), [size, setSize] = useState(2048), [dest, setDest] = useState(''), version = useStore((s) => s.materialVersion)
  useEffect(() => { void act(api('materials.detail', id)).then((d) => { if (d) setM(d); else onClose() }); void act(api('materials.maps', id)).then((x) => x && setMaps(x)) }, [id, version])
  if (!m) return null
  const key = (p: { node: string; name: string }): string => `${p.node}\n${p.name}`, dirty = Object.keys(draft).length > 0
  const apply = async (): Promise<void> => { setBusy(tr('Rendering')); await act(api('materials.set', id, Object.entries(draft).map(([k, value]) => { const [node, name] = k.split('\n'); return { node: node!, name: name!, value } }))); setDraft({}); setBusy('') }
  const exportIt = async (): Promise<void> => { setBusy(tr('Exporting')); const r = await act(api('materials.export', id, target, size, dest || null)); setBusy(''); if (r) toast(tr('{n} files saved in {folder}', { n: r.files.length, folder: r.folder })) }
  const groups = [...new Set(m.params.map((p) => p.node))]
  return (
    <Dialog wide title={m.name} onClose={onClose}>
      <div className="matview">
        <div className="stack">{maps && <Sphere maps={maps} />}<p className="hint">{Object.keys(m.maps).map((k) => k.toUpperCase()).join(', ')}</p>
          <div className="row"><Button icon={<ExternalLink size={15} />} onClick={() => void act(api('materials.open', id))}>{tr('Edit nodes')}</Button><Button icon={<FolderOpen size={15} />} onClick={() => void act(api('materials.reveal', id))}>{tr('Show folder')}</Button><IconButton label={tr('Delete material')} onClick={() => void act(api('materials.remove', id)).then(onClose)}><Trash2 size={16} /></IconButton></div>
          <div className="card stack"><b>{tr('Export')}</b><Field label={tr('Project')}><select value={dest} onChange={(e) => { setDest(e.target.value); const p = projects.find((x) => x.id === e.target.value); if (p) setTarget(p.engine === 'unity' ? 'unity-urp' : p.engine === 'godot' ? 'godot' : 'unreal') }}><option value="">{tr('Library folder only')}</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
            <div className="two"><Field label={tr('Engine')}><select value={target} onChange={(e) => setTarget(e.target.value as MaterialTarget)}>{(Object.keys(MATERIAL_TARGETS) as MaterialTarget[]).map((t) => <option key={t} value={t}>{TARGET_LABEL[t]}</option>)}</select></Field><Field label={tr('Resolution')}><select value={size} onChange={(e) => setSize(Number(e.target.value))}>{[512, 1024, 2048, 4096].map((n) => <option key={n} value={n}>{n} × {n}</option>)}</select></Field></div>
            {target === 'unreal' && <p className="hint">{tr('Unreal Engine imports the material with the included Python script. In UEFN, drag the textures into the Content Browser.')}</p>}
            <Button kind="primary" disabled={!!busy} onClick={() => void exportIt()}>{busy || tr('Export')}</Button></div>
        </div>
        <div className="params">{groups.map((g) => <details key={g} open={groups.length < 5}><summary><ChevronRight size={14} className="chev" />{g}</summary>{m.params.filter((p) => p.node === g).map((p) => {
          const k = key(p), v = k in draft ? draft[k] : p.value, change = (x: unknown): void => setDraft((d) => ({ ...d, [k]: x }))
          return <Field key={k} label={p.label}>{p.type === 'boolean' ? <input type="checkbox" checked={v === true} onChange={(e) => change(e.target.checked)} />
            : p.type === 'enum' ? <select value={Number(v)} onChange={(e) => change(Number(e.target.value))}>{p.options!.map((o, i) => <option key={i} value={i}>{o}</option>)}</select>
              : p.type === 'color' ? <input type="color" value={String(v)} onChange={(e) => change(e.target.value)} />
                : p.type === 'gradient' ? <div className="stops">{(v as [number, string][]).map((s, i) => <input key={i} type="color" aria-label={`${p.label} ${Math.round(s[0] * 100)} %`} value={s[1]} onChange={(e) => change((v as [number, string][]).map((x, j) => (j === i ? [x[0], e.target.value] : x)))} />)}</div>
                  : p.type === 'size' ? <select value={Number(v)} onChange={(e) => change(Number(e.target.value))}>{Array.from({ length: (p.max ?? 12) - (p.min ?? 4) + 1 }, (_, i) => (p.min ?? 4) + i).map((n) => <option key={n} value={n}>{2 ** n}</option>)}</select>
                    : <div className="num"><input type="range" min={Math.min(p.min ?? 0, Number(v))} max={Math.max(p.max ?? 1, Number(v))} step={p.step || 0.001} value={Number(v)} onChange={(e) => change(Number(e.target.value))} /><output>{Number(v).toLocaleString(locale(), { maximumFractionDigits: 3 })}</output></div>}</Field>
        })}</details>)}{!groups.length && <p className="hint">{tr('This material has no simple parameters. Open it in the node editor.')}</p>}</div>
      </div>
      {dirty && <div className="row end sticky"><Button onClick={() => setDraft({})}>{tr('Reset')}</Button><Button kind="primary" disabled={!!busy} onClick={() => void apply()}>{busy || tr('Apply')}</Button></div>}
    </Dialog>
  )
}

const QUESTIONS: { value: GraphQuestion; label: string; a: string; b?: string }[] = [
  { value: 'query', label: tr('Find'), a: tr('Question or keywords') }, { value: 'explain', label: tr('Explain'), a: tr('Name of a class, function or file') }, { value: 'affected', label: tr('Effects of a change'), a: tr('Name of a class or function') }, { value: 'path', label: tr('Connection'), a: tr('From'), b: tr('To') },
  { value: 'callers', label: tr('Callers'), a: tr('Name of a class or function') }, { value: 'outline', label: tr('Contents of a file'), a: tr('File') }, { value: 'hubs', label: tr('Key parts'), a: '' }, { value: 'cycles', label: tr('Circular imports'), a: '' }
]
function GraphTab({ projects, reload }: { projects: GameProject[]; reload: () => void }): ReactNode {
  const id = useStore((s) => s.studioProject), p = projects.find((x) => x.id === id), [busy, setBusy] = useState(false), [view, setView] = useState<GraphView | null>(null), [what, setWhat] = useState<GraphQuestion>('query'), [a, setA] = useState(''), [b, setB] = useState(''), [answer, setAnswer] = useState(''), ready = useReady('chat')
  const built = p?.graph?.builtAt
  useEffect(() => { setView(null); setAnswer(''); if (p && built) void act(api('graph.view', p.id)).then((v) => v && setView(v)) }, [p?.id, built])
  const build = async (documents = !!p?.graph?.documents): Promise<void> => { if (!p) return; setBusy(true); await act(api('graph.build', p.id, documents)); setBusy(false); reload() }
  const ask = async (w = what, name = a): Promise<void> => { if (!p) return; setBusy(true); const r = await act(api('graph.ask', p.id, w, name, b)); setBusy(false); if (r !== undefined) { setAnswer(r); if (p.graph?.stale) reload() } }
  const q = QUESTIONS.find((x) => x.value === what)!
  return (
    <>
      <Head title={tr('Project analysis')} lead={tr('Graphify reads code and documentation and shows how files, classes and functions are connected. Agents use the same graph.')}><ProjectSelect list={projects} /><Button icon={<FolderPlus size={15} />} onClick={addProject}>{tr('Add project folder')}</Button></Head>
      {!p && <div className="blank"><Network size={28} /><p>{tr('Add a project folder to analyze it.')}</p></div>}
      {p && <div className="card connect"><span className="grow"><b>{p.name}</b><span className="hint">{p.graph ? tr('{files} files, {nodes} elements, {edges} connections, as of {date}', { files: p.graph.files.toLocaleString(locale()), nodes: p.graph.nodes.toLocaleString(locale()), edges: p.graph.edges.toLocaleString(locale()), date: new Date(p.graph.builtAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) }) : tr('Not analyzed yet')}</span>{!!p.graph?.documents && <span className="hint">{tr('Qwen4 has read {n} documents and found {m} concepts.', { n: p.graph.documents, m: p.graph.concepts ?? 0 })}</span>}{p.graph?.stale && <span className="hint warn">{tr('The project has changed. The graph is updated with the next question.')}</span>}</span>
        {p.graph && <Button title={tr('Makes the graph available to other agents as an MCP server')} onClick={() => void act(api('graph.addMcp', p.id).then(() => true)).then((ok) => ok && toast(tr('Added to the connections')))}>{tr('Add as MCP server')}</Button>}
        {p.graph && <select aria-label={tr('Export graph')} value="" disabled={busy} onChange={(e) => void act(api('graph.export', p.id, e.target.value as GraphExport)).then((f) => f && toast(f))}><option value="" disabled>{tr('Export graph')}</option>{Object.entries(GRAPH_EXPORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
        {p.graph && !p.graph.documents && <Button disabled={busy || !ready} title={tr('Qwen4 reads the documents of the project and adds concepts and relations. Takes some minutes.')} onClick={() => void build(true)}>{tr('Read documents with Qwen4')}</Button>}
        <Button kind={p.graph ? 'plain' : 'primary'} icon={<RefreshCw size={15} className={busy ? 'spin' : ''} />} disabled={busy} onClick={() => void build()}>{busy ? tr('Analyzing') : p.graph ? tr('Update') : tr('Analyze')}</Button></div>}
      {p?.graph && <>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void ask() }}><Segmented label={tr('Kind of question')} value={what} onChange={setWhat} options={QUESTIONS} /><div className="row">{q.a && <input className="grow" aria-label={q.a} placeholder={q.a} value={a} onChange={(e) => setA(e.target.value)} />}{q.b && <input className="grow" aria-label={q.b} placeholder={q.b} value={b} onChange={(e) => setB(e.target.value)} />}<Button type="submit" kind="primary" disabled={busy || (!!q.a && !a.trim()) || (!!q.b && !b.trim())}>{tr('Ask')}</Button></div></form>
        {answer && <pre className="viewer card">{answer}</pre>}
        {view && <GraphCanvas view={view} onPick={(label) => { setWhat('explain'); setA(label); void ask('explain', label) }} />}
      </>}
    </>
  )
}

function ProjectsTab({ projects, reload }: { projects: GameProject[]; reload: () => void }): ReactNode {
  const [create, setCreate] = useState<'godot' | 'web' | null>(null), [name, setName] = useState('')
  const make = async (): Promise<void> => { const p = await act(api('studio.createProject', create!, name.trim())); if (p) { await loadProjects(); set({ studioProject: p.id }); setCreate(null); setName(''); toast(tr('{name} created', { name: p.name })) } }
  return (
    <>
      <Head title={tr('Project management')} lead={tr('Game projects on this computer. The engine is detected from the folder.')}><Button icon={<Plus size={15} />} onClick={() => setCreate('godot')}>{tr('New project')}</Button><Button kind="primary" icon={<FolderPlus size={15} />} onClick={addProject}>{tr('Add project folder')}</Button></Head>
      {!projects.length && <div className="blank"><Boxes size={28} /><p>{tr('No game projects yet.')}</p></div>}
      <ul className="stack plainlist">{projects.map((p) => <li key={p.id} className="card connect"><span className="grow"><b>{p.name}</b> <span className="tag plain">{ENGINE_NAMES[p.engine]}</span><span className="hint">{p.folder}</span><span className="hint">{p.graph ? (p.graph.stale ? tr('Analysis out of date') : tr('Analyzed')) : tr('Not analyzed yet')}</span></span><IconButton label={tr('Show folder')} onClick={() => void act(api('studio.openFolder', p.id))}><FolderOpen size={16} /></IconButton><IconButton label={tr('Remove {name} from the list. The files stay.', { name: p.name })} onClick={() => void act(api('projects.remove', p.id)).then(async () => { await loadProjects(); reload() })}><Trash2 size={16} /></IconButton><Button onClick={() => set({ studioProject: p.id, studioTab: 'graph' })}>{tr('Analyze')}</Button><Button onClick={() => set({ studioProject: p.id, studioTab: 'review' })}>{tr('Review')}</Button><Button kind="primary" onClick={() => set({ studioProject: p.id, studioTab: 'agents' })}>{tr('Give a task')}</Button></li>)}</ul>
      {create && <Dialog title={tr('New project')} onClose={() => setCreate(null)}><Segmented label={tr('Engine')} value={create} onChange={setCreate} options={[{ value: 'godot', label: 'Godot 4' }, { value: 'web', label: tr('Web game') }]} /><Field label={tr('Name')}><input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field><p className="hint">{tr('UEFN, Unreal and Unity projects are created in their own editors. Then add the folder here.')}</p><div className="row end"><Button onClick={() => setCreate(null)}>{tr('Cancel')}</Button><Button kind="primary" disabled={!name.trim()} onClick={() => void make()}>{tr('Choose location')}</Button></div></Dialog>}
    </>
  )
}

const CHECKS: { id: string; label: string; hint: string; order: string }[] = [
  { id: 'architecture', label: tr('Architecture and long-term quality'), hint: tr('Duplicates, bottlenecks, maintainability'), order: 'delegate to codebase-auditor: architecture, duplication, performance bottlenecks, problems after long play sessions' },
  { id: 'bugs', label: tr('Bugs and regressions'), hint: tr('Logic errors, missing cases, broken references'), order: 'delegate to qa-regression: logic errors, unhandled cases, broken references, risky recent changes' },
  { id: 'rules', label: tr('Rules and conventions'), hint: tr('Naming, logging, multiplayer authority'), order: 'delegate to compliance-reviewer: naming, logging, multiplayer authority, deprecated APIs. Review the code as it is, without a ROADMAP task or an earlier PASS' },
  { id: 'security', label: tr('Security and cheating'), hint: tr('Client trust, exploits, save data'), order: 'load the skill security-audit and apply it yourself' }
]
function VerseCheck({ p }: { p: GameProject }): ReactNode {
  const [r, setR] = useState<VerseResult | null>(null), [busy, setBusy] = useState(false), errors = r?.state === 'done' ? r.found.filter((x) => x.error).length : 0
  useEffect(() => setR(null), [p.id])
  return (
    <div className="card verse-check">
      <div className="connect"><span className="grow"><b>{tr('Verse compiler')}</b><span className="hint">{tr("Checks all Verse files with Epic's compiler from your UEFN installation. Takes a few seconds, without AI.")}</span></span>
        <Button disabled={busy} onClick={() => { setBusy(true); void act(api('studio.checkVerse', p.id)).then((x) => x && setR(x)).finally(() => setBusy(false)) }}>{busy ? tr('Checking …') : tr('Check Verse code')}</Button></div>
      {r?.state === 'none' && <p role="status">{tr('The Verse compiler was not found. Install UEFN and open a project there once.')}</p>}
      {r?.state === 'done' && <p role="status">{errors ? tr('Errors found: {n}', { n: errors }) : tr('No errors. Verse files checked: {n}', { n: r.files })}</p>}
      {r?.state === 'done' && r.found.length > 0 && <ul className="rows">{r.found.map((x, i) => <li key={i}><span><b>{x.file}:{x.line}</b><span className="hint">{x.message}</span></span></li>)}</ul>}
    </div>
  )
}
function Review({ projects }: { projects: GameProject[] }): ReactNode {
  const id = useStore((s) => s.studioProject), [pick, setPick] = useState(['bugs']), [scope, setScope] = useState(''), [fix, setFix] = useState(false), ready = useReady('chat'), p = projects.find((x) => x.id === id)
  const go = (): void => { if (p) void startTask('studio', p.id, `${tr('Review the code of this project.')} ${scope.trim() ? tr('Only this part: {n}', { n: scope.trim() }) : tr('Review the whole project.')}\n\n${CHECKS.filter((c) => pick.includes(c.id)).map((c, i) => `${i + 1}. ${c.label} (${c.order})`).join('\n')}\n\n${tr('Check every finding in the code before you report it. Report a list sorted by severity with file, line, problem and suggested fix.')} ${fix ? tr('Then fix the confirmed problems and check the result.') : tr('Do not change any files.')}`) }
  return (
    <>
      <Head title={tr('Code analysis and reviews')} lead={tr('Independent agents check your project. Every finding names file and line.')}><ProjectSelect list={projects} /></Head>
      {!projects.length ? <div className="blank"><ShieldCheck size={28} /><p>{tr('Add a project folder to review it.')}</p><Button icon={<FolderPlus size={15} />} onClick={addProject}>{tr('Add project folder')}</Button></div> : <div className="stack narrow">
        {p?.engine === 'uefn' && <VerseCheck p={p} />}
        <ul className="rows card">{CHECKS.map((c) => <li key={c.id}><label className="checkrow"><input type="checkbox" checked={pick.includes(c.id)} onChange={(e) => setPick((x) => (e.target.checked ? [...x, c.id] : x.filter((y) => y !== c.id)))} /><span><b>{c.label}</b><span className="hint">{c.hint}</span></span></label></li>)}</ul>
        <Field label={tr('Only certain files or folders')} hint={tr('Leave empty for the whole project')}><input value={scope} onChange={(e) => setScope(e.target.value)} /></Field>
        <Toggle label={tr('Fix confirmed problems')} hint={tr('Cubix asks before every change.')} checked={fix} onChange={setFix} />
        <div className="row"><Button kind="primary" icon={<Play size={15} />} disabled={!p || !pick.length || !ready} onClick={go}>{tr('Start review')}</Button><Button onClick={() => set({ studioTab: 'graph' })}>{tr('Open project analysis')}</Button></div>
      </div>}
    </>
  )
}

export function StudioView(): ReactNode {
  const tab = useStore((s) => s.studioTab), { list, reload } = useProjects()
  useEffect(reload, [tab, reload]) // agents may have built a graph or added files meanwhile
  return (
    <div className="games">
      <nav aria-label={tr('Cubix Game Development Studio')}><h1>{tr('Cubix Game Development Studio')}</h1>{TABS.map((t) => <button type="button" key={t.tab} className={tab === t.tab ? 'active' : ''} aria-current={tab === t.tab ? 'page' : undefined} onClick={() => set({ studioTab: t.tab })}>{t.icon}{t.label}</button>)}</nav>
      <div className="games-body" key={tab}>
        {tab === 'agents' ? <Agents projects={list} /> : tab === 'skills' ? <Skills /> : tab === 'uefn' ? <Uefn projects={list} reload={reload} /> : tab === 'fortnite' ? <Fortnite projects={list} />
          : tab === 'models' ? <ModelsView projects={list} /> : tab === 'maker' ? <NeedsFeature f="materials"><Maker /></NeedsFeature> : tab === 'materials' ? <NeedsFeature f="materials"><MaterialsTab projects={list} /></NeedsFeature>
            : tab === 'graph' ? <NeedsFeature f="graph"><GraphTab projects={list} reload={reload} /></NeedsFeature> : tab === 'mcp' ? <McpView /> : tab === 'projects' ? <ProjectsTab projects={list} reload={reload} /> : <Review projects={list} />}
      </div>
    </div>
  )
}
