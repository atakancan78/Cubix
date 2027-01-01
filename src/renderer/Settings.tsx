import { tr } from './i18n.ts'
import { FolderOpen, Heart, Trash2 } from 'lucide-react'
import { DONATE_URL } from '../shared/donate.ts'
import { useEffect, useState, type ReactNode } from 'react'
import type { Feature } from '../shared/catalog.ts'
import { LANGUAGES } from '../shared/i18n.ts'
import type { Memory, SetupInfo } from '../shared/types.ts'
import { act, api, gb, loadChats, loadProjects, loadSetup, saveSettings, set, toast, useStore } from './store.ts'
import { Bar, Button, Dialog, Field, IconButton, Logo, Page, Segmented, Toggle } from './ui.tsx'

export const FEATURE_TEXT: Record<Feature, [string, string]> = {
  chat: ['Qwen4', tr('Chat, agent and image understanding')], stt: [tr('Speech recognition'), tr('Dictation and transcription of recordings')], tts: [tr('Text to speech'), tr('Read answers aloud in 31 languages')],
  image: [tr('Images'), tr('Create and edit')], music: [tr('Music'), tr('Songs with or without vocals')], video: [tr('Videos'), tr('Short clips from text or an image')], media: [tr('Media'), ''],
  materials: [tr('Material Maker'), tr('Procedural textures and PBR materials for games')], graph: [tr('Project analysis'), tr('Knowledge graphs of your code with Graphify')]
}
const phase = { download: tr('Downloading'), verify: tr('Verifying'), extract: tr('Unpacking'), done: tr('Done') }
export function FeatureProgressRow({ f }: { f: Feature }): ReactNode {
  const p = useStore((s) => s.progress[f])
  if (!p) return null
  if (p.error) return <pre className="err">{p.error}</pre>
  const rest = p.speed > 0 ? (p.total - p.received) / p.speed : 0
  return <div className="progress"><Bar value={p.received / p.total} label={FEATURE_TEXT[f][0]} /><span>{phase[p.phase]}: {tr('{a} of {b}', { a: gb(p.received), b: gb(p.total) })}{p.phase === 'download' && p.speed > 0 && `, ${gb(p.speed)}/s, ${rest > 90 ? tr('{n} min left', { n: Math.ceil(rest / 60) }) : tr('{n} s left', { n: Math.ceil(rest) })}`}</span></div>
}
const missingOf = (s: SetupInfo, f: Feature): number => s.features.find((x) => x.feature === f)?.components.reduce((n, c) => n + c.missing, 0) ?? 0

export function Setup({ onLater }: { onLater: () => void }): ReactNode {
  const setup = useStore((s) => s.setup)!, engine = useStore((s) => s.engine), progress = useStore((s) => s.progress)
  const [pick, setPick] = useState<Feature[]>(['chat', 'stt', 'tts', 'image'])
  const running = setup.running.length > 0 || Object.values(progress).some((p) => p && !p.error)
  const todo = pick.filter((f) => !setup.features.find((x) => x.feature === f)?.ready), size = todo.reduce((n, f) => n + missingOf(setup, f), 0)
  const chatReady = setup.features.find((f) => f.feature === 'chat')?.ready, gpu = setup.hardware.gpus[0], tight = size * 1.1 > setup.freeBytes
  const install = async (): Promise<void> => { await act(api('setup.install', todo)); setTimeout(() => void loadSetup(), 300) }
  return (
    <main className="setup"><div className="setup-box">
      <Logo size={72} /><h1>{chatReady ? tr('Qwen4 is ready') : tr('Cubix sets up your local AI')}</h1>
      <p>{tr('The models are downloaded once and then run on this computer without the internet.')}</p>
      <p className="hint">{setup.hardware.cpu}, {Math.round(setup.hardware.ramGB)} GB RAM{gpu && `, ${gpu.name}${gpu.vramGB >= 1 ? ` (${Math.round(gpu.vramGB)} GB)` : ''}`}. {tr('Cubix picked model versions that fit.')}</p>
      {setup.warnings.map((w) => <div className="notice" key={w}>{w}</div>)}
      <ul className="rows">{setup.features.map(({ feature: f, ready }) => <li key={f} className="feature"><label><input type="checkbox" disabled={f === 'chat' || ready || running} checked={ready || f === 'chat' || pick.includes(f)} onChange={(e) => setPick((x) => (e.target.checked ? [...x, f] : x.filter((y) => y !== f)))} /><span className="grow"><b>{FEATURE_TEXT[f][0]}</b><span className="hint">{FEATURE_TEXT[f][1]}</span></span><span className="size">{ready ? tr('Installed') : gb(missingOf(setup, f))}</span></label><FeatureProgressRow f={f} /></li>)}</ul>
      <div className="location"><span><b>{tr('Storage location')}</b><span className="hint">{setup.dataDir}, {tr('{n} free', { n: gb(setup.freeBytes) })}</span></span><Button disabled={running} onClick={() => void act(api('setup.chooseDir')).then((s) => s && set({ setup: s }))}>{tr('Change')}</Button></div>
      {tight && !running && <div className="notice bad">{tr('There is not enough space on this drive. Choose another location or fewer features.')}</div>}
      {engine.state === 'error' && <pre className="err">{engine.error}</pre>}
      <div className="row center">
        {running ? <Button onClick={() => void api('setup.cancel')}>{tr('Stop')}</Button> : todo.length ? <Button kind="primary" disabled={tight} onClick={() => void install()}>{tr('Download and set up {n}', { n: gb(size) })}</Button> : null}
        {(chatReady || !running) && <Button kind={chatReady && !todo.length ? 'primary' : 'ghost'} onClick={onLater}>{chatReady ? tr('Start Cubix') : tr('Set up later')}</Button>}
      </div>
      {running && <p className="hint">{tr('You can close Cubix at any time. The download resumes next time.')}</p>}
    </div></main>
  )
}

type Tab = 'general' | 'models' | 'memory' | 'privacy' | 'about'
export function SettingsView(): ReactNode {
  const s = useStore((x) => x.settings), setup = useStore((x) => x.setup), engine = useStore((x) => x.engine), update = useStore((x) => x.update), version = useStore((x) => x.version), progress = useStore((x) => x.progress)
  const [tab, setTab] = useState<Tab>('general'), [mem, setMem] = useState<Memory[]>([]), [note, setNote] = useState(''), [ins, setIns] = useState(s.instructions), [checking, setChecking] = useState<Feature | null>(null), [drop, setDrop] = useState<Feature | null>(null)
  const loadMem = (): void => { void api('memory.list').then(setMem) }
  useEffect(() => { loadMem(); void loadSetup() }, [tab])
  const verify = async (f: Feature): Promise<void> => { setChecking(f); const bad = await act(api('setup.verify', f)); setChecking(null); await loadSetup(); if (bad) toast(bad.length ? `${tr('Damaged or incomplete:')}\n${bad.join('\n')}\n${tr('Install the feature again to repair it.')}` : tr('All files are intact.'), bad.length > 0) }
  return (
    <Page title={tr('Settings')}>
      <Segmented label={tr('Section')} value={tab} onChange={setTab} options={[{ value: 'general', label: tr('General') }, { value: 'models', label: tr('Models') }, { value: 'memory', label: tr('Memory') }, { value: 'privacy', label: tr('Privacy') }, { value: 'about', label: tr('About') }]} />
      {tab === 'general' && <div className="stack narrow">
        <Field label={tr('Language')}><select value={s.language} onChange={(e) => void saveSettings({ language: e.target.value })}><option value="system">{tr('Match Windows')}</option>{Object.entries(LANGUAGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <div className="field"><span className="field-label">{tr('Appearance')}</span><Segmented label={tr('Appearance')} value={s.theme} onChange={(theme) => void saveSettings({ theme })} options={[{ value: 'system', label: tr('Match Windows') }, { value: 'light', label: tr('Light') }, { value: 'dark', label: tr('Dark') }]} /></div>
        <Field label={tr('Custom instructions')} hint={tr('Applies to every chat, such as tone or background about you.')}><textarea rows={5} value={ins} onChange={(e) => setIns(e.target.value)} onBlur={() => { if (ins !== s.instructions) void saveSettings({ instructions: ins }) }} /></Field>
        <Toggle label={tr('Change files in the working folder without asking')} hint={tr('Commands, deletions and access outside the folder always ask first.')} checked={s.autoApproveWrites} onChange={(autoApproveWrites) => void saveSettings({ autoApproveWrites })} />
      </div>}
      {tab === 'models' && setup && <div className="stack">
        <div className="card"><div className="row"><span className="grow"><b>{engine.model || 'Qwen4-35B-A3B'}</b><span className="hint">{engine.state === 'ready' ? tr('Loaded, {backend}, {n}K tokens of context', { backend: engine.backend, n: Math.round(engine.contextTokens / 1024) }) : engine.state === 'starting' ? tr('Loading Qwen4') : engine.state === 'error' ? tr('Failed to start') : tr('Not loaded')}</span></span>{engine.state === 'ready' ? <Button onClick={() => void act(api('engine.stop'))}>{tr('Unload')}</Button> : <Button disabled={engine.state === 'starting' || !setup.features[0]?.ready} onClick={() => void act(api('engine.start'))}>{tr('Load')}</Button>}</div>{engine.error && <pre className="err">{engine.error}</pre>}
          <div className="two"><Field label={tr('Context size')} hint={tr('More context needs more video memory.')}><select value={s.contextTokens} onChange={(e) => void saveSettings({ contextTokens: Number(e.target.value) })}><option value={0}>{tr('Automatic')}</option>{[16, 32, 64, 128, 256].map((k) => <option key={k} value={k * 1024}>{k}K</option>)}</select></Field><Field label={tr('Unload when idle')}><select value={s.autoUnloadMinutes} onChange={(e) => void saveSettings({ autoUnloadMinutes: Number(e.target.value) })}><option value={5}>{tr('After 5 minutes')}</option><option value={15}>{tr('After 15 minutes')}</option><option value={60}>{tr('After 1 hour')}</option><option value={0}>{tr('Never')}</option></select></Field></div></div>
        <ul className="rows card">{setup.features.map(({ feature: f, ready, components }) => <li key={f} className="feature"><div className="row"><span className="grow"><b>{FEATURE_TEXT[f][0]}</b><span className="hint">{components.map((c) => `${c.component.name} (${c.component.license})`).join(', ')}</span></span>
          {progress[f] && !progress[f]?.error ? <Button onClick={() => void api('setup.cancel')}>{tr('Stop')}</Button> : ready ? <><Button disabled={checking !== null} onClick={() => void verify(f)}>{checking === f ? tr('Verifying') : tr('Verify')}</Button><IconButton label={tr('Remove {name}', { name: FEATURE_TEXT[f][0] })} onClick={() => setDrop(f)}><Trash2 size={16} /></IconButton></> : <Button kind="primary" onClick={() => void act(api('setup.install', [f]))}>{tr('Download {n}', { n: gb(missingOf(setup, f)) })}</Button>}</div><FeatureProgressRow f={f} /></li>)}</ul>
        <div className="location card"><span><b>{tr('Storage location')}</b><span className="hint">{setup.dataDir}, {tr('{n} free', { n: gb(setup.freeBytes) })}. {tr('Existing files are not moved when you change this.')}</span></span><Button onClick={() => void act(api('setup.chooseDir')).then((x) => x && set({ setup: x }))}>{tr('Change')}</Button></div>
      </div>}
      {tab === 'memory' && <div className="stack narrow">
        <Toggle label={tr('Use memory')} hint={tr('Remembered facts are used in every chat. Cubix asks before saving anything.')} checked={s.memoryEnabled} onChange={(memoryEnabled) => void saveSettings({ memoryEnabled })} />
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (note.trim()) void act(api('memory.add', note.trim())).then(() => { setNote(''); loadMem() }) }}><input className="grow" aria-label={tr('New fact')} placeholder={tr('Something Cubix should remember')} value={note} onChange={(e) => setNote(e.target.value)} /><Button type="submit" kind="primary" disabled={!note.trim()}>{tr('Remember')}</Button></form>
        {mem.length ? <ul className="rows card">{mem.map((m) => <li key={m.id}><span className="grow">{m.text}</span><IconButton label={tr('Forget')} onClick={() => void act(api('memory.remove', m.id)).then(loadMem)}><Trash2 size={15} /></IconButton></li>)}</ul> : <p className="empty-note">{tr('Nothing remembered yet.')}</p>}
      </div>}
      {tab === 'privacy' && <div className="stack narrow">
        <div className="card prose"><h3>{tr('What stays local')}</h3><p>{tr('Chats, documents, images and recordings are processed and stored only on this computer. Cubix sends no usage data.')}</p><h3>{tr('When Cubix goes online')}</h3><ul><li>{tr('To download models from Hugging Face and GitHub.')}</li><li>{tr('When you agree to fetch a web page. These requests are labeled "Internet".')}</li><li>{tr('For MCP servers you add with a web address. Local MCP programs can open connections of their own.')}</li><li>{tr('To look for updates on GitHub, if you turn that on.')}</li></ul><p>{tr('Chat history is not additionally encrypted. Anyone using your Windows account can read it. MCP credentials are protected with Windows encryption.')}</p></div>
        <div className="row"><Button icon={<FolderOpen size={16} />} onClick={() => void api('data.open')}>{tr('Open data folder')}</Button><Button kind="danger" icon={<Trash2 size={16} />} onClick={() => void act(api('data.wipe')).then((d) => { if (d) { set({ chatId: null, messages: {}, projectFilter: null }); void loadChats(''); void loadProjects(); toast(tr('All content was deleted')) } })}>{tr('Delete all content')}</Button></div>
      </div>}
      {tab === 'about' && <div className="stack narrow">
        <div className="card row"><Logo size={44} /><span className="grow"><b>Cubix {version}</b><span className="hint">{update.state === 'unconfigured' ? tr('This build has no update source.') : update.state === 'available' || update.state === 'downloading' ? tr('Downloading version {v}', { v: update.version ?? '' }) : update.state === 'ready' ? tr('Version {v} is ready', { v: update.version ?? '' }) : update.state === 'checking' ? tr('Checking for updates') : update.state === 'error' ? tr('Update check failed: {e}', { e: update.error ?? '' }) : tr('No newer version found')}</span></span>{update.state === 'ready' ? <Button kind="primary" onClick={() => void api('update.install')}>{tr('Restart')}</Button> : update.state !== 'unconfigured' && <Button onClick={() => void act(api('update.check'))}>{tr('Check for updates')}</Button>}</div>
        {update.state !== 'unconfigured' && <Toggle label={tr('Check for updates at startup')} checked={s.checkUpdates} onChange={(checkUpdates) => void saveSettings({ checkUpdates })} />}
        <div className="card prose"><h3>{tr('Support Cubix')}</h3><p>{tr('Support the developer so that Cubix can keep improving and growing. Thank you for your support!')}</p><div className="row"><Button icon={<Heart size={15} className="heart" />} title={tr('Opens PayPal in your browser')} onClick={() => void act(api('link.open', DONATE_URL))}>{tr('Support Cubix')}</Button><span className="hint">{tr('Opens PayPal in your browser')}</span></div><Toggle label={tr('Show the donation reminder every 10 minutes of use')} checked={s.donateReminder} onChange={(donateReminder) => void saveSettings({ donateReminder })} /></div>
        <div className="card prose"><h3>{tr('Technology')}</h3><p>{tr('Qwen4 by Alibaba (Apache 2.0), llama.cpp, stable-diffusion.cpp, whisper.cpp, acestep.cpp and Electron (MIT), sherpa-onnx (Apache 2.0), FFmpeg (LGPL). Cubix is an independent project and is not affiliated with these vendors.')}</p></div>
      </div>}
      {drop && <Dialog title={tr('Remove {name}?', { name: FEATURE_TEXT[drop][0] })} onClose={() => setDrop(null)}><p>{tr('The downloaded files will be deleted. You can download them again later. Your chats and created media are kept.')}</p><div className="row end"><Button onClick={() => setDrop(null)}>{tr('Cancel')}</Button><Button kind="danger" onClick={() => { const f = drop; setDrop(null); void act(api('setup.remove', f)).then((x) => x && set({ setup: x })) }}>{tr('Delete files')}</Button></div></Dialog>}
    </Page>
  )
}
