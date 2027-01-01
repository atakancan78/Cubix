import { tr } from './i18n.ts'
import { ChevronRight, FileJson, Globe, Pencil, Plug, Plus, Terminal, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { McpServerState, ToolPolicy } from '../shared/types.ts'
import { act, api, toast, useStore } from './store.ts'
import { Button, Dialog, Field, Page, Segmented, Toggle } from './ui.tsx'

const isLocal = (u = ''): boolean => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(u)
const STATUS = { off: tr('Disconnected'), connecting: tr('Connecting'), connected: tr('Connected'), error: tr('Error') }
const pairs = (o?: Record<string, string>): string => Object.entries(o ?? {}).map(([k, v]) => `${k}=${v}`).join('\n')
const unpairs = (t: string): Record<string, string> => Object.fromEntries(t.split('\n').map((l) => l.trim()).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]))
/** Splits a command line; quotes keep parts with spaces together. */
const words = (t: string): string[] => [...t.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!)

export function McpView(): ReactNode {
  const servers = useStore((s) => s.mcp), encryption = useStore((s) => s.encryption)
  const [edit, setEdit] = useState<McpServerState | 'new' | null>(null), [json, setJson] = useState<string | null>(null), [res, setRes] = useState<{ title: string; text: string } | null>(null)
  return (
    <Page title={tr('Connections')} lead={tr('Connect programs and services through MCP. Qwen4 can use their tools in chats and agents.')} actions={<div className="row"><Button icon={<FileJson size={16} />} onClick={() => setJson('')}>{tr('Paste JSON')}</Button><Button kind="primary" icon={<Plus size={16} />} onClick={() => setEdit('new')}>{tr('Add server')}</Button></div>}>
      {!encryption && <div className="notice bad">{tr('Windows encryption is not available. Servers with credentials cannot be saved.')}</div>}
      {!servers.length && <div className="blank"><Plug size={28} /><p>{tr('No connections yet. An MCP server is a small program or web address that gives Cubix new tools, for example for files, calendars or databases.')}</p></div>}
      <div className="stack">{servers.map((s) => {
        const c = s.config
        return (
          <details className="card server" key={c.id}>
            <summary>
              {c.transport === 'http' ? <Globe size={18} /> : <Terminal size={18} />}<span className="grow"><b>{c.name}</b><span className="hint">{c.transport === 'http' ? `${c.url}${isLocal(c.url) ? '' : ` (${tr('Internet')})`}` : [c.command, ...(c.args ?? [])].join(' ')}</span></span>
              <span className={`state ${s.status}`}>{STATUS[s.status]}{s.status === 'connected' && `, ${tr('{n} tools', { n: s.tools.length })}`}</span><ChevronRight size={16} className="chev" />
            </summary>
            {s.error && <pre className="err">{s.error}</pre>}
            <div className="row">{s.status === 'connected' || s.status === 'connecting' ? <Button onClick={() => void act(api('mcp.disconnect', c.id))}>{tr('Disconnect')}</Button> : <Button kind="primary" onClick={() => void act(api('mcp.connect', c.id))}>{tr('Connect')}</Button>}<Button icon={<Pencil size={15} />} onClick={() => setEdit(s)}>{tr('Edit')}</Button><Button kind="danger" icon={<Trash2 size={15} />} onClick={() => void act(api('mcp.remove', c.id))}>{tr('Remove')}</Button></div>
            {!!s.tools.length && <><h3>{tr('Tools')}</h3><ul className="rows">{s.tools.map((t) => <li key={t.name}><span className="grow"><b>{t.name}</b><span className="hint">{t.description}</span></span><select aria-label={tr('Permission for {name}', { name: t.name })} value={c.policies[t.name] ?? 'ask'} onChange={(e) => void act(api('mcp.policy', c.id, t.name, e.target.value as ToolPolicy))}><option value="ask">{tr('Ask')}</option><option value="allow">{tr('Always allow')}</option><option value="deny">{tr('Block')}</option></select></li>)}</ul></>}
            {!!s.resources.length && <><h3>{tr('Resources')}</h3><ul className="rows">{s.resources.map((r) => <li key={r.uri}><span className="grow"><b>{r.name}</b><span className="hint">{r.description || r.uri}</span></span><Button onClick={() => void act(api('mcp.resource', c.id, r.uri)).then((t) => t !== undefined && setRes({ title: r.name, text: t }))}>{tr('View')}</Button></li>)}</ul></>}
          </details>
        )
      })}</div>
      {edit && <ServerDialog s={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {json !== null && <Dialog title={tr('Paste MCP configuration')} onClose={() => setJson(null)}><p className="hint">{tr('Standard format with "mcpServers". Local entries start programs on your computer. Only paste configurations from sources you trust.')}</p><textarea className="mono" rows={12} autoFocus value={json} onChange={(e) => setJson(e.target.value)} placeholder={'{\n  "mcpServers": {\n    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:\\\\Data"] }\n  }\n}'} /><div className="row end"><Button onClick={() => setJson(null)}>{tr('Cancel')}</Button><Button kind="primary" disabled={!json.trim()} onClick={() => void act(api('mcp.import', json)).then((n) => { if (n !== undefined) { toast(tr('{n} servers added', { n })); setJson(null) } })}>{tr('Add')}</Button></div></Dialog>}
      {res && <Dialog wide title={res.title} onClose={() => setRes(null)}><pre className="viewer">{res.text}</pre></Dialog>}
    </Page>
  )
}
function ServerDialog({ s, onClose }: { s: McpServerState | null; onClose: () => void }): ReactNode {
  const c = s?.config
  const [transport, setTransport] = useState<'stdio' | 'http'>(c?.transport ?? 'stdio'), [name, setName] = useState(c?.name ?? ''), [cmd, setCmd] = useState(c?.command ? [c.command, ...(c.args ?? [])].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ') : ''), [url, setUrl] = useState(c?.url ?? ''), [secret, setSecret] = useState(pairs(c?.transport === 'http' ? c.headers : c?.env)), [enabled, setEnabled] = useState(c?.enabled ?? true)
  const save = (): void => {
    const [command = '', ...args] = words(cmd)
    void act(api('mcp.save', { ...(c ? { id: c.id } : {}), name: name.trim(), transport, enabled, ...(transport === 'http' ? { url: url.trim(), headers: unpairs(secret) } : { command, args, env: unpairs(secret) }) }).then(() => true)).then((ok) => ok && onClose())
  }
  return (
    <Dialog title={c ? tr('Edit server') : tr('Add server')} onClose={onClose}>
      <Segmented label={tr('Type')} value={transport} onChange={setTransport} options={[{ value: 'stdio', label: tr('Program on this PC') }, { value: 'http', label: tr('Web address') }]} />
      <Field label={tr('Name')}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      {transport === 'stdio' ? <Field label={tr('Command')} hint={tr('The program runs with your Windows permissions. Many servers need Node.js (npx) or uv (uvx).')}><input className="mono" value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="npx -y @modelcontextprotocol/server-filesystem C:\Data" /></Field> : <Field label={tr('Address')} hint={tr('Requests to this server leave your computer.')}><input className="mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/mcp" /></Field>}
      <Field label={transport === 'stdio' ? tr('Environment variables') : tr('Headers')} hint={tr('One NAME=value per line. Stored encrypted by Windows.')}><textarea className="mono" rows={3} value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={transport === 'stdio' ? 'API_KEY=…' : 'Authorization=Bearer …'} /></Field>
      <Toggle label={tr('Connect at startup')} checked={enabled} onChange={setEnabled} />
      <div className="row end"><Button onClick={onClose}>{tr('Cancel')}</Button><Button kind="primary" disabled={!name.trim() || !(transport === 'http' ? url.trim() : cmd.trim())} onClick={save}>{tr('Save')}</Button></div>
    </Dialog>
  )
}
