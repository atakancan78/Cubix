import { locale, tr } from './i18n.ts'
import { Download, FolderOpen, ImagePlus, LoaderCircle, Mic, Scissors, Sparkles, Square, Trash2, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { Feature } from '../shared/catalog.ts'
import type { Job, MediaItem, MediaKind } from '../shared/types.ts'
import { MediaView, Md } from './Chat.tsx'
import { useRecorder } from './recorder.ts'
import { act, api, gb, loadChats, openChat, set, toast, useReady, useStore, saveSettings } from './store.ts'
import { Bar, Button, Dialog, Field, IconButton, Page, Segmented, Toggle } from './ui.tsx'

function NeedInstall({ feature, name }: { feature: Feature; name: string }): ReactNode {
  const f = useStore((s) => s.setup?.features.find((x) => x.feature === feature)), p = useStore((s) => s.progress[feature])
  if (!f || f.ready) return null
  const missing = f.components.reduce((n, c) => n + c.missing, 0)
  return <div className="notice">{p && !p.error ? <><LoaderCircle size={17} className="spin" /><span>{tr('{name}: installing, {n}%', { name, n: Math.round((p.received / p.total) * 100) })}</span></> : <><span>{tr('{name} is not installed yet. The download is {size}; after that everything runs locally.', { name, size: gb(missing) })}</span><Button kind="primary" onClick={() => void act(api('setup.install', [feature]))}>{tr('Install')}</Button></>}</div>
}
function Jobs({ kinds }: { kinds: Job['kind'][] }): ReactNode {
  const all = useStore((s) => s.jobs), jobs = all.filter((j) => kinds.includes(j.kind) && j.status !== 'done' && j.status !== 'cancelled')
  return <>{jobs.map((j) => (
    <div className={`job ${j.status === 'failed' ? 'bad' : ''}`} key={j.id}>
      <div><b>{j.label}</b><span>{j.status === 'queued' ? tr('Waiting for video memory') : j.stage}</span></div>
      {j.status === 'failed' ? <><pre>{j.error}</pre><IconButton label={tr('Dismiss')} onClick={() => { void api('media.dismiss', j.id); set((s) => ({ jobs: s.jobs.filter((x) => x.id !== j.id) })) }}><X size={16} /></IconButton></> : <><Bar value={j.progress} label={j.label} /><IconButton label={tr('Cancel')} onClick={() => void api('media.cancel', j.id)}><Square size={14} /></IconButton></>}
    </div>
  ))}</>
}
function Gallery({ kind, empty, extra }: { kind: MediaKind; empty: string; extra?: (m: MediaItem) => ReactNode }): ReactNode {
  const v = useStore((s) => s.mediaVersion), [items, setItems] = useState<MediaItem[]>([]), [open, setOpen] = useState<MediaItem | null>(null)
  useEffect(() => { void api('media.list', kind).then(setItems) }, [v, kind])
  const remove = (m: MediaItem): void => { void act(api('media.remove', m.id)).then(() => { setItems((x) => x.filter((y) => y.id !== m.id)); setOpen(null) }) }
  if (!items.length) return <p className="empty-note">{empty}</p>
  return (
    <>
      <div className={`gallery ${kind}`}>{items.map((m) => kind === 'image' ? <button type="button" className="tile" key={m.id} onClick={() => setOpen(m)} aria-label={m.prompt}><img src={`cubix-media://item/${m.id}`} alt="" loading="lazy" /></button>
        : <div className="card" key={m.id}><p className="prompt">{m.prompt}</p><MediaView m={m} /><div className="row">{extra?.(m)}<IconButton label={tr('Delete')} onClick={() => remove(m)}><Trash2 size={15} /></IconButton></div></div>)}</div>
      {open && <Dialog wide title={tr('Image')} onClose={() => setOpen(null)}><img className="full" src={`cubix-media://item/${open.id}`} alt={open.prompt} /><p className="prompt">{open.prompt}</p><p className="hint">{String(open.params['width'])} × {String(open.params['height'])}, {tr('Seed')} {String(open.params['seed'])}</p><div className="row end">{extra?.(open)}<Button icon={<FolderOpen size={16} />} onClick={() => void act(api('media.reveal', open.id))}>{tr('Show in folder')}</Button><Button icon={<Download size={16} />} onClick={() => void act(api('media.saveAs', open.id))}>{tr('Save as')}</Button><Button kind="danger" icon={<Trash2 size={16} />} onClick={() => remove(open)}>{tr('Delete')}</Button></div></Dialog>}
    </>
  )
}
function PickedImage({ path, onRemove }: { path: string; onRemove: () => void }): ReactNode {
  const [src, setSrc] = useState('')
  useEffect(() => { void api('files.preview', path).then(setSrc).catch(() => {}) }, [path])
  return <span className="removable"><span className="thumb"><img src={src} alt={tr('Selected image')} /></span><IconButton label={tr('Remove image')} onClick={onRemove}><X size={13} /></IconButton></span>
}
const pick = async (what: 'image' | 'video' | 'audio'): Promise<string | undefined> => (await act(api('files.pick', what)))?.[0]
const pathOf = async (m: MediaItem): Promise<string> => { const p = await api('media.path', m.id); return p }

const SIZES = [{ value: '1024x1024', label: tr('Square') }, { value: '1344x768', label: tr('Wide') }, { value: '768x1344', label: tr('Tall') }, { value: '1536x1024', label: tr('Photo 3:2') }]
export function ImageView(): ReactNode {
  const ready = useReady('image')
  const [prompt, setPrompt] = useState(''), [size, setSize] = useState('1024x1024'), [scale, setScale] = useState<number>(1), [format, setFormat] = useState<'png' | 'jpg' | 'webp'>('png'), [seed, setSeed] = useState(''), [refs, setRefs] = useState<string[]>([])
  const go = (): void => { const [w, h] = size.split('x').map(Number) as [number, number]; void act(api('media.image', { prompt: prompt.trim(), width: w * scale, height: h * scale, seed: seed === '' ? -1 : Number(seed), format, references: refs })) }
  return (
    <Page title={tr('Images')} lead={tr('Create from text or edit existing images with instructions.')}>
      <NeedInstall feature="image" name={tr('Image generation')} />
      <div className="studio">
        <form className="panel" onSubmit={(e) => { e.preventDefault(); go() }}>
          <Field label={refs.length ? tr('What should change?') : tr('Description')} hint={tr('Descriptions in English usually give the best results.')}><textarea rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={refs.length ? 'Make it a snowy winter evening' : 'A lighthouse on a cliff at dawn, soft fog, 35mm photo'} /></Field>
          <div className="field"><span className="field-label">{tr('Source images')}</span><div className="attachments">{refs.map((r) => <PickedImage key={r} path={r} onRemove={() => setRefs((x) => x.filter((y) => y !== r))} />)}{refs.length < 4 && <Button icon={<ImagePlus size={16} />} onClick={() => void pick('image').then((p) => p && setRefs((x) => (x.includes(p) ? x : [...x, p])))}>{tr('Choose image')}</Button>}</div></div>
          <Field label={tr('Format')}><select value={size} onChange={(e) => setSize(e.target.value)}>{SIZES.map((s) => <option key={s.value} value={s.value}>{s.label} ({s.value.replace('x', ' × ')})</option>)}</select></Field>
          <Segmented label={tr('Resolution')} value={scale} onChange={setScale} options={[{ value: 0.5, label: tr('Draft') }, { value: 1, label: tr('Full') }]} />
          <div className="two"><Field label={tr('File type')}><select value={format} onChange={(e) => setFormat(e.target.value as typeof format)}><option value="png">PNG</option><option value="jpg">JPG</option><option value="webp">WebP</option></select></Field><Field label={tr('Seed')}><input inputMode="numeric" placeholder={tr('Random')} value={seed} onChange={(e) => setSeed(e.target.value.replace(/\D/g, '').slice(0, 9))} /></Field></div>
          <Button kind="primary" type="submit" icon={<Sparkles size={16} />} disabled={!ready || !prompt.trim()}>{refs.length ? tr('Edit image') : tr('Create image')}</Button>
        </form>
        <div className="results"><Jobs kinds={['image']} /><Gallery kind="image" empty={tr('Your images appear here and are saved in {path}.', { path: 'Documents\\Cubix\\image' })} extra={(m) => <Button icon={<ImagePlus size={16} />} onClick={() => void act(pathOf(m)).then((p) => p && setRefs([p]))}>{tr('Edit further')}</Button>} /></div>
      </div>
    </Page>
  )
}

const VSIZES = [{ value: '832x480', label: tr('Wide 832 × 480') }, { value: '480x832', label: tr('Tall 480 × 832') }, { value: '640x640', label: tr('Square 640 × 640') }, { value: '1280x704', label: tr('HD 1280 × 704 (slow)') }]
export function VideoView(): ReactNode {
  const ready = useReady('video'), [tab, setTab] = useState<'make' | 'edit'>('make')
  const [prompt, setPrompt] = useState(''), [size, setSize] = useState('832x480'), [seconds, setSeconds] = useState(3), [image, setImage] = useState(''), [format, setFormat] = useState<'mp4' | 'webm'>('mp4'), [refine, setRefine] = useState(true)
  const [input, setInput] = useState(''), [start, setStart] = useState('0'), [end, setEnd] = useState(''), [width, setWidth] = useState('0'), [speed, setSpeed] = useState('1'), [mute, setMute] = useState(false), [out, setOut] = useState<'mp4' | 'webm' | 'gif'>('mp4')
  const go = (): void => { const [w, h] = size.split('x').map(Number) as [number, number]; void act(api('media.video', { prompt: prompt.trim(), width: w, height: h, seconds, seed: -1, format, refine, ...(image ? { image } : {}) })) }
  return (
    <Page title={tr('Videos')} lead={tr('Short clips from text or a start image, plus simple editing of existing videos.')}>
      <NeedInstall feature="video" name={tr('Video generation')} />
      <div className="studio">
        <form className="panel" onSubmit={(e) => { e.preventDefault(); if (tab === 'make') go(); else void act(api('media.editVideo', { input, start: Number(start.replace(',', '.')) || 0, end: Number(end.replace(',', '.')) || 0, width: Number(width), speed: Number(speed), mute, format: out })) }}>
          <Segmented label={tr('Section')} value={tab} onChange={setTab} options={[{ value: 'make', label: tr('Create') }, { value: 'edit', label: tr('Edit') }]} />
          {tab === 'make' ? <>
            <Field label={tr('Scene and motion')} hint={refine ? tr('A short sentence in your language is enough.') : tr('Descriptions in English usually give the best results.')}><textarea rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="A paper boat drifts down a rainy street, camera follows slowly" /></Field>
            <div className="field"><span className="field-label">{tr('Start image')}</span>{image ? <PickedImage path={image} onRemove={() => setImage('')} /> : <Button icon={<ImagePlus size={16} />} onClick={() => void pick('image').then((p) => p && setImage(p))}>{tr('Choose image')}</Button>}</div>
            <Field label={tr('Format')}><select value={size} onChange={(e) => setSize(e.target.value)}>{VSIZES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></Field>
            <Field label={tr('Length: {n} seconds', { n: seconds })}><input type="range" min={1} max={5} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} /></Field>
            <Segmented label={tr('File type')} value={format} onChange={setFormat} options={[{ value: 'mp4', label: 'MP4' }, { value: 'webm', label: 'WebM' }]} />
            <Toggle label={tr('Qwen4 describes the scene in detail')} checked={refine} onChange={setRefine} />
            <Button kind="primary" type="submit" icon={<Sparkles size={16} />} disabled={!ready || !prompt.trim()}>{tr('Create video')}</Button>
          </> : <>
            <div className="field"><span className="field-label">{tr('Video')}</span><Button onClick={() => void pick('video').then((p) => p && setInput(p))}>{input ? input.split('\\').at(-1) : tr('Choose file')}</Button></div>
            <div className="two"><Field label={tr('Start (sec)')}><input inputMode="decimal" value={start} onChange={(e) => setStart(e.target.value)} /></Field><Field label={tr('End (sec)')}><input inputMode="decimal" placeholder={tr('to the end')} value={end} onChange={(e) => setEnd(e.target.value)} /></Field></div>
            <div className="two"><Field label={tr('Width')}><select value={width} onChange={(e) => setWidth(e.target.value)}><option value="0">{tr('Original')}</option><option value="1920">1920</option><option value="1280">1280</option><option value="640">640</option></select></Field><Field label={tr('Speed')}><select value={speed} onChange={(e) => setSpeed(e.target.value)}>{['0.25', '0.5', '1', '1.5', '2', '4'].map((s) => <option key={s} value={s}>{Number(s).toLocaleString(locale())}×</option>)}</select></Field></div>
            <Segmented label={tr('File type')} value={out} onChange={setOut} options={[{ value: 'mp4', label: 'MP4' }, { value: 'webm', label: 'WebM' }, { value: 'gif', label: 'GIF' }]} />
            <Toggle label={tr('Remove sound')} checked={mute} onChange={setMute} />
            <Button kind="primary" type="submit" icon={<Scissors size={16} />} disabled={!input}>{tr('Edit')}</Button>
          </>}
        </form>
        <div className="results"><Jobs kinds={['video']} /><Gallery kind="video" empty={tr('Your videos appear here and are saved in {path}.', { path: 'Documents\\Cubix\\video' })} extra={(m) => <Button icon={<Scissors size={16} />} onClick={() => void act(pathOf(m)).then((p) => { if (p) { setInput(p); setTab('edit') } })}>{tr('Edit')}</Button>} /></div>
      </div>
    </Page>
  )
}

const STYLES = ['Lo-fi hip hop, mellow piano, vinyl crackle', 'Epic orchestral score, strings, brass, choir', 'Deep house, warm bass, soft vocals chops', 'Acoustic folk, fingerpicked guitar, intimate', 'Synthwave, analog synths, driving drums', 'Jazz trio, brushed drums, walking bass', 'Metal, heavy guitars, double kick', 'Ambient drone, wide pads, slow evolution']
export function MusicView(): ReactNode {
  const ready = useReady('music')
  const [prompt, setPrompt] = useState(''), [lyrics, setLyrics] = useState(''), [inst, setInst] = useState(true), [seconds, setSeconds] = useState(60), [bpm, setBpm] = useState(''), [format, setFormat] = useState<'mp3' | 'wav' | 'flac' | 'ogg'>('mp3')
  return (
    <Page title={tr('Music')} lead={tr('Songs with or without vocals, plus simple sound effects.')}>
      <NeedInstall feature="music" name={tr('Music generation')} />
      <div className="studio">
        <form className="panel" onSubmit={(e) => { e.preventDefault(); void act(api('media.music', { prompt: prompt.trim(), lyrics, instrumental: inst, seconds, seed: -1, bpm: Number(bpm) || 0, format })) }}>
          <Field label={tr('Style, instruments, mood')}><textarea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Lo-fi hip hop, mellow piano, vinyl crackle" /></Field>
          <Field label={tr('Preset')}><select value="" onChange={(e) => setPrompt(e.target.value)}><option value="" disabled>{tr('Choose a style')}</option>{STYLES.map((s) => <option key={s}>{s}</option>)}</select></Field>
          <Toggle label={tr('Instrumental only')} checked={inst} onChange={setInst} />
          {!inst && <Field label={tr('Lyrics')} hint={tr('Mark sections with [Verse] and [Chorus].')}><textarea rows={7} value={lyrics} onChange={(e) => setLyrics(e.target.value)} /></Field>}
          <Field label={tr('Length: {n}', { n: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` })}><input type="range" min={10} max={240} step={5} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} /></Field>
          <div className="two"><Field label={tr('Tempo (BPM)')}><input inputMode="numeric" placeholder={tr('Automatic')} value={bpm} onChange={(e) => setBpm(e.target.value.replace(/\D/g, '').slice(0, 3))} /></Field><Field label={tr('File type')}><select value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>{['mp3', 'wav', 'flac', 'ogg'].map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}</select></Field></div>
          <Button kind="primary" type="submit" icon={<Sparkles size={16} />} disabled={!ready || !prompt.trim()}>{tr('Create music')}</Button>
        </form>
        <div className="results"><Jobs kinds={['music']} /><Gallery kind="music" empty={tr('Your music appears here and is saved in {path}.', { path: 'Documents\\Cubix\\music' })} /></div>
      </div>
    </Page>
  )
}

export function AudioView(): ReactNode {
  const stt = useReady('stt'), tts = useReady('tts'), chat = useReady('chat'), voice = useStore((s) => s.settings.voice)
  const [tab, setTab] = useState<'write' | 'speak'>('write'), [text, setText] = useState(''), [speed, setSpeed] = useState(1), [transcript, setTranscript] = useState(''), [busy, setBusy] = useState(false)
  const run = async (p: string | undefined): Promise<void> => { if (!p) return; setBusy(true); const t = await act(api('media.transcribe', p)); setBusy(false); if (t !== undefined) { setTranscript(t); if (!t) toast(tr('No speech was recognized.')) } }
  const rec = useRecorder((d) => { void act(api('files.saveRecording', d)).then(run) }, (m) => toast(m, true))
  const summarize = async (): Promise<void> => {
    const c = await act(api('chats.create', 'chat', null))
    if (!c) return
    const p = await act(api('files.savePasted', new TextEncoder().encode(transcript), 'txt')), r = p ? await act(api('files.attach', c.id, [p])) : undefined
    if (!r) return
    await loadChats(''); await openChat(c.id)
    await act(api('chat.send', c.id, tr('Summarize this transcribed recording: key points, decisions, open items.'), r.attachments, 'low'))
  }
  return (
    <Page title={tr('Voice')} lead={tr('Transcribe and summarize recordings, or have text read aloud.')}>
      <NeedInstall feature="stt" name={tr('Speech recognition')} /><NeedInstall feature="tts" name={tr('Text to speech')} />
      <Segmented label={tr('Section')} value={tab} onChange={setTab} options={[{ value: 'write', label: tr('Transcribe') }, { value: 'speak', label: tr('Read aloud') }]} />
      {tab === 'write' ? (
        <div className="stack">
          <div className="row"><Button kind="primary" disabled={!stt || busy || rec.recording} onClick={() => void pick('audio').then(run)}>{tr('Choose audio or video file')}</Button><Button icon={rec.recording ? <Square size={14} /> : <Mic size={16} />} disabled={!stt || busy} onClick={() => (rec.recording ? rec.stop() : void rec.start())}>{rec.recording ? tr('Stop recording') : tr('Record')}</Button></div>
          <Jobs kinds={['transcribe']} />
          {transcript && <div className="panel"><Md text={transcript.replace(/\n/g, '  \n')} /><div className="row"><Button onClick={() => { void navigator.clipboard.writeText(transcript); toast(tr('Copied')) }}>{tr('Copy')}</Button><Button kind="primary" disabled={!chat} onClick={() => void summarize()}>{tr('Summarize with Qwen4')}</Button></div></div>}
        </div>
      ) : (
        <div className="stack">
          <div className="panel"><Field label={tr('Text')}><textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} /></Field><Field label={tr('Voice style')} hint={tr('Also used for voice chat.')}><select value={voice} onChange={(e) => void saveSettings({ voice: Number(e.target.value) })}>{Array.from({ length: 10 }, (_, i) => <option key={i} value={i}>{tr('Voice {n}', { n: i + 1 })}</option>)}</select></Field><Field label={tr('Speed: {n}', { n: `${speed.toLocaleString(locale())}×` })}><input type="range" min={0.6} max={1.8} step={0.1} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} /></Field><Button kind="primary" disabled={!tts || !text.trim()} onClick={() => void act(api('media.speech', text.trim(), speed))}>{tr('Create audio')}</Button></div>
          <Jobs kinds={['speech']} /><Gallery kind="speech" empty={tr('Your audio appears here.')} />
        </div>
      )}
    </Page>
  )
}
