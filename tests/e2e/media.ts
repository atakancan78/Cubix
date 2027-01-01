/** Medienfunktionen mit echten Modellen: node tests/e2e/media.ts <Ablage> <Datenordner> <bild|video|bildvideo|musik|gesang|sprache> */
import { rmSync, statSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, launch } from './app.ts'
const [out, data, what] = process.argv.slice(2) as [string, string, string]
const profile = join(out, `profil-${what}`); rmSync(profile, { recursive: true, force: true })
const { app, page, call } = await launch(profile, data)
const timed = async <T,>(n: string, p: () => Promise<T>): Promise<T | null> => { const t = Date.now(); try { const r = await p(); console.log(n, ((Date.now() - t) / 1000).toFixed(1), 's'); return r } catch (e) { check(false, n, (e as Error).message.slice(0, 900)); return null } }
const keep = async (id: string, name: string): Promise<string> => { const p = await call('media.path', id); copyFileSync(p, join(out, name)); check(statSync(p).size > 5000, name, `${statSync(p).size} Bytes`); return p }
if (what === 'sprache') {
  await call('setup.install', ['tts'])
  for (let i = 0; i < 60 && !(await call('setup.info')).features.find((f) => f.feature === 'tts')!.ready; i++) await page.waitForTimeout(1000)
  const s = await timed('Sprachausgabe', () => call('media.speech', 'Guten Tag. Cubix läuft vollständig auf diesem Computer. Die Rechnung beträgt zweiundvierzig Euro.', 1))
  if (s) { const p = await keep(s.id, 'sprache.mp3'); const t = await timed('Verschriftlichung', () => call('media.transcribe', p)); check(/Computer/.test(t ?? '') && /42|zweiundvierzig/i.test(t ?? ''), 'Text erkannt', t ?? '') }
}
if (what === 'bild') {
  const a = await timed('Bild aus Text', () => call('media.image', { prompt: 'A red vintage bicycle leaning against a blue wooden door, morning light, photo', width: 1024, height: 1024, seed: 7, format: 'png' }))
  if (a) { const p = await keep(a.id, 'bild.png'); const b = await timed('Bild verändern', () => call('media.image', { prompt: 'Change the bicycle color to bright yellow, keep everything else', width: 1024, height: 1024, seed: 7, format: 'jpg', references: [p] })); if (b) await keep(b.id, 'bild-gelb.jpg') }
}
if (what === 'musik') { const m = await timed('Musik 30 s', () => call('media.music', { prompt: 'Lo-fi hip hop, mellow piano, vinyl crackle, relaxed', lyrics: '', instrumental: true, seconds: 30, seed: 3, bpm: 0, format: 'mp3' })); if (m) await keep(m.id, 'musik.mp3') }
if (what === 'video') {
  const v = await timed('Video 1 s', () => call('media.video', { prompt: 'Ein Papierboot treibt eine verregnete Straße entlang, die Kamera folgt langsam', width: 832, height: 480, seconds: 1, seed: 5, format: 'mp4' }))
  if (v) { const p = await keep(v.id, 'video.mp4'); const e = await timed('Video bearbeiten', () => call('media.editVideo', { input: p, start: 0, end: 0.5, width: 640, speed: 0.5, mute: true, format: 'gif' })); if (e) await keep(e.id, 'video.gif') }
}
if (what === 'gesang') { const m = await timed('Lied mit Gesang 30 s', () => call('media.music', { prompt: 'Upbeat acoustic pop, female vocals, guitar', lyrics: '[Verse]\nMorning light is on the door\nWe are walking to the shore\n[Chorus]\nSing with me, the day is new', instrumental: false, seconds: 30, seed: 4, bpm: 0, format: 'mp3' })); if (m) { const p = await keep(m.id, 'gesang.mp3'); const t = await timed('Verschriftlichung', () => call('media.transcribe', p)); check(/morning|light|door|sing|shore/i.test(t ?? ''), 'Gesang verständlich', t ?? '') } }
if (what === 'bildvideo') { const v = await timed('Bild zu Video 5 s', () => call('media.video', { prompt: 'The camera slowly moves closer to the bicycle, leaves and shadows move in the wind', width: 832, height: 480, seconds: 5, seed: 5, format: 'mp4', image: join(out, 'bild.png') } as never)); if (v) await keep(v.id, 'bildvideo.mp4') }
await app.close()
