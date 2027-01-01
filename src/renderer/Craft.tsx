import { locale, tr } from './i18n.ts'
import { Check, ExternalLink, FileSearch, FolderOpen, Hammer, MessageSquare, Play, Plus, Search, ShieldCheck, Square, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { CRAFT_PHASES, type CraftDetail, type CraftIntent, type CraftPhase, type CraftSummary, type CraftTool } from '../shared/craft.ts'
import { act, api, loadChats, loadProjects, openChat, useReady, useStore } from './store.ts'
import { Button, Dialog, Field, Page, Segmented, Toggle } from './ui.tsx'
import { Md } from './Chat.tsx'

const PHASE: Record<CraftPhase, { label: string; hint: string; icon: ReactNode }> = {
  study: { label: tr('Study'), hint: tr('Examine the target and collect evidence'), icon: <FileSearch size={17} /> }, build: { label: tr('Build'), hint: tr('Qwen4 writes or changes the project'), icon: <Hammer size={17} /> },
  check: { label: tr('Check'), hint: tr('Cubix runs the result and compares it'), icon: <ShieldCheck size={17} /> }, ready: { label: tr('Ready'), hint: tr('Open, test and improve further'), icon: <Check size={17} /> }
}
const INTENT: Record<CraftIntent, string> = { analyze: tr('Analysis'), create: tr('New project'), improve: tr('Existing project') }
const EXAMPLES = [tr('Analyze this website and explain how it is built: https://'), tr('Examine this program and explain its functions'), tr('Develop a small browser game: catch falling stars, with score and levels'), tr('Improve my project: find errors and repair them')]

export function CraftView(): ReactNode {
  const info = useStore((s) => s.craft), [open, setOpen] = useState<string | null>(null), [fresh, setFresh] = useState(false), p = info?.projects.find((x) => x.id === open)
  if (!info) return null
  if (p) return <Project key={p.id} p={p} onBack={() => setOpen(null)} />
  return (
    <Page title="Cubix Craft Studio" lead={tr('Examine software, websites and games, and build your own projects from what you learn. Everything runs on this computer with Qwen4.')} actions={info.projects.length && !fresh ? <Button kind="primary" icon={<Plus size={16} />} onClick={() => setFresh(true)}>{tr('New task')}</Button> : undefined}>
      {!info.available && <p className="error-box">{tr('The Craft engine is missing. Install Cubix again.')}</p>}
      {(fresh || !info.projects.length) && <Start onDone={(id) => { setFresh(false); setOpen(id) }} />}
      {!!info.projects.length && <ul className="craft-list">{info.projects.map((x) => <li key={x.id}><button type="button" className="card" onClick={() => setOpen(x.id)}><span className="grow"><b>{x.name}</b><span className="hint">{INTENT[x.intent]}{x.target && `, ${x.target}`}</span></span><Steps p={x} small /><span className="hint">{new Date(x.updatedAt).toLocaleDateString(locale())}</span></button></li>)}</ul>}
    </Page>
  )
}

function Start({ onDone }: { onDone: (id: string) => void }): ReactNode {
  const [goal, setGoal] = useState(''), [target, setTarget] = useState(''), [deep, setDeep] = useState(false), [permitted, setPermitted] = useState(false), [intent, setIntent] = useState<CraftIntent | 'auto'>('auto'), [busy, setBusy] = useState(false), ready = useReady('chat')
  const found = target.trim() || /https?:\/\/[^\s"'<>]{4,}/i.exec(goal)?.[0] || '', local = !!found && !/^https?:/i.test(found)
  const pick = (w: 'file' | 'folder'): void => { void act(api('craft.pickTarget', w)).then((t) => { if (t) setTarget(t) }) }
  const go = (): void => { setBusy(true); void act(api('craft.create', { goal, target, intent, deep, permitted })).then(async (p) => { setBusy(false); if (p) { await Promise.all([loadChats(''), loadProjects()]); onDone(p.id) } }) }
  return (
    <div className="card craft-start">
      <Field label={tr('What should be examined or created?')}><textarea rows={4} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={tr('Describe it in your own words')} /></Field>
      <div className="chips">{EXAMPLES.map((e) => <button type="button" key={e} className="chip" onClick={() => setGoal(e)}>{e}</button>)}</div>
      <Field label={tr('Target (optional)')} hint={tr('Web address, program, game folder or source code')}><div className="row"><input className="grow" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="https://…" /><Button onClick={() => pick('file')}>{tr('Choose file')}</Button><Button onClick={() => pick('folder')}>{tr('Choose folder')}</Button></div></Field>
      {found && <label className="confirm"><input type="checkbox" checked={permitted} onChange={(e) => setPermitted(e.target.checked)} /><span>{tr('This belongs to me, or I am allowed to examine it. Cubix does not get around copy protection, sign-ins or anti-cheat.')}</span></label>}
      <Toggle label={tr('Deep mode')} checked={deep} onChange={setDeep} hint={deep ? tr('Cubix may read files, program code and technical structures of the target.') : local ? tr('Files and programs can only be examined in deep mode.') : tr('Clean room: Cubix only uses what every visitor can see.')} />
      <div className="row"><Segmented label={tr('Kind of task')} value={intent} onChange={setIntent} options={[{ value: 'auto', label: tr('Detect automatically') }, { value: 'analyze', label: tr('Examine') }, { value: 'create', label: tr('Create') }, { value: 'improve', label: tr('Improve') }]} /><span className="grow" /><Button kind="primary" icon={<Play size={15} />} disabled={busy || !ready || !goal.trim() || (!!found && !permitted) || (local && !deep)} onClick={go}>{busy ? tr('Starting …') : tr('Start')}</Button></div>
      {!ready && <p className="hint">{tr('Qwen4 is not installed yet')}</p>}
    </div>
  )
}

function Steps({ p, small }: { p: CraftSummary; small?: boolean }): ReactNode {
  const at = CRAFT_PHASES.indexOf(p.phase), steps = p.intent === 'analyze' ? CRAFT_PHASES.filter((x) => x === 'study' || x === 'ready') : CRAFT_PHASES
  return <ol className={`phases ${small ? 'small' : ''}`}>{steps.map((s) => { const i = CRAFT_PHASES.indexOf(s), state = i < at || (s === 'ready' && p.phase === 'ready') ? 'done' : i === at ? 'now' : ''; return <li key={s} className={state} aria-current={state === 'now' ? 'step' : undefined}><span className="mark">{state === 'done' ? <Check size={small ? 12 : 16} /> : PHASE[s].icon}</span>{!small && <span><b>{PHASE[s].label}</b><span className="hint">{PHASE[s].hint}</span></span>}</li> })}</ol>
}

type Tab = 'result' | 'tools' | 'evidence' | 'compare' | 'log' | 'project'
function Project({ p, onBack }: { p: CraftSummary; onBack: () => void }): ReactNode {
  const [d, setD] = useState<CraftDetail | null>(null), [expert, setExpert] = useState(false), [tab, setTab] = useState<Tab>('result'), [more, setMore] = useState(''), status = useStore((s) => s.status[p.chatId]), waiting = useStore((s) => s.approvals.filter((a) => a.chatId === p.chatId).length), last = p.checks.at(-1)
  useEffect(() => { void act(api('craft.detail', p.id)).then((x) => x && setD(x)) }, [p.id, p.updatedAt, p.running, tab])
  const go = (): void => { void act(api('craft.continue', p.id, more)).then(() => setMore('')) }
  const shown = expert ? tab : 'result'
  return (
    <Page title={p.name} lead={p.goal.slice(0, 240)} actions={<div className="row"><Button onClick={onBack}>{tr('All tasks')}</Button><Button icon={<MessageSquare size={15} />} onClick={() => void act(openChat(p.chatId))}>{tr('Open chat')}</Button></div>}>
      <Steps p={p} />
      {p.running ? <div className="card browser-live" role="status"><div className="connect"><i className={`dot ${waiting ? 'ask' : ''}`} /><span className="grow"><b>{waiting ? tr('Cubix needs your confirmation') : tr('Qwen4 is working')}</b><span className="hint">{status?.detail ?? d?.log[0]?.text.slice(0, 120)}</span></span>{!!waiting && <Button kind="primary" onClick={() => void act(openChat(p.chatId))}>{tr('Show')}</Button>}<Button kind="danger" icon={<Square size={15} />} onClick={() => void api('chat.stop', p.chatId)}>{tr('Stop')}</Button></div></div>
        : <div className="card taskbox"><textarea rows={2} aria-label={tr('Next step')} value={more} onChange={(e) => setMore(e.target.value)} placeholder={p.phase === 'ready' ? tr('What should be changed or examined further?') : tr('The work has stopped. Add a hint or simply continue.')} /><div className="row">{p.phase === 'ready' && d?.page && <Button kind="primary" icon={<ExternalLink size={15} />} onClick={() => void act(api('craft.open', p.id, 'result'))}>{tr('Open result')}</Button>}<Button icon={<FolderOpen size={15} />} onClick={() => void act(api('craft.open', p.id, 'folder'))}>{tr('Show folder')}</Button><span className="grow" /><Button icon={<Play size={15} />} disabled={p.phase === 'ready' && !more.trim()} onClick={go}>{tr('Continue')}</Button></div></div>}
      {p.engineError && <p className="error-box">{p.engineError}</p>}
      <div className="row craft-mode"><Segmented label={tr('View')} value={expert ? 'x' : 's'} onChange={(v) => setExpert(v === 'x')} options={[{ value: 's', label: tr('Simple') }, { value: 'x', label: tr('Advanced') }]} /><span className="tag">{p.deep ? tr('Deep mode') : tr('Clean room')}</span></div>
      {expert && <Segmented label={tr('Section')} value={tab} onChange={setTab} options={[{ value: 'result', label: tr('Results') }, { value: 'tools', label: tr('Tools') }, { value: 'evidence', label: tr('Evidence') }, { value: 'compare', label: tr('Comparison') }, { value: 'log', label: tr('Log') }, { value: 'project', label: tr('Project') }]} />}
      {!d ? null : shown === 'tools' ? <Tools p={p} /> : shown === 'evidence' ? <Evidence d={d} /> : shown === 'compare' ? <Compare p={p} d={d} /> : shown === 'log' ? <Log d={d} /> : shown === 'project' ? <Settings p={p} d={d} onGone={onBack} /> : <div className="stack">
        {last && <CheckCard k={last} />}
        {d.study ? <article className="card prose"><Md text={d.study} /></article> : <div className="blank"><FileSearch size={28} /><p>{tr('The report appears here as soon as the study is finished.')}</p></div>}
      </div>}
    </Page>
  )
}
const CheckCard = ({ k }: { k: CraftSummary['checks'][number] }): ReactNode => <div className="card"><div className="connect"><span className="grow"><b>{k.ok ? tr('Check passed') : tr('Check found problems')}</b><span className="hint">{new Date(k.at).toLocaleString(locale())}{k.likeness !== null && `, ${tr('{n} % like the original', { n: k.likeness })}`}</span></span></div><ul className="rows">{k.results.map((r, i) => <li key={i}>{r.ok ? <Check size={16} className="good" /> : <X size={16} className="bad" />}<span className="grow">{r.text}<span className="hint">{r.evidence}</span></span></li>)}</ul>{!!k.problems.length && <ul className="problems">{k.problems.map((x, i) => <li key={i}>{x}</li>)}</ul>}</div>

const GROUPS: Record<string, string> = { core: tr('Basics'), native: tr('Programs'), web: tr('Websites and JavaScript'), managed: '.NET, Java, Android', game: tr('Games'), formats: tr('File formats') }
function Tools({ p }: { p: CraftSummary }): ReactNode {
  const [list, setList] = useState<CraftTool[] | null>(null), [q, setQ] = useState(''), [run, setRun] = useState<CraftTool | null>(null)
  const load = (): void => { void act(api('craft.tools', p.id)).then((l) => l && setList(l)) }; useEffect(load, [p.id, p.deep])
  const groups = useMemo(() => { const m = new Map<string, CraftTool[]>(); for (const t of list ?? []) if (!q || `${t.name} ${t.description}`.toLowerCase().includes(q.toLowerCase())) m.set(t.group, [...(m.get(t.group) ?? []), t]); return [...m] }, [list, q])
  if (!list) return <p className="hint">{tr('Connecting …')}</p>
  return <div className="stack"><p className="hint">{tr('{n} tools of the Craft engine are available in this mode. Programs, devices and cloud services are never controlled.', { n: list.length })}</p><div className="row"><Search size={16} /><input className="grow" aria-label={tr('Search tools')} placeholder={tr('Search tools')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
    {groups.map(([g, ts]) => <details key={g} className="card" open={!!q}><summary><b>{GROUPS[g]}</b> <span className="hint">{ts.length}</span></summary><ul className="rows">{ts.map((t) => <li key={t.name}><span className="grow"><b>{t.name}</b><span className="hint">{t.description.slice(0, 220)}</span></span><Button disabled={!t.enabled || p.running} onClick={() => setRun(t)}>{tr('Run')}</Button><input type="checkbox" role="switch" aria-label={t.name} checked={t.enabled} onChange={(e) => void act(api('craft.toggle', t.name, e.target.checked)).then(load)} /></li>)}</ul></details>)}
    {run && <RunTool p={p} t={run} onClose={() => setRun(null)} />}</div>
}
function RunTool({ p, t, onClose }: { p: CraftSummary; t: CraftTool; onClose: () => void }): ReactNode {
  const [args, setArgs] = useState(() => JSON.stringify(/_(triage|explain|list|show|import)$/.test(t.name) && p.target ? { path: p.target } : {}, null, 2)), [out, setOut] = useState(''), [busy, setBusy] = useState(false)
  const go = (): void => { let a: Record<string, unknown>; try { a = JSON.parse(args) as Record<string, unknown> } catch { setOut(tr('The parameters are not valid JSON.')); return } setBusy(true); api('craft.use', p.id, t.name, a).then(setOut, (e: Error) => setOut(e.message)).finally(() => setBusy(false)) }
  return <Dialog title={t.name} wide onClose={onClose}><p className="hint">{t.description}</p><Field label={tr('Parameters (JSON)')}><textarea rows={5} className="code" value={args} onChange={(e) => setArgs(e.target.value)} /></Field><div className="row end"><Button kind="primary" disabled={busy} onClick={go}>{busy ? tr('Running …') : tr('Run')}</Button></div>{out && <pre className="output">{out}</pre>}</Dialog>
}
function Evidence({ d }: { d: CraftDetail }): ReactNode {
  const [q, setQ] = useState(''), LEVEL: Record<string, string> = { observed: tr('observed'), derived: tr('derived'), inferred: tr('inferred') }
  if (!d.evidence.length) return <p className="hint">{tr('No evidence has been collected yet.')}</p>
  return <div className="stack"><input aria-label={tr('Search evidence')} placeholder={tr('Search evidence')} value={q} onChange={(e) => setQ(e.target.value)} /><ul className="rows card">{d.evidence.filter((e) => !q || JSON.stringify(e).toLowerCase().includes(q.toLowerCase())).slice(0, 200).map((e) => <li key={e.id}><span className="grow"><b>{e.summary || e.operation}</b><span className="hint">{[e.operation, e.location || e.subject, e.id.slice(0, 15)].filter(Boolean).join(', ')}</span>{!!e.limitations.length && <details><summary className="hint">{tr('Limits')}</summary><span className="hint">{e.limitations.join(' ')}</span></details>}</span><span className="state">{LEVEL[e.confidence] ?? e.confidence}</span></li>)}</ul></div>
}
function Compare({ p, d }: { p: CraftSummary; d: CraftDetail }): ReactNode {
  const S = { added: tr('new'), changed: tr('changed'), removed: tr('removed') }
  return <div className="stack">{!!d.images.length && <div className="pair">{d.images.map((i) => <figure key={i.label} className="card"><figcaption>{i.label}</figcaption><img src={i.url} alt={i.label} /></figure>)}</div>}{p.checks.length > 1 && <ul className="rows card">{p.checks.map((k, i) => <li key={k.at}><span className="grow">{tr('Round {n}', { n: i + 1 })}<span className="hint">{k.problems.length ? k.problems[0]!.slice(0, 160) : tr('Check passed')}</span></span>{k.likeness !== null && <span>{k.likeness} %</span>}</li>)}</ul>}{d.files.length ? <ul className="rows card">{d.files.map((f) => <li key={f.path}><span className="grow">{f.path}</span><span className="state">{S[f.state]}</span></li>)}</ul> : !d.images.length && <p className="hint">{tr('There is nothing to compare yet.')}</p>}</div>
}
const Log = ({ d }: { d: CraftDetail }): ReactNode => <ul className="rows card">{d.log.map((l, i) => <li key={i}><span className="hint time">{new Date(l.at).toLocaleTimeString(locale())}</span><span className="grow path">{l.kind === 'phase' ? <b>{PHASE[l.text as CraftPhase]?.label ?? (l.text === 'deep' ? tr('Deep mode') : tr('Clean room'))}</b> : l.text}</span>{l.ms !== undefined && <span className="hint">{l.ms} ms</span>}{!l.ok && <span className="state error">{tr('Failed')}</span>}</li>)}</ul>
function Settings({ p, d, onGone }: { p: CraftSummary; d: CraftDetail; onGone: () => void }): ReactNode {
  const [ask, setAsk] = useState<'deep' | 'remove' | null>(null)
  return <div className="stack"><dl className="card facts"><dt>{tr('Kind of task')}</dt><dd>{INTENT[p.intent]}</dd><dt>{tr('Target')}</dt><dd>{p.target || '-'}</dd><dt>{tr('Project folder')}</dt><dd>{p.folder}</dd><dt>{tr('Evidence')}</dt><dd>{d.evidence.length}</dd><dt>{tr('Craft engine')}</dt><dd>{p.engine === 'connected' ? tr('Connected') : tr('Disconnected')}</dd></dl>
    <div className="card"><Toggle label={tr('Deep mode')} checked={p.deep} onChange={(on) => (on ? setAsk('deep') : void act(api('craft.setDeep', p.id, false)))} hint={tr('Cubix may read files, program code and technical structures of the target.')} /></div>
    <div className="row">{p.intent === 'improve' && <Button icon={<FolderOpen size={15} />} onClick={() => void act(api('craft.open', p.id, 'backup'))}>{tr('Show backup')}</Button>}<Button kind="danger" icon={<Trash2 size={15} />} onClick={() => setAsk('remove')}>{tr('Delete investigation')}</Button></div>
    {ask && <Dialog title={ask === 'deep' ? tr('Turn on deep mode?') : tr('Delete investigation?')} onClose={() => setAsk(null)}><p>{ask === 'deep' ? tr('Only do this for software that belongs to you or that you are allowed to examine.') : tr('Evidence, log and chat are deleted. The project folder stays.')}</p><div className="row end"><Button onClick={() => setAsk(null)}>{tr('Cancel')}</Button><Button kind={ask === 'deep' ? 'primary' : 'danger'} onClick={() => { const w = ask; setAsk(null); void act(w === 'deep' ? api('craft.setDeep', p.id, true) : api('craft.remove', p.id).then(async () => { onGone(); await Promise.all([loadChats(''), loadProjects()]) })) }}>{ask === 'deep' ? tr('Turn on') : tr('Delete')}</Button></div></Dialog>}</div>
}
