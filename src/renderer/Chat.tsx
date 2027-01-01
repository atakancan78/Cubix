import { tr } from './i18n.ts'
import { ArrowUp, AudioLines, Check, ChevronRight, Copy, Download, FileText, FolderOpen, Gamepad2, Globe, Heart, Image as ImageIcon, ListTodo, LoaderCircle, Mic, Music, Paperclip, Pencil, RotateCcw, ShieldAlert, Square, TriangleAlert, Volume2, X } from 'lucide-react'
import { DONATE_URL } from '../shared/donate.ts'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import type { Attachment, ChatMode, Effort, MediaRef, Message, ToolCall } from '../shared/types.ts'
import { playWav, plainText, stopSpeaking, useRecorder } from './recorder.ts'
import { act, api, get, loadChats, openChat, saveSettings, set, toast, useReady, useStore } from './store.ts'
import { Button, Dialog, IconButton, Logo } from './ui.tsx'

function CodeBlock({ children }: { children?: ReactNode }): ReactNode {
  const ref = useRef<HTMLPreElement>(null), [done, setDone] = useState(false)
  return <div className="code"><IconButton label={tr('Copy code')} onClick={() => { void navigator.clipboard.writeText(ref.current?.innerText ?? ''); setDone(true); setTimeout(() => setDone(false), 1500) }}>{done ? <Check size={15} /> : <Copy size={15} />}</IconButton><pre ref={ref}>{children}</pre></div>
}
const plugins = [remarkGfm], rehype = [rehypeHighlight]
const parts = { pre: CodeBlock, a: ({ href, children }: { href?: string; children?: ReactNode }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>, table: ({ children }: { children?: ReactNode }) => <div className="table-wrap"><table>{children}</table></div> }
export const Md = memo(({ text }: { text: string }) => <div className="md"><Markdown remarkPlugins={plugins} rehypePlugins={rehype} components={parts}>{text}</Markdown></div>)

export function MediaView({ m }: { m: MediaRef }): ReactNode {
  const src = `cubix-media://item/${m.id}`
  return (
    <figure className="media">
      {m.kind === 'image' ? <img src={src} alt={m.name} loading="lazy" /> : m.kind === 'video' ? (m.name.endsWith('.gif') ? <img src={src} alt={m.name} /> : <video src={src} controls preload="metadata" />) : <audio src={src} controls preload="metadata" />}
      <figcaption><span>{m.name}</span><IconButton label={tr('Save as')} onClick={() => void act(api('media.saveAs', m.id))}><Download size={15} /></IconButton><IconButton label={tr('Show in folder')} onClick={() => void act(api('media.reveal', m.id))}><FolderOpen size={15} /></IconButton></figcaption>
    </figure>
  )
}
function Thumb({ a }: { a: Attachment }): ReactNode {
  const [src, setSrc] = useState('')
  useEffect(() => { if (a.path) void api('files.preview', a.path).then(setSrc).catch(() => {}) }, [a.path])
  return a.kind === 'image' ? <span className="thumb">{src ? <img src={src} alt={a.name} /> : <ImageIcon size={18} />}</span> : <span className="chip">{a.kind === 'audio' ? <Music size={15} /> : <FileText size={15} />}{a.name}</span>
}
const TOOL_LABEL: Record<string, string> = { search_documents: tr('Searched documents'), read_document: tr('Read document'), save_memory: tr('Remembered'), fetch_url: tr('Fetched web page'), generate_image: tr('Created image'), generate_music: tr('Created music'), generate_video: tr('Created video'), update_plan: tr('Updated plan'), list_directory: tr('Listed folder'), read_file: tr('Read file'), write_file: tr('Wrote file'), edit_file: tr('Edited file'), delete_file: tr('Moved to Recycle Bin'), run_command: tr('Ran command') }
function ToolRow({ call, result }: { call: ToolCall; result: Message | undefined }): ReactNode {
  let args: Record<string, unknown> = {}
  try { args = JSON.parse(call.arguments || '{}') as Record<string, unknown> } catch { /* shown as is */ }
  const hint = [args['path'], args['command'], args['query'], args['url'], args['text'], args['prompt']].find((x) => typeof x === 'string') as string | undefined
  return (
    <>
      <details className={`tool ${result?.isError ? 'bad' : ''}`}>
        <summary>{!result ? <LoaderCircle size={15} className="spin" /> : result.isError ? <TriangleAlert size={15} /> : <Check size={15} />}<b>{TOOL_LABEL[call.name] ?? call.name.replace(/^mcp_/, '').replaceAll('_', ' ')}</b>{hint && <span>{hint}</span>}<ChevronRight size={14} className="chev" /></summary>
        <pre>{Object.keys(args).length ? JSON.stringify(args, null, 2) : call.arguments}</pre>{result && <pre>{result.content}</pre>}
      </details>
      {result?.media?.map((m) => <MediaView key={m.id} m={m} />)}
    </>
  )
}
const Bubble = memo(({ m, results, live, last, onEdit, onRegen }: { m: Message; results: Message[]; live: boolean; last: boolean; onEdit: (m: Message) => void; onRegen: () => void }): ReactNode => {
  const tts = useReady('tts'), [speaking, setSpeaking] = useState(false)
  if (m.role === 'user') return (
    <article className="msg user">
      {!!m.attachments?.length && <div className="attachments">{m.attachments.map((a) => <Thumb key={a.id} a={a} />)}</div>}
      {m.content && <div className="bubble">{m.content}</div>}
      <div className="msg-actions"><IconButton label={tr('Copy')} onClick={() => void navigator.clipboard.writeText(m.content)}><Copy size={15} /></IconButton><IconButton label={tr('Edit')} onClick={() => onEdit(m)}><Pencil size={15} /></IconButton></div>
    </article>
  )
  const speak = async (): Promise<void> => {
    if (speaking) { stopSpeaking(); return }
    setSpeaking(true)
    const d = await act(api('media.speak', plainText(m.content)))
    if (d) await playWav(d)
    setSpeaking(false)
  }
  return (
    <article className="msg assistant">
      {m.reasoning?.trim() && <details className="reasoning"><summary><ChevronRight size={14} className="chev" />{live && !m.content ? tr('Thinking') : tr('Thought process')}</summary><div>{m.reasoning}</div></details>}
      {m.content && <Md text={m.content} />}
      {m.toolCalls?.map((c) => <ToolRow key={c.id} call={c} result={results.find((r) => r.toolCallId === c.id)} />)}
      {!live && m.content && !m.toolCalls?.length && (
        <div className="msg-actions">
          <IconButton label={tr('Copy')} onClick={() => { void navigator.clipboard.writeText(m.content); toast(tr('Copied')) }}><Copy size={15} /></IconButton>
          {tts && <IconButton label={speaking ? tr('Stop reading') : tr('Read aloud')} onClick={() => void speak()}>{speaking ? <Square size={14} /> : <Volume2 size={15} />}</IconButton>}
          {last && <IconButton label={tr('Regenerate')} onClick={onRegen}><RotateCcw size={15} /></IconButton>}
          {m.stats && <span className="stats">{Math.round(m.stats.tokensPerSecond)} Tokens/s</span>}
        </div>
      )}
    </article>
  )
})

const EFFORTS: { value: Effort; label: string }[] = [{ value: 'off', label: tr('Instant') }, { value: 'low', label: tr('Think briefly') }, { value: 'high', label: tr('Thorough') }, { value: 'xhigh', label: tr('Very thorough') }]

export function ChatView({ mode }: { mode: ChatMode }): ReactNode {
  const chatId = useStore((s) => s.chatId), chats = useStore((s) => s.chats)
  const chat = chats.find((c) => c.id === chatId && c.mode === mode), id = chat?.id ?? null
  const messages = useStore((s) => (id ? s.messages[id] : undefined)), status = useStore((s) => (id ? s.status[id] : undefined)), error = useStore((s) => (id ? s.errors[id] : undefined)), plan = useStore((s) => (id ? s.plans[id] : undefined))
  const approvals = useStore((s) => s.approvals), effort = useStore((s) => s.settings.effort), projects = useStore((s) => s.projects), projectFilter = useStore((s) => s.projectFilter)
  const stt = useReady('stt'), tts = useReady('tts'), ready = useReady('chat'), engine = useStore((s) => s.engine)
  const [text, setText] = useState(''), [files, setFiles] = useState<Attachment[]>([]), [busy, setBusy] = useState(''), [voice, setVoice] = useState(false), [drag, setDrag] = useState(false), [edit, setEdit] = useState<Message | null>(null)
  const scroller = useRef<HTMLDivElement>(null), stick = useRef(true), input = useRef<HTMLTextAreaElement>(null), draft = useRef<string | null>(null)
  const project = projects.find((p) => p.id === (chat ? chat.projectId : projectFilter))
  const agentName = chat?.agent
  const running = !!status

  useEffect(() => { stick.current = true; input.current?.focus(); setFiles([]) }, [id])
  useLayoutEffect(() => { const el = scroller.current; if (el && stick.current) el.scrollTop = el.scrollHeight }, [messages, status, approvals, error])
  useLayoutEffect(() => { const el = input.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(260, el.scrollHeight)}px` } }, [text])

  const ensureChat = async (): Promise<string> => {
    if (id) return id
    if (draft.current) return draft.current
    const c = await api('chats.create', mode, projectFilter)
    draft.current = c.id
    return c.id
  }
  const show = async (cid: string): Promise<void> => { draft.current = null; if (get().chatId !== cid) { await loadChats(''); await openChat(cid) } }
  const send = async (value = text): Promise<void> => {
    if ((!value.trim() && !files.length) || running || busy) return
    const f = files
    setText(''); setFiles([]); stick.current = true
    const cid = await act(ensureChat())
    if (!cid) return
    await show(cid)
    await act(api('chat.send', cid, value.trim(), f, effort))
  }
  const attach = useCallback(async (paths: string[]) => {
    if (!paths.length) return
    setBusy(paths.length > 1 ? tr('Reading {n} files', { n: paths.length }) : tr('Reading file'))
    const cid = await act(ensureChat())
    const r = cid ? await act(api('files.attach', cid, paths)) : undefined
    setBusy('')
    if (r) { setFiles((x) => [...x, ...r.attachments]); if (r.errors.length) toast(r.errors.join('\n'), true) }
  }, [id, mode, projectFilter])
  const onDrop = (e: DragEvent): void => { e.preventDefault(); setDrag(false); void attach([...e.dataTransfer.files].map((f) => window.cubix.pathOf(f)).filter(Boolean)) }
  const onPaste = (e: ClipboardEvent): void => {
    const f = [...e.clipboardData.files]
    if (!f.length) return
    e.preventDefault()
    void (async () => { const p: string[] = []; for (const x of f) p.push(window.cubix.pathOf(x) || (await api('files.savePasted', new Uint8Array(await x.arrayBuffer()), x.type.split('/')[1] ?? 'png'))); await attach(p) })()
  }

  // Voice chat: record, transcribe, answer, read aloud, listen again
  const voiceRef = useRef(false); voiceRef.current = voice
  const rec = useRecorder((data) => {
    void (async () => {
      if (!data.length) { setVoice(false); return }
      setBusy(tr('Recognizing speech'))
      const p = await act(api('files.saveRecording', data)), t = p ? await act(api('media.transcribe', p)) : undefined
      setBusy('')
      if (!t?.trim()) { if (t === '') toast(tr('No speech was recognized.')); if (voiceRef.current) setVoice(false); return }
      if (voiceRef.current) await sendRef.current(t); else setText((x) => (x ? `${x} ${t}` : t))
    })()
  }, (m) => { toast(m, true); setVoice(false) })
  const sendRef = useRef(send); sendRef.current = send
  const was = useRef(false)
  useEffect(() => {
    const finished = was.current && !running
    was.current = running
    if (!finished || !voice || !id) return
    void (async () => {
      const last = get().messages[id]?.findLast((m) => m.role === 'assistant')
      if (last?.content) { const d = await act(api('media.speak', plainText(last.content))); if (d && voiceRef.current) await playWav(d) }
      if (voiceRef.current && !get().errors[id]) void rec.start(true)
    })()
  }, [running, voice, id])
  const toggleVoice = (): void => { if (voice) { setVoice(false); rec.stop(true); stopSpeaking() } else { setVoice(true); void rec.start(true) } }

  const shown = messages ?? [], results = useMemo(() => shown.filter((m) => m.role === 'tool'), [shown]), lastA = shown.findLast((m) => m.role === 'assistant')
  const regen = useCallback(() => { if (id) { set((s) => { const l = s.messages[id] ?? [], i = l.findLastIndex((m) => m.role === 'user'); return { messages: { ...s.messages, [id]: l.slice(0, i + 1) } } }); void act(api('chat.regenerate', id, get().settings.effort)) } }, [id])
  const saveEdit = async (t: string): Promise<void> => {
    if (!id || !edit) return
    const m = edit
    setEdit(null)
    set((s) => { const l = s.messages[id] ?? []; return { messages: { ...s.messages, [id]: l.slice(0, Math.max(0, l.findIndex((x) => x.id === m.id))) } } })
    if (!(await act(api('chat.edit', id, m.id, t, effort).then(() => true)))) await openChat(id)
  }
  const statusText = busy || (status ? status.detail ?? (status.status === 'queued' ? tr('Waiting for the current task to finish') : status.status === 'loading' ? tr('Loading Qwen4') : tr('Thinking')) : '')
  const mine = approvals.filter((a) => a.chatId === id)
  const empty = !shown.length

  return (
    <section className={`chat ${empty ? 'empty' : ''}`} onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false) }} onDrop={onDrop}>
      <div className="scroll" ref={scroller} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}>
        <div className="thread">
          {empty && <div className="hello"><Logo size={64} /><h1>{mode === 'agent' ? tr('What should Cubix get done?') : tr('Where shall we start?')}</h1><p>{mode === 'agent' ? tr('The agent plans, edits files and runs commands. It asks you before every change.') : tr('Everything you write here stays on this computer.')}</p></div>}
          {shown.map((m) => m.role === 'tool' ? null : <Bubble key={m.id} m={m} results={results} live={running && m.id === lastA?.id} last={!running && m.id === lastA?.id} onEdit={setEdit} onRegen={regen} />)}
          {mine.map((a) => (
            <div className="approval" key={a.id} role="alertdialog" aria-label={a.title}>
              <header>{a.external ? <Globe size={18} /> : <ShieldAlert size={18} />}<b>{a.title}</b>{a.external && <span className="tag">{tr('Internet')}</span>}</header>
              <pre>{a.detail}</pre>
              <div className="row"><Button kind="primary" onClick={() => void api('chat.approve', a.id, 'once')}>{a.handover ? tr('Done, continue') : tr('Allow')}</Button>{a.canRemember && <Button onClick={() => void api('chat.approve', a.id, 'session')}>{tr('Always allow in this chat')}</Button>}<Button kind="ghost" onClick={() => void api('chat.approve', a.id, 'deny')}>{a.handover ? tr('Cancel') : tr('Deny')}</Button></div>
            </div>
          ))}
          {error && <div className="notice bad" role="alert"><TriangleAlert size={17} /><span>{error}</span><Button kind="ghost" onClick={regen}>{tr('Try again')}</Button></div>}
          {statusText && !mine.length && <div className="status" role="status"><i className="cube-spin" />{statusText}</div>}
        </div>
      </div>
      <div className="dock">
        {!!plan?.length && <details className="plan" open><summary><ListTodo size={15} />{tr('Plan: {a} of {b} done', { a: plan.filter((s) => s.status === 'done').length, b: plan.length })}<ChevronRight size={14} className="chev" /></summary><ol>{plan.map((s, i) => <li key={i} className={s.status}>{s.text}</li>)}</ol></details>}
        <div className={`composer ${drag ? 'drag' : ''}`}>
          {!!files.length && <div className="attachments">{files.map((a) => <span className="removable" key={a.id}><Thumb a={a} /><IconButton label={tr('Remove {name}', { name: a.name })} onClick={() => { setFiles((x) => x.filter((y) => y.id !== a.id)); if (a.documentId) void api('documents.remove', a.documentId) }}><X size={13} /></IconButton></span>)}</div>}
          <textarea ref={input} rows={1} value={text} aria-label={tr('Message')} placeholder={!ready ? tr('Qwen4 is not installed yet') : mode === 'agent' ? tr('Describe the task') : tr('Write a message')} disabled={!ready} onChange={(e) => setText(e.target.value)} onPaste={onPaste} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }} />
          <div className="tools">
            <IconButton label={tr('Attach file')} disabled={!ready || !!busy} onClick={() => void act(api('files.pick', 'any')).then((p) => p && attach(p))}><Paperclip size={18} /></IconButton>
            <select aria-label={tr('Thinking effort')} value={effort} onChange={(e) => void saveSettings({ effort: e.target.value as Effort })}>{EFFORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            {agentName && <span className="chip"><Gamepad2 size={14} />{agentName === 'studio' ? tr('Studio lead') : agentName.replace(/-/g, ' ')}</span>}
            {project && <span className="chip"><FolderOpen size={14} />{project.name}</span>}
            <span className="grow" />
            {stt && !voice && <IconButton label={rec.recording ? tr('Stop recording') : tr('Dictate')} className={rec.recording ? 'on' : ''} style={rec.recording ? { boxShadow: `0 0 0 ${2 + rec.level * 8}px var(--accent-soft)` } : undefined} disabled={!!busy} onClick={() => (rec.recording ? rec.stop() : void rec.start())}><Mic size={18} /></IconButton>}
            {stt && tts && <IconButton label={voice ? tr('End voice chat') : tr('Start voice chat')} className={voice ? 'on' : ''} style={voice && rec.recording ? { boxShadow: `0 0 0 ${2 + rec.level * 8}px var(--accent-soft)` } : undefined} onClick={toggleVoice}><AudioLines size={18} /></IconButton>}
            {running ? <button type="button" className="send" aria-label={tr('Stop')} title={tr('Stop')} onClick={() => id && void api('chat.stop', id)}><Square size={14} fill="currentColor" /></button> : <button type="button" className="send" aria-label={tr('Send')} title={tr('Send')} disabled={(!text.trim() && !files.length) || !!busy} onClick={() => void send()}><ArrowUp size={19} /></button>}
          </div>
        </div>
        <div className="under"><button type="button" className="donate support" title={tr('Opens PayPal in your browser')} onClick={() => void act(api('link.open', DONATE_URL))}><Heart size={18} /><span><b>{tr('Support Cubix')}</b><small>{tr('Help the developer continue')}</small></span></button><p className="foot">{engine.state === 'ready' ? tr('{model} runs locally ({backend})', { model: engine.model, backend: engine.backend }) : engine.state === 'error' ? tr('Qwen4 could not start') : engine.state === 'starting' ? tr('Loading Qwen4') : tr('Qwen4 loads with your first message')}. {tr('AI can make mistakes.')}</p></div>
      </div>
      {edit && <EditDialog m={edit} onClose={() => setEdit(null)} onSave={(t) => void saveEdit(t)} />}
    </section>
  )
}
function EditDialog({ m, onClose, onSave }: { m: Message; onClose: () => void; onSave: (t: string) => void }): ReactNode {
  const [t, setT] = useState(m.content)
  return <Dialog title={tr('Edit message')} onClose={onClose}><p className="hint">{tr('Everything after this message is removed and answered again.')}</p><textarea autoFocus rows={8} value={t} onChange={(e) => setT(e.target.value)} /><div className="row end"><Button onClick={onClose}>{tr('Cancel')}</Button><Button kind="primary" disabled={!t.trim()} onClick={() => onSave(t)}>{tr('Send')}</Button></div></Dialog>
}
