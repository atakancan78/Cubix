import { locale, tr } from './i18n.ts'
import { ArrowLeft, Box, Check, CircleAlert, Download, FolderOpen, Grid3x3, Image as Picture, Info, MessageSquare, Play, Plus, RotateCw, Square, Trash2, TriangleAlert, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MODEL_TARGETS, type ModelDetail, type ModelExport, type ModelPart, type ModelSummary, type ModelTarget, type ModelTool, type ModelVersion, type VersionDetail } from '../shared/models.ts'
import type { GameProject, MaterialInfo } from '../shared/studio.ts'
import { act, api, loadChats, loadProjects, openChat, useReady, useStore } from './store.ts'
import { Button, Dialog, IconButton, Segmented } from './ui.tsx'
import type { Side, Viewer, ViewState } from './viewer.ts'

const EXAMPLES = [tr('A fantasy sword with an ornate guard for my game'), tr('A mechanical robot with movable joints and blue lights'), tr('A dragon with wings'), tr('A medieval watchtower made of stone')]
const count = (n: number): string => n.toLocaleString(locale())
const meters = (n: number): string => (n < 1 ? `${(n * 100).toLocaleString(locale(), { maximumFractionDigits: 1 })} cm` : `${n.toLocaleString(locale(), { maximumFractionDigits: 2 })} m`)
const STATE: Record<string, string> = { passed: tr('Check passed'), warnings: tr('Passed with notes'), failed: tr('Check found problems') }

export function ModelsView({ projects }: { projects: GameProject[] }): ReactNode {
  const info = useStore((s) => s.models), [open, setOpen] = useState<string | null>(null), [fresh, setFresh] = useState(false), p = info?.projects.find((x) => x.id === open)
  if (!info) return null
  if (p) return <Project key={p.id} p={p} games={projects} onBack={() => setOpen(null)} />
  return <>
    <header className="page-head"><div><h2>Cubix 3D Asset Studio</h2><p>{tr('Describe a model. Qwen4 builds it with the GeoMeshy engine, looks at it from several sides and improves it. Everything runs on this computer.')}</p></div>{!!info.projects.length && !fresh && <div className="row"><Button kind="primary" icon={<Plus size={16} />} onClick={() => setFresh(true)}>{tr('New model')}</Button></div>}</header>
    {!info.available && <p className="error-box">{tr('The 3D engine is missing. Install Cubix again.')}</p>}
    {(fresh || !info.projects.length) && <Start onDone={(id) => { setFresh(false); setOpen(id) }} />}
    {!!info.projects.length && <ul className="model-grid">{info.projects.map((x) => <li key={x.id}><button type="button" className="card" onClick={() => setOpen(x.id)}><Thumb p={x} /><span><b>{x.name}</b><span className="hint">{x.running ? tr('Qwen4 is working') : x.versions ? tr('{n} versions', { n: x.versions }) : tr('Nothing built yet')}, {new Date(x.updatedAt).toLocaleDateString(locale())}</span></span></button></li>)}</ul>}
  </>
}
function Thumb({ p }: { p: ModelSummary }): ReactNode {
  const [url, setUrl] = useState('')
  useEffect(() => { let on = true; if (p.picture) api('models.sheet', p.id, p.picture).then((u) => { if (on) setUrl(u) }, () => {}); return () => { on = false } }, [p.id, p.picture])
  return <span className="thumb">{url ? <img src={url} alt="" /> : <Box size={30} />}</span>
}
const fileName = (p: string): string => p.split(/[\\/]/).at(-1) ?? p
function Start({ onDone }: { onDone: (id: string) => void }): ReactNode {
  const [goal, setGoal] = useState(''), [source, setSource] = useState(''), [reference, setReference] = useState(''), [busy, setBusy] = useState(false), ready = useReady('chat')
  const go = (): void => { if (!goal.trim() || busy) return; setBusy(true); void act(api('models.create', { goal, source, reference })).then(async (p) => { setBusy(false); if (p) { await Promise.all([loadChats(''), loadProjects()]); onDone(p.id) } }) }
  const chosen = (path: string, clear: () => void): ReactNode => path && <span className="tag">{fileName(path)}<IconButton label={tr('Remove')} onClick={clear}><X size={13} /></IconButton></span>
  return <div className="card craft-start">
    <textarea rows={3} aria-label={tr('What should be modelled?')} value={goal} onChange={(e) => setGoal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && e.ctrlKey) go() }} placeholder={source ? tr('What should be improved about this model?') : tr('Describe the model: object, style, size, materials')} />
    <div className="chips">{EXAMPLES.map((x) => <button type="button" className="chip" key={x} onClick={() => setGoal(x)}>{x}</button>)}</div>
    <div className="row"><Button icon={<Box size={15} />} onClick={() => void act(api('models.pick', 'model')).then((f) => f && setSource(f))}>{tr('Improve an existing model')}</Button>{chosen(source, () => setSource(''))}<Button icon={<Picture size={15} />} onClick={() => void act(api('models.pick', 'picture')).then((f) => f && setReference(f))}>{tr('Build from a picture')}</Button>{chosen(reference, () => setReference(''))}<span className="grow" /><Button kind="primary" icon={<Play size={15} />} disabled={!goal.trim() || !ready || busy} onClick={go}>{tr('Create model')}</Button></div>
    <p className="hint">{ready ? tr('The engine builds from code. Clear shapes such as props, vehicles and buildings turn out best. Realistic faces and animals stay simplified.') : tr('Qwen4 is not installed yet')}</p>
  </div>
}

type Tab = 'versions' | 'parts' | 'checks' | 'export' | 'tools'
function Project({ p, games, onBack }: { p: ModelSummary; games: GameProject[]; onBack: () => void }): ReactNode {
  const [d, setD] = useState<ModelDetail | null>(null), [model, setModel] = useState(''), [pick, setPick] = useState(''), [other, setOther] = useState(''), [tab, setTab] = useState<Tab>('versions'), [v, setV] = useState<VersionDetail | null>(null), [part, setPart] = useState(''), [more, setMore] = useState(''), [gone, setGone] = useState(false)
  const status = useStore((s) => s.status[p.chatId]), plan = useStore((s) => s.plans[p.chatId]), waiting = useStore((s) => s.approvals.some((a) => a.chatId === p.chatId))
  useEffect(() => { void act(api('models.detail', p.id, model || undefined)).then((x) => x && setD(x)) }, [p.id, p.updatedAt, p.versions, p.running, model])
  const list = d?.versions ?? [], shown = list.find((x) => x.id === pick) ?? list[0], before = list.find((x) => x.id === other)
  const id = shown?.id ?? ''
  useEffect(() => { let on = true; setV(null); if (id) void act(api('models.version', p.id, id)).then((x) => { if (on && x) setV(x) }); return () => { on = false } }, [p.id, id, p.updatedAt])
  const go = (): void => { void act(api('models.continue', p.id, more, part)).then(() => { setMore(''); setPick(''); setOther('') }) }
  return <div className="model-page">
    <header className="page-head"><div><h2>{p.name}</h2><p>{p.goal.slice(0, 240)}</p></div><div className="row"><Button icon={<ArrowLeft size={15} />} onClick={onBack}>{tr('All models')}</Button><Button icon={<MessageSquare size={15} />} onClick={() => void act(openChat(p.chatId))}>{tr('Open chat')}</Button></div></header>
    {p.running && <div className="card browser-live" role="status"><div className="connect"><i className={`dot ${waiting ? 'ask' : ''}`} /><span className="grow"><b>{waiting ? tr('Cubix needs your confirmation') : tr('Qwen4 is working')}</b><span className="hint">{status?.detail ?? plan?.find((x) => x.status === 'active')?.text ?? tr('Preparing …')}</span></span>{!!plan?.length && <span className="hint">{plan.filter((x) => x.status === 'done').length} / {plan.length}</span>}{waiting && <Button kind="primary" onClick={() => void act(openChat(p.chatId))}>{tr('Show')}</Button>}<Button kind="danger" icon={<Square size={15} />} onClick={() => void api('chat.stop', p.chatId)}>{tr('Stop')}</Button></div></div>}
    {p.engineError && <p className="error-box">{p.engineError}</p>}
    <div className="model-work">
      <div className="stack">
        {shown ? <Stage project={p.id} version={shown} before={before} part={part} onPart={setPart} /> : <div className="blank stage"><Box size={30} /><p>{p.running ? tr('The model appears here after the first build.') : tr('Nothing built yet')}</p></div>}
        {!p.running && <div className="card taskbox"><textarea rows={2} aria-label={tr('Next step')} value={more} onChange={(e) => setMore(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && e.ctrlKey) go() }} placeholder={part ? tr('What should change about "{name}"?', { name: part }) : tr('What should be changed?')} /><div className="row">{part && <span className="tag">{part}<IconButton label={tr('Whole model')} onClick={() => setPart('')}><X size={13} /></IconButton></span>}<span className="grow" /><Button kind="primary" icon={<Play size={15} />} disabled={!more.trim() && p.finished} onClick={go}>{more.trim() ? tr('Improve') : tr('Continue')}</Button></div></div>}
        {!!p.open.length && <div className="card"><b>{tr('Still not ideal')}</b><ul className="problems">{p.open.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
      </div>
      <div className="stack">
        {(d?.models.length ?? 0) > 1 && <select aria-label={tr('Model file')} value={model || p.main} onChange={(e) => { setModel(e.target.value); setPick(''); setOther('') }}>{d!.models.map((m) => <option key={m}>{m}</option>)}</select>}
        {shown && <dl className="card facts"><dt>{tr('Size')}</dt><dd>{[shown.size.width, shown.size.height, shown.size.depth].map(meters).join(' × ')}</dd><dt>{tr('Triangles')}</dt><dd>{count(shown.triangles)}</dd><dt>{tr('Geometry')}</dt><dd>{STATE[shown.state] ?? shown.state}</dd></dl>}
        <Segmented label={tr('Section')} value={tab} onChange={setTab} options={[{ value: 'versions', label: tr('Versions') }, { value: 'parts', label: tr('Parts') }, { value: 'checks', label: tr('Checks') }, { value: 'export', label: tr('Export') }, { value: 'tools', label: tr('Tools') }]} />
        {tab === 'tools' ? <Tools p={p} onRemove={() => setGone(true)} /> : !shown ? <p className="hint">{tr('Nothing built yet')}</p>
          : tab === 'versions' ? <ul className="rows card versions">{list.map((x) => <li key={x.id} className={x.id === shown.id ? 'on' : ''}><button type="button" className="bare grow" onClick={() => setPick(x.id)}><b>{tr('Version {n}', { n: x.number })}</b><span className="hint">{x.note || STATE[x.state]}</span><span className="hint">{tr('Triangles')}: {count(x.triangles)}{x.textured && `, ${tr('textured')}`}</span></button>{x.id !== shown.id && <Button onClick={() => setOther(other === x.id ? '' : x.id)}>{other === x.id ? tr('End comparison') : tr('Compare')}</Button>}{x.id !== list[0]!.id && <Button disabled={p.running} onClick={() => void act(api('models.restore', p.id, x.id)).then(() => { setPick(''); setOther('') })}>{tr('Use again')}</Button>}</li>)}</ul>
          : !v ? <p className="hint">{tr('Loading …')}</p> : tab === 'parts' ? <Parts p={p} version={shown.id} v={v} part={part} onPart={setPart} /> : tab === 'checks' ? <Checks v={v} /> : <Export p={p} version={shown} games={games} />}
      </div>
    </div>
    {gone && <Dialog title={tr('Delete 3D project?')} onClose={() => setGone(false)}><p>{tr('The chat and the textured versions are deleted. The project folder with the models and scripts stays.')}</p><div className="row end"><Button onClick={() => setGone(false)}>{tr('Cancel')}</Button><Button kind="danger" onClick={() => void act(api('models.remove', p.id).then(async () => { onBack(); await Promise.all([loadChats(''), loadProjects()]) }))}>{tr('Delete')}</Button></div></Dialog>}
  </div>
}

const SIDES: { value: Side; label: string }[] = [{ value: 'free', label: tr('Free view') }, { value: 'front', label: tr('Front') }, { value: 'right', label: tr('Right') }, { value: 'back', label: tr('Back') }, { value: 'left', label: tr('Left') }, { value: 'top', label: tr('Top') }]
function Stage({ project, version, before, part, onPart }: { project: string; version: ModelVersion; before: ModelVersion | undefined; part: string; onPart: (p: string) => void }): ReactNode {
  const [side, setSide] = useState<Side>('free'), [wire, setWire] = useState(false), [spin, setSpin] = useState(false), [plain, setPlain] = useState(false), [clips, setClips] = useState<string[]>([]), [clip, setClip] = useState(''), a = useRef<Viewer | null>(null), b = useRef<Viewer | null>(null)
  const both = (f: (v: Viewer) => void): void => { for (const r of [a, b]) if (r.current) f(r.current) }
  useEffect(() => both((v) => v.wireframe(wire)), [wire]); useEffect(() => both((v) => v.spin(spin)), [spin]); useEffect(() => a.current?.play(clip), [clip])
  useEffect(() => { setClip('') }, [version.id])
  const shared = { wire, spin, part, onPart }
  return <div className="stage-box">
    <div className={`stage ${before ? 'two' : ''}`}>
      {before && <Canvas {...shared} hold={b} project={project} version={before} textured={!plain} label={tr('Version {n}', { n: before.number })} onMove={(s) => a.current?.follow(s)} />}
      <Canvas {...shared} hold={a} project={project} version={version} textured={!plain} label={before ? tr('Version {n}', { n: version.number }) : ''} onMove={(s) => b.current?.follow(s)} onClips={setClips} />
    </div>
    <div className="row"><Segmented label={tr('View')} value={side} onChange={(s) => { setSide(s); both((v) => v.side(s)) }} options={SIDES} /><span className="grow" />
      {!!clips.length && <select aria-label={tr('Animation')} value={clip} onChange={(e) => setClip(e.target.value)}><option value="">{tr('No animation')}</option>{clips.map((c) => <option key={c}>{c}</option>)}</select>}
      {version.textured && <Button onClick={() => setPlain(!plain)}>{plain ? tr('With textures') : tr('Without textures')}</Button>}
      <button type="button" className={`icon ${wire ? 'on' : ''}`} aria-pressed={wire} title={tr('Wireframe')} aria-label={tr('Wireframe')} onClick={() => setWire(!wire)}><Grid3x3 size={17} /></button><button type="button" className={`icon ${spin ? 'on' : ''}`} aria-pressed={spin} title={tr('Rotate')} aria-label={tr('Rotate')} onClick={() => setSpin(!spin)}><RotateCw size={17} /></button></div>
  </div>
}
function Canvas({ hold, project, version, textured, label, wire, spin, part, onPart, onMove, onClips }: { hold: { current: Viewer | null }; project: string; version: ModelVersion; textured: boolean; label: string; wire: boolean; spin: boolean; part: string; onPart: (p: string) => void; onMove: (s: ViewState) => void; onClips?: (c: string[]) => void }): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null), [error, setError] = useState(''), [loading, setLoading] = useState(true), calls = useRef({ onPart, onMove, onClips }); calls.current = { onPart, onMove, onClips }
  useEffect(() => {
    let on = true, view: Viewer | null = null
    void import('./viewer.ts').then((m) => { if (!on || !canvas.current) return; try { view = new m.Viewer(canvas.current) } catch { setError(tr('This computer cannot show 3D graphics.')); setLoading(false); return } view.onPick = (x) => calls.current.onPart(x); view.onMove = (s) => calls.current.onMove(s); view.wireframe(wire); view.spin(spin); hold.current = view; setReady(true) })
    return () => { on = false; hold.current = null; view?.close() }
  }, [])
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!ready) return; let on = true; setLoading(true)
    void api('models.glb', project, version.id, textured).then((g) => (on ? hold.current?.show(g) : undefined)).then((r) => { if (on) { setError(''); if (r) calls.current.onClips?.(r.animations) } }, (e: Error) => { if (on) setError(e.message) }).finally(() => { if (on) setLoading(false) })
    return () => { on = false }
  }, [ready, project, version.id, textured, version.textured])
  useEffect(() => hold.current?.select(part), [part, ready, loading])
  return <div className="stage-view" data-loading={loading}><canvas ref={canvas} tabIndex={0} role="img" aria-label={tr('3D view. Drag to rotate, arrow keys rotate, plus and minus zoom.')} />{label && <span className="tag">{label}</span>}{loading && <span className="hint">{tr('Loading …')}</span>}{error && <p className="error-box">{error}</p>}</div>
}

function Parts({ p, version, v, part, onPart }: { p: ModelSummary; version: string; v: VersionDetail; part: string; onPart: (p: string) => void }): ReactNode {
  const [edit, setEdit] = useState<ModelPart | null>(null), ready = useReady('materials')
  return <div className="stack"><p className="hint">{tr('Click a part here or in the model to change only that part.')}</p><ul className="rows card model-parts">{v.parts.map((x) => <li key={x.name} className={x.name === part ? 'on' : ''}><button type="button" className="bare grow" onClick={() => onPart(x.name === part ? '' : x.name)}><b>{x.name}</b><span className="hint">{x.size.map(meters).join(' × ')}, {count(x.triangles)}{x.paint && `, ${x.paint.material}`}</span></button><Button disabled={!ready || p.running} onClick={() => setEdit(x)}>{tr('Texture')}</Button></li>)}</ul>{!ready && <p className="hint">{tr('Set up Material Maker to put textures on parts.')}</p>}{edit && <Texture p={p} version={version} part={edit} onClose={() => setEdit(null)} />}</div>
}
function Texture({ p, version, part, onClose }: { p: ModelSummary; version: string; part: ModelPart; onClose: () => void }): ReactNode {
  const [list, setList] = useState<MaterialInfo[] | null>(null), [material, setMaterial] = useState(''), [size, setSize] = useState(String(part.paint?.meters ?? 0.5)), [busy, setBusy] = useState(false)
  useEffect(() => { void act(api('materials.list')).then((l) => { if (l) { setList(l); setMaterial(l.find((m) => m.name === part.paint?.material)?.id ?? l[0]?.id ?? '') } }) }, [part.paint?.material])
  const go = (m: string): void => { setBusy(true); void act(api('models.paint', p.id, version, part.name, m, Number(size.replace(',', '.')) || 1).then(onClose)).finally(() => setBusy(false)) }
  return <Dialog title={tr('Texture for "{name}"', { name: part.name })} onClose={onClose}>{!list ? <p className="hint">{tr('Loading …')}</p> : !list.length ? <p>{tr('Create a material under "Textures and materials" first.')}</p> : <><label className="field"><span>{tr('Material')}</span><select value={material} onChange={(e) => setMaterial(e.target.value)}>{list.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label><label className="field"><span>{tr('Real size of the texture in meters')}</span><input inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} /></label></>}<div className="row end">{part.paint && <Button disabled={busy} onClick={() => go('')}>{tr('Remove texture')}</Button>}<Button kind="primary" disabled={busy || !material} onClick={() => go(material)}>{tr('Apply')}</Button></div></Dialog>
}
const CHECK_NAMES: Record<string, string> = { file: tr('File'), dimensions: tr('Dimensions'), normals: tr('Surface direction'), hierarchy: tr('Object structure'), compatibility: tr('Compatibility with game engines'), geometry: tr('Geometry'), contact: tr('Connected parts'), uv: tr('Texture coordinates'), materials: tr('Materials'), rig: tr('Skeleton'), animation: tr('Animation'), scale: tr('Size'), textures: tr('Textures'), topology: tr('Mesh structure') }
const LEVELS = { ok: <Check size={16} className="good" />, info: <Info size={16} />, warning: <TriangleAlert size={16} className="bad" />, error: <CircleAlert size={16} className="bad" />, na: <Info size={16} /> }
const Checks = ({ v }: { v: VersionDetail }): ReactNode => <div className="stack"><ul className="rows card">{v.findings.filter((f) => f.level !== 'na').map((f) => <li key={f.id}>{LEVELS[f.level]}<span className="grow">{CHECK_NAMES[f.id] ?? f.id.replace(/_/g, ' ')}<span className="hint">{f.text || tr('No problems')}</span></span></li>)}</ul>{v.picture && <figure className="card model-sheet"><figcaption>{tr('This is what Qwen4 saw')}</figcaption><img src={v.picture} alt={tr('Model from several sides')} /></figure>}</div>

function Export({ p, version, games }: { p: ModelSummary; version: ModelVersion; games: GameProject[] }): ReactNode {
  const [target, setTarget] = useState<ModelTarget>('glb'), [game, setGame] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState<ModelExport | null>(null)
  const go = (f: () => Promise<ModelExport>): void => { setBusy(true); setDone(null); void act(f()).then((r) => r && setDone(r)).finally(() => setBusy(false)) }
  return <div className="stack">
    <div className="card stack"><label className="field"><span>{tr('Format or game engine')}</span><select value={target} onChange={(e) => setTarget(e.target.value as ModelTarget)}>{Object.entries(MODEL_TARGETS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label><Button kind="primary" icon={<Download size={15} />} disabled={busy} onClick={() => go(() => api('models.export', p.id, version.id, target))}>{tr('Export')}</Button></div>
    <div className="card stack"><label className="field"><span>{tr('Game project')}</span><select value={game} onChange={(e) => setGame(e.target.value)}><option value="">{games.length ? tr('Choose a project') : tr('No project')}</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label><Button disabled={busy || !game} onClick={() => go(() => api('models.toGame', p.id, version.id, game))}>{tr('Copy to the project')}</Button></div>
    {done && <div className="card" role="status"><b>{tr('Exported')}</b><p className="hint path">{done.folder}</p><ul className="problems">{done.files.map((f) => <li key={f}>{fileName(f)}</li>)}</ul>{done.notes.map((n) => <p key={n} className="hint">{n}</p>)}</div>}
    <Button icon={<FolderOpen size={15} />} onClick={() => void act(api('models.open', p.id))}>{tr('Show folder')}</Button>
  </div>
}
function Tools({ p, onRemove }: { p: ModelSummary; onRemove: () => void }): ReactNode {
  const [list, setList] = useState<ModelTool[] | null>(null), load = (): void => { void act(api('models.tools', p.id)).then((l) => l && setList(l)) }
  useEffect(load, [p.id])
  return <div className="stack"><p className="hint">{tr('These tools of the engine are available to Qwen4. They only reach the folder of this project.')}</p>{!list ? <p className="hint">{tr('Connecting …')}</p> : <ul className="rows card">{list.map((t) => <li key={t.name}><span className="grow"><b>{t.name}</b><span className="hint">{t.description.slice(0, 180)}</span></span><input type="checkbox" role="switch" aria-label={t.name} checked={t.enabled} onChange={(e) => void act(api('models.toggle', t.name, e.target.checked)).then(load)} /></li>)}</ul>}<Button kind="danger" icon={<Trash2 size={15} />} onClick={onRemove}>{tr('Delete 3D project')}</Button></div>
}
