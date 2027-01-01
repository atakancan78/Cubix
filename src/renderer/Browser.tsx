import { locale, tr } from './i18n.ts'
import { Check, Copy, ExternalLink, FolderOpen, Globe, Pause, Play, Plus, Square, Trash2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { BrowserInfo, BrowserProfile, BrowserState, SitePolicy } from '../shared/browser.ts'
import { act, api, openChat, toast, useStore } from './store.ts'
import { Button, Dialog, Field, IconButton, Page, Segmented, Toggle } from './ui.tsx'

const TITLE = { chrome: 'Google Chrome', edge: 'Microsoft Edge', firefox: 'Mozilla Firefox' }
type Tab = 'browsers' | 'history' | 'profiles' | 'sites'

export function BrowserView(): ReactNode {
  const info = useStore((s) => s.browser), [tab, setTab] = useState<Tab>('browsers')
  useEffect(() => { void act(api('browser.refresh')) }, [])
  if (!info) return null
  return (
    <Page title="Cubix Browser Agent" lead={tr('Qwen4 works in your own browser: it reads pages, fills in forms and clicks for you. Just say in a chat what should be done.')} actions={<Toggle label={tr('Allow browser control')} checked={info.enabled} onChange={(on) => void act(api('browser.enable', on))} />}>
      {!!info.active.length && <div className="card browser-live" role="status">
        {info.active.map((a) => <div className="connect" key={a.chatId}><i className={`dot ${info.paused ? 'ask' : ''}`} /><span className="grow"><b>{info.paused ? tr('Paused') : a.action}</b><span className="hint">{a.chat}, {TITLE[a.browser]}</span></span><Button onClick={() => void act(openChat(a.chatId))}>{tr('Open chat')}</Button></div>)}
        <div className="row"><Button icon={info.paused ? <Play size={15} /> : <Pause size={15} />} onClick={() => void act(api('browser.pause', !info.paused))}>{info.paused ? tr('Continue') : tr('Pause')}</Button><Button kind="danger" icon={<Square size={15} />} onClick={() => void act(api('browser.stop'))}>{tr('Stop')}</Button></div>
      </div>}
      <Segmented label={tr('Section')} value={tab} onChange={setTab} options={[{ value: 'browsers', label: tr('Browsers') }, { value: 'history', label: tr('History') }, { value: 'profiles', label: tr('My details') }, { value: 'sites', label: tr('Website permissions') }]} />
      {tab === 'browsers' ? <Browsers info={info} /> : tab === 'history' ? <History info={info} /> : tab === 'profiles' ? <Profiles /> : <Sites info={info} />}
    </Page>
  )
}

function Browsers({ info }: { info: BrowserInfo }): ReactNode {
  const [setup, setSetup] = useState<BrowserState['name'] | null>(null), target = info.browsers.find((b) => b.name === setup)
  if (!info.enabled) return <div className="blank"><Globe size={28} /><p>{tr('Browser control is turned off. Cubix cannot see any browser.')}</p><Button kind="primary" onClick={() => void act(api('browser.enable', true))}>{tr('Turn on')}</Button></div>
  return (
    <div className="stack">
      {info.browsers.map((b) => <div className="card" key={b.name}>
        <div className="connect"><Globe size={20} /><span className="grow"><b>{TITLE[b.name]}</b><span className="hint">{b.installed ? b.version : tr('Not installed')}{b.connected && `, ${tr('extension {n}', { n: b.extensionVersion })}`}</span></span>
          <span className={`state ${b.connected ? 'connected' : 'off'}`}>{b.connected ? tr('Connected') : tr('Disconnected')}</span>
          {b.connected ? <><Button onClick={() => void act(api('browser.test', b.name)).then((ms) => ms !== undefined && toast(tr('The connection works ({n} ms).', { n: ms })))}>{tr('Test')}</Button><Button onClick={() => void act(api('browser.connect', b.name, false))}>{tr('Disconnect')}</Button></>
            : b.off ? <Button kind="primary" onClick={() => void act(api('browser.connect', b.name, true))}>{tr('Connect')}</Button>
              : b.installed && <Button kind="primary" onClick={() => setSetup(b.name)}>{tr('Set up')}</Button>}
        </div>
        {b.connected && (b.tabs.length ? <ul className="rows">{b.tabs.slice(0, 40).map((t) => <li key={t.id}><span className="grow"><b>{t.title || t.url}</b><span className="hint">{t.url.slice(0, 140)}</span></span>{t.active && <span className="hint">{tr('in front')}</span>}</li>)}</ul> : <p className="hint">{tr('No web pages are open.')}</p>)}
      </div>)}
      {target && <SetupDialog b={target} onClose={() => setSetup(null)} />}
    </div>
  )
}

function SetupDialog({ b, onClose }: { b: BrowserState; onClose: () => void }): ReactNode {
  const fox = b.name === 'firefox', copy = (t: string): void => void navigator.clipboard.writeText(t).then(() => toast(tr('Copied')))
  const Line = ({ value }: { value: string }): ReactNode => <div className="row"><code className="grow path">{value}</code><IconButton label={tr('Copy')} onClick={() => copy(value)}><Copy size={15} /></IconButton></div>
  return (
    <Dialog title={tr('Set up {name}', { name: TITLE[b.name] })} onClose={onClose}>
      {b.connected ? <><p className="ok-line"><Check size={18} /> {tr('Connected. You can now ask Cubix in any chat to do something in this browser.')}</p><div className="row end"><Button kind="primary" onClick={onClose}>{tr('Done')}</Button></div></> : b.store ? <>
        <p>{tr('Install the extension from the official store. Cubix connects by itself afterwards.')}</p><Button kind="primary" icon={<ExternalLink size={15} />} onClick={() => void act(api('browser.openStore', b.name))}>{tr('Open the store')}</Button></> : <>
        <p className="hint">{fox ? tr('The extension is not yet in the Firefox store. Until Mozilla has signed it, Firefox only loads it until it is closed.') : tr('The extension is not yet in the official store. Until then you add it once by hand with the developer mode of the browser.')}</p>
        <ol className="steps">
          <li><b>{tr('Open this address in {name}', { name: TITLE[b.name] })}</b><Line value={b.page} /></li>
          <li><b>{fox ? tr('Choose “Load Temporary Add-on”') : tr('Turn on “Developer mode”')}</b></li>
          <li><b>{fox ? tr('Select the file manifest.json in this folder') : tr('Choose “Load unpacked” and select this folder')}</b><Line value={b.folder} /><Button icon={<FolderOpen size={15} />} onClick={() => void act(api('browser.openFolder', b.name))}>{tr('Show folder')}</Button></li>
        </ol>
        <p className="wait-line" role="status"><i className="dot" /> {tr('Waiting for the extension. This window changes as soon as it connects.')}</p></>}
    </Dialog>
  )
}

function History({ info }: { info: BrowserInfo }): ReactNode {
  const [all, setAll] = useState<Set<string>>(new Set())
  const groups: { id: string; title: string; rows: BrowserInfo['log'] }[] = []
  for (const l of info.log) { const g = groups.find((x) => x.id === l.chatId); if (g) g.rows.push(l); else groups.push({ id: l.chatId, title: l.chat || tr('Deleted chat'), rows: [l] }) }
  if (!groups.length) return <div className="blank"><Globe size={28} /><p>{tr('Every step Cubix takes in the browser is listed here.')}</p></div>
  return (
    <div className="stack">
      {groups.map((g) => <div className="card" key={g.id}><div className="connect"><span className="grow"><b>{g.title}</b><span className="hint">{new Date(g.rows[0]!.at).toLocaleString(locale())}</span></span>{g.rows[0]!.chat && <Button onClick={() => void act(openChat(g.id))}>{tr('Open chat')}</Button>}</div>
        <ul className="rows">{(all.has(g.id) ? g.rows : g.rows.slice(0, 8)).map((l) => <li key={l.id}><span className="hint time">{new Date(l.at).toLocaleTimeString(locale())}</span><span className="grow">{l.action}<span className="hint">{l.site}</span></span>{!l.ok && <span className="state error">{tr('Failed')}</span>}</li>)}</ul>
        {g.rows.length > 8 && !all.has(g.id) && <Button kind="ghost" onClick={() => setAll(new Set([...all, g.id]))}>{tr('Show all {n} steps', { n: g.rows.length })}</Button>}</div>)}
      <div className="row"><Button kind="danger" icon={<Trash2 size={15} />} onClick={() => void act(api('browser.clearLog'))}>{tr('Delete history')}</Button></div>
    </div>
  )
}

function Sites({ info }: { info: BrowserInfo }): ReactNode {
  const [url, setUrl] = useState('')
  const add = (p: SitePolicy): void => void act(api('browser.site', url.trim(), p).then(() => true)).then((ok) => ok && setUrl(''))
  return (
    <div className="stack">
      <p className="hint">{tr('Cubix asks before it uses a website for the first time in a task. Here you can set that in advance. Submitting, buying, sending and deleting always needs your confirmation, even on allowed websites.')}</p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); add('allow') }}><input className="grow" aria-label={tr('Website')} placeholder="https://example.com" value={url} onChange={(e) => setUrl(e.target.value)} /><Button kind="primary" type="submit" disabled={!url.trim()}>{tr('Always allow')}</Button><Button disabled={!url.trim()} onClick={() => add('deny')}>{tr('Block')}</Button></form>
      {!!info.sites.length && <ul className="rows">{info.sites.map((s) => <li key={s.origin}><span className="grow">{s.origin}</span><select aria-label={tr('Permission for {name}', { name: s.origin })} value={s.policy} onChange={(e) => void act(api('browser.site', s.origin, e.target.value as SitePolicy))}><option value="allow">{tr('Always allow')}</option><option value="deny">{tr('Block')}</option></select><IconButton label={tr('Remove {name}', { name: s.origin })} onClick={() => void act(api('browser.site', s.origin, null))}><Trash2 size={15} /></IconButton></li>)}</ul>}
    </div>
  )
}

const FIELDS: [string, string][] = [['title', tr('Form of address')], ['first_name', tr('First name')], ['last_name', tr('Last name')], ['company', tr('Company')], ['street', tr('Street')], ['house_number', tr('House number')], ['postal_code', tr('Postal code')], ['city', tr('City')], ['country', tr('Country')], ['phone', tr('Phone')], ['email', tr('Email')], ['birth_date', tr('Date of birth')]]
const empty = (name: string): BrowserProfile => ({ id: crypto.randomUUID(), name, fields: FIELDS.map(([key, label]) => ({ key, label, value: '', allowed: true })) })
function Profiles(): ReactNode {
  const [list, setList] = useState<BrowserProfile[] | null>(null), [at, setAt] = useState(0), [dirty, setDirty] = useState(false)
  useEffect(() => { void act(api('browser.profiles')).then((l) => l && setList(l.length ? l : [empty(tr('Private'))])) }, [])
  if (!list) return null
  const p = list[Math.min(at, list.length - 1)]!
  const change = (n: Partial<BrowserProfile>): void => { setList(list.map((x) => (x.id === p.id ? { ...x, ...n } : x))); setDirty(true) }
  const field = (i: number, n: Partial<BrowserProfile['fields'][number]>): void => change({ fields: p.fields.map((f, k) => (k === i ? { ...f, ...n } : f)) })
  const save = (l = list): void => void act(api('browser.saveProfiles', l)).then((r) => { if (r) { setList(r); setDirty(false); toast(tr('Saved')) } })
  return (
    <div className="card profile">
      <p className="hint">{tr('Stored on this computer and encrypted by Windows. Qwen4 only sees placeholders. Before your details go into a form, Cubix asks you for that website. Do not enter passwords or card data here.')}</p>
      <div className="row"><select aria-label={tr('Profile')} value={p.id} onChange={(e) => setAt(list.findIndex((x) => x.id === e.target.value))}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select><Button icon={<Plus size={15} />} onClick={() => { setList([...list, empty(tr('Profile {n}', { n: list.length + 1 }))]); setAt(list.length); setDirty(true) }}>{tr('New profile')}</Button></div>
      <Field label={tr('Name of the profile')}><input value={p.name} onChange={(e) => change({ name: e.target.value })} /></Field>
      <ul className="profile-fields">{p.fields.map((f, i) => <li key={i}>
        {FIELDS.some(([k]) => k === f.key) ? <span className="field-label">{f.label}</span> : <input aria-label={tr('Name of the detail')} placeholder={tr('Name of the detail')} value={f.label} onChange={(e) => field(i, { label: e.target.value })} />}
        <input aria-label={f.label} value={f.value} onChange={(e) => field(i, { value: e.target.value })} />
        <label className="use"><input type="checkbox" checked={f.allowed} onChange={(e) => field(i, { allowed: e.target.checked })} />{tr('may be used')}</label>
        {FIELDS.some(([k]) => k === f.key) ? <span /> : <IconButton label={tr('Remove {name}', { name: f.label })} onClick={() => change({ fields: p.fields.filter((_, k) => k !== i) })}><Trash2 size={15} /></IconButton>}
      </li>)}</ul>
      <div className="row"><Button icon={<Plus size={15} />} onClick={() => change({ fields: [...p.fields, { key: '', label: '', value: '', allowed: true }] })}>{tr('Add detail')}</Button><span className="grow" />{list.length > 1 && <Button kind="danger" onClick={() => { const l = list.filter((x) => x.id !== p.id); setAt(0); save(l) }}>{tr('Delete profile')}</Button>}<Button kind="primary" disabled={!dirty || !p.name.trim()} onClick={() => save()}>{tr('Save')}</Button></div>
    </div>
  )
}
