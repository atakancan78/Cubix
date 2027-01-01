import { locale, tr } from './i18n.ts'
import '@fontsource-variable/instrument-sans/index.css'
import '@fontsource-variable/jetbrains-mono/index.css'
import './styles.css'
import { AudioLines, Bot, Clapperboard, Download, FileText, Folder, FolderOpen, Blocks, Gamepad2, Globe, Heart, Image, MessageSquare, MoreHorizontal, Music, PanelLeft, Pencil, Plug, Plus, Search, Settings as Cog, Trash2, X } from 'lucide-react'
import { StrictMode, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Chat, DocumentInfo, Project } from '../shared/types.ts'
import { DONATE_URL } from '../shared/donate.ts'
import { DonateReminder } from './Donate.tsx'
import { ChatView } from './Chat.tsx'
import { BrowserView } from './Browser.tsx'
import { CraftView } from './Craft.tsx'
import { McpView } from './Mcp.tsx'
import { Setup, SettingsView } from './Settings.tsx'
import { act, api, init, loadChats, loadProjects, openChat, saveSettings, set, toast, useStore, type View } from './store.ts'
import { AudioView, ImageView, MusicView, VideoView } from './Studio.tsx'
import { StudioView } from './Games.tsx'
import { Button, Dialog, Field, IconButton, Logo, Page } from './ui.tsx'

const NAV: { view: View; label: string; icon: ReactNode }[] = [
  { view: 'chat', label: tr('Chat'), icon: <MessageSquare size={17} /> }, { view: 'agent', label: tr('Agent'), icon: <Bot size={17} /> }, { view: 'image', label: tr('Images'), icon: <Image size={17} /> }, { view: 'video', label: tr('Videos'), icon: <Clapperboard size={17} /> },
  { view: 'music', label: tr('Music'), icon: <Music size={17} /> }, { view: 'audio', label: tr('Voice'), icon: <AudioLines size={17} /> }, { view: 'studio', label: tr('Game Studio'), icon: <Gamepad2 size={17} /> }, { view: 'craft', label: tr('Craft Studio'), icon: <Blocks size={17} /> }, { view: 'browser', label: tr('Browser Agent'), icon: <Globe size={17} /> }, { view: 'projects', label: tr('Projects'), icon: <Folder size={17} /> }, { view: 'mcp', label: tr('Connections'), icon: <Plug size={17} /> }
]
const group = (t: number): string => { const d = new Date(); d.setHours(0, 0, 0, 0); const day = 864e5; return t >= d.getTime() ? tr('Today') : t >= d.getTime() - day ? tr('Yesterday') : t >= d.getTime() - 7 * day ? tr('Last 7 days') : tr('Older') }

function ChatRow({ c, close }: { c: Chat; close: () => void }): ReactNode {
  const active = useStore((s) => s.chatId === c.id && (s.view === 'chat' || s.view === 'agent')), busy = useStore((s) => !!s.status[c.id]), ask = useStore((s) => s.approvals.some((a) => a.chatId === c.id)), projects = useStore((s) => s.projects)
  const [menu, setMenu] = useState(false), [name, setName] = useState<string | null>(null)
  return (
    <li className={active ? 'active' : ''}>
      <button type="button" className="chat-link" onClick={() => { void act(openChat(c.id)); close() }}>{c.agent ? <Gamepad2 size={14} /> : c.mode === 'agent' && <Bot size={14} />}<span><b>{c.title}</b>{c.snippet && <small>{c.snippet}</small>}</span>{ask ? <i className="dot ask" title={tr('Waiting for your approval')} /> : busy && <i className="dot" title={tr('Answering')} />}</button>
      <IconButton label={tr('Manage chat')} onClick={() => setMenu(true)}><MoreHorizontal size={15} /></IconButton>
      {menu && <Dialog title={tr('Chat')} onClose={() => { setMenu(false); setName(null) }}>
        <Field label={tr('Title')}><input value={name ?? c.title} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={tr('Project')}><select value={c.projectId ?? ''} onChange={(e) => void act(api('chats.update', c.id, { projectId: e.target.value || null })).then(() => loadChats())}><option value="">{tr('No project')}</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <div className="row"><Button icon={<Download size={15} />} onClick={() => void act(api('chats.export', c.id)).then((ok) => ok && toast(tr('Chat exported')))}>{tr('Export as Markdown')}</Button><Button kind="danger" icon={<Trash2 size={15} />} onClick={() => void act(api('chats.remove', c.id)).then(() => { if (active) set({ chatId: null }); void loadChats() })}>{tr('Delete')}</Button><span className="grow" /><Button kind="primary" onClick={() => { if (name?.trim()) void act(api('chats.update', c.id, { title: name.trim() })).then(() => loadChats()); setMenu(false); setName(null) }}>{tr('Done')}</Button></div>
      </Dialog>}
    </li>
  )
}
function Sidebar({ close }: { close: () => void }): ReactNode {
  const view = useStore((s) => s.view), chats = useStore((s) => s.chats), filter = useStore((s) => s.projectFilter), projects = useStore((s) => s.projects)
  const [q, setQ] = useState('')
  useEffect(() => { const t = setTimeout(() => void act(loadChats(q)), 150); return () => clearTimeout(t) }, [q])
  const list = filter ? chats.filter((c) => c.projectId === filter) : chats, project = projects.find((p) => p.id === filter)
  let last = ''
  return (
    <>
      <nav aria-label={tr('Sections')}>{NAV.map((n) => <button type="button" key={n.view} className={view === n.view ? 'active' : ''} aria-current={view === n.view ? 'page' : undefined} onClick={() => { set(n.view === 'chat' || n.view === 'agent' ? { view: n.view, chatId: null } : { view: n.view }); close() }}>{n.icon}{n.label}{(n.view === 'chat' || n.view === 'agent') && <Plus size={14} className="plus" />}</button>)}</nav>
      <div className="search"><Search size={15} /><input type="search" placeholder={tr('Search chats')} aria-label={tr('Search chats')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {project && <div className="filter"><FolderOpen size={14} /><span>{project.name}</span><IconButton label={tr('Clear project filter')} onClick={() => set({ projectFilter: null })}><X size={14} /></IconButton></div>}
      <ul className="chats">{list.map((c) => { const g = q ? '' : group(c.updatedAt), head = g !== last; last = g; return [head && g && <li key={`g${g}`} className="group">{g}</li>, <ChatRow key={c.id} c={c} close={close} />] })}{!list.length && <li className="empty-note">{q ? tr('Nothing found') : tr('No chats yet')}</li>}</ul>
      <button type="button" className="cog donate" title={tr('Opens PayPal in your browser')} onClick={() => { void act(api('link.open', DONATE_URL)); close() }}><Heart size={17} />{tr('Support Cubix')}</button>
      <button type="button" className={`cog ${view === 'settings' ? 'active' : ''}`} onClick={() => { set({ view: 'settings' }); close() }}><Cog size={17} />{tr('Settings')}</button>
    </>
  )
}
function ProjectsView(): ReactNode {
  const projects = useStore((s) => s.projects), [edit, setEdit] = useState<Project | 'new' | null>(null)
  return (
    <Page title={tr('Projects')} lead={tr('Chats that share instructions, documents and a working folder for the agent.')} actions={<Button kind="primary" icon={<Plus size={16} />} onClick={() => setEdit('new')}>{tr('Create project')}</Button>}>
      {!projects.length && <div className="blank"><Folder size={28} /><p>{tr('No projects yet.')}</p></div>}
      <div className="grid">{projects.map((p) => <div className="card project" key={p.id}><h3>{p.name}</h3><p className="hint">{p.folder ?? tr('No working folder')}</p><p className="prompt">{p.instructions}</p><div className="row"><Button kind="primary" onClick={() => set({ projectFilter: p.id, view: 'chat', chatId: null })}>{tr('Open')}</Button><Button icon={<Pencil size={15} />} onClick={() => setEdit(p)}>{tr('Edit')}</Button></div></div>)}</div>
      {edit && <ProjectDialog p={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onCreated={setEdit} />}
    </Page>
  )
}
function ProjectDialog({ p, onClose, onCreated }: { p: Project | null; onClose: () => void; onCreated: (p: Project) => void }): ReactNode {
  const [name, setName] = useState(p?.name ?? ''), [ins, setIns] = useState(p?.instructions ?? ''), [folder, setFolder] = useState(p?.folder ?? null), [docs, setDocs] = useState<DocumentInfo[]>([]), [busy, setBusy] = useState(false)
  const load = (): void => { if (p) void api('projects.documents', p.id).then(setDocs) }
  useEffect(load, [p])
  const save = async (): Promise<void> => { const r = await act(api('projects.save', { ...(p ? { id: p.id } : {}), name: name.trim(), instructions: ins, folder })); if (!r) return; await loadProjects(); if (p) onClose(); else onCreated(r) }
  const add = async (): Promise<void> => { const f = await act(api('files.pick', 'any')); if (!f?.length || !p) return; setBusy(true); const r = await act(api('projects.addDocuments', p.id, f)); setBusy(false); if (r?.errors.length) toast(r.errors.join('\n'), true); load() }
  return (
    <Dialog title={p ? tr('Edit project') : tr('Create project')} onClose={onClose}>
      <Field label={tr('Name')}><input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label={tr('Instructions')}><textarea rows={4} value={ins} onChange={(e) => setIns(e.target.value)} placeholder={tr('Goal, background, preferred style')} /></Field>
      <div className="field"><span className="field-label">{tr('Working folder for the agent')}</span><div className="row"><span className="grow hint">{folder ?? tr('Not set')}</span>{folder && <Button kind="ghost" onClick={() => setFolder(null)}>{tr('Remove')}</Button>}<Button onClick={() => void act(api('files.pickFolder')).then((f) => f && setFolder(f))}>{tr('Choose')}</Button></div></div>
      {p && <div className="field"><span className="field-label">{tr('Project knowledge')}</span>{!!docs.length && <ul className="rows">{docs.map((d) => <li key={d.id}><FileText size={15} /><span className="grow">{d.name}<span className="hint">{tr('{n} characters', { n: d.chars.toLocaleString(locale()) })}</span></span><IconButton label={tr('Remove {name}', { name: d.name })} onClick={() => void act(api('documents.remove', d.id)).then(load)}><Trash2 size={15} /></IconButton></li>)}</ul>}<Button disabled={busy} onClick={() => void add()}>{busy ? tr('Reading') : tr('Add documents')}</Button></div>}
      <div className="row">{p && <Button kind="danger" onClick={() => void act(api('projects.remove', p.id)).then(() => { set((s) => (s.projectFilter === p.id ? { projectFilter: null } : {})); void loadProjects(); void loadChats(); onClose() })}>{tr('Delete project')}</Button>}<span className="grow" /><Button onClick={onClose}>{tr('Cancel')}</Button><Button kind="primary" disabled={!name.trim()} onClick={() => void save()}>{p ? tr('Save') : tr('Create')}</Button></div>
    </Dialog>
  )
}
function App(): ReactNode {
  const loaded = useStore((s) => s.loaded), view = useStore((s) => s.view), settings = useStore((s) => s.settings), toastMsg = useStore((s) => s.toast), chatReady = useStore((s) => s.setup?.features.find((f) => f.feature === 'chat')?.ready), title = useStore((s) => s.chats.find((c) => c.id === s.chatId)?.title)
  const [skip, setSkip] = useState(false), [first, setFirst] = useState<boolean | null>(null), [drawer, setDrawer] = useState(false), [width, setWidth] = useState(settings.sidebarWidth), drag = useRef(false)
  useEffect(() => { if (loaded && first === null) setFirst(!chatReady) }, [loaded, chatReady, first])
  useEffect(() => setWidth(settings.sidebarWidth), [settings.sidebarWidth])
  useEffect(() => { const el = document.documentElement; if (settings.theme === 'system') delete el.dataset['theme']; else el.dataset['theme'] = settings.theme }, [settings.theme])
  useEffect(() => { const k = (e: KeyboardEvent): void => { if (e.ctrlKey && e.key === 'n') { e.preventDefault(); set({ view: 'chat', chatId: null }) } if (e.ctrlKey && e.key === 'b') { e.preventDefault(); toggle() } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) })
  const toggle = (): void => { if (innerWidth < 800) setDrawer((d) => !d); else void saveSettings({ sidebarOpen: !settings.sidebarOpen }) }
  if (!loaded) return <div className="splash"><Logo size={72} /></div>
  const setup = first && !skip
  return (
    <div className={`app ${settings.sidebarOpen ? '' : 'collapsed'} ${drawer ? 'drawer' : ''} ${setup ? 'in-setup' : ''}`} style={{ '--side': `${width}px` } as React.CSSProperties}>
      <div className="titlebar">{!setup && <IconButton label={tr('Show or hide sidebar (Ctrl+B)')} onClick={toggle}><PanelLeft size={17} /></IconButton>}<Logo size={20} /><b>Cubix</b>{!setup && (view === 'chat' || view === 'agent') && title && <span className="title">{title}</span>}</div>
      {setup ? <Setup onLater={() => setSkip(true)} /> : <>
        <aside><Sidebar close={() => setDrawer(false)} /><div className="grip" role="separator" aria-orientation="vertical" aria-label={tr('Sidebar width')} onPointerDown={(e) => { drag.current = true; e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={(e) => { if (drag.current) setWidth(Math.min(420, Math.max(210, e.clientX))) }} onPointerUp={() => { drag.current = false; void saveSettings({ sidebarWidth: Math.round(width) }) }} /></aside>
        {drawer && <div className="scrim" onClick={() => setDrawer(false)} />}
        <main>{view === 'chat' || view === 'agent' ? <ChatView key={view} mode={view} /> : view === 'image' ? <ImageView /> : view === 'video' ? <VideoView /> : view === 'music' ? <MusicView /> : view === 'audio' ? <AudioView /> : view === 'projects' ? <ProjectsView /> : view === 'mcp' ? <McpView /> : view === 'craft' ? <CraftView /> : view === 'browser' ? <BrowserView /> : view === 'studio' ? <StudioView /> : <SettingsView />}</main>
        <DonateReminder />
      </>}
      {toastMsg && <div className={`toast ${toastMsg.bad ? 'bad' : ''}`} role={toastMsg.bad ? 'alert' : 'status'}>{toastMsg.text}<IconButton label={tr('Close')} onClick={() => set({ toast: null })}><X size={15} /></IconButton></div>}
    </div>
  )
}
void init().catch((e: Error) => { document.getElementById('root')!.textContent = tr('Cubix could not load: {e}', { e: e.message }) })
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
