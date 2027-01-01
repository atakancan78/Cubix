import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { extractText } from '../src/main/core/documents.ts'
import { audioPart, framesFor, parseSteps, silent } from '../src/main/core/media.ts'
import { matchColors, measureWav, songFilter } from '../src/main/core/polish.ts'
import { speakable } from '../src/main/core/speakable.ts'

let dir: string
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'cubix-media-')) })
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

test('Bildanzahl hat immer die Form 4n+1 und bleibt im Rahmen', () => {
  for (const s of [0, 1, 2.3, 5, 99]) { const n = framesFor(s, 24); expect(n % 4).toBe(1); expect(n).toBeGreaterThanOrEqual(25); expect(n).toBeLessThanOrEqual(121) }
})
test('Fortschritt aus der Engine-Ausgabe', () => { expect(parseSteps('  |=====>   | 2/4 - 3.10s/it')).toEqual({ done: 2, total: 4 }); expect(parseSteps('loading tensors')).toBeNull() })
test('Audio aus mehrteiliger Antwort', () => {
  const audio = Buffer.from([0x52, 0x49, 0x46, 0x46, 13, 10, 0, 255])
  const body = Buffer.concat([Buffer.from('--b1\r\nContent-Type: application/json\r\n\r\n{}\r\n--b1\r\nContent-Type: audio/wav\r\n\r\n'), audio, Buffer.from('\r\n--b1--\r\n')])
  expect(audioPart(body, 'multipart/mixed; boundary=b1').equals(audio)).toBe(true)
  expect(audioPart(audio, 'audio/wav').equals(audio)).toBe(true)
})
test('Stille wird erkannt', async () => {
  const wav = (v: number): Buffer => { const b = Buffer.alloc(44 + 32000); b.write('RIFF', 0); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(32000, 40); for (let i = 0; i < 16000; i++) b.writeInt16LE(i % 2 ? v : -v, 44 + i * 2); return b }
  await writeFile(join(dir, 's.wav'), wav(0)); await writeFile(join(dir, 'l.wav'), wav(9000))
  expect(await silent(join(dir, 's.wav'))).toBe(true); expect(await silent(join(dir, 'l.wav'))).toBe(false)
})
test('Text zum Vorlesen', () => {
  expect(speakable('Das kostet 1.250,50 €, z. B. für 25 % mehr.')).toBe('Das kostet 1250 Euro 50, zum Beispiel für 25 Prozent mehr.')
  expect(speakable('Am 31.12.2026 sind es 3,5 Grad und 2.000.000 Leute.')).toBe('Am 31.12.2026 sind es 3 Komma 5 Grad und 2000000 Leute.')
  expect(speakable('Version 1.250 costs $5')).toBe('Version 1.250 costs $5')
  for (const t of ['I am 50% sure that 1,250 people die.', 'Son las 3,5 horas y es el 20 % más.', 'Il y a 25 % des gens à 3,5 km.', 'São 25 % de um total de 1.250.']) expect(speakable(t)).toBe(t)
})
test('Word-Dokument', async () => {
  const z = new JSZip()
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  z.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  z.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Kündigungsfrist: drei Monate</w:t></w:r></w:p></w:body></w:document>')
  await writeFile(join(dir, 'v.docx'), await z.generateAsync({ type: 'nodebuffer' }))
  expect(await extractText(join(dir, 'v.docx'))).toContain('Kündigungsfrist: drei Monate')
})
test('Lied endet ohne Stille und ohne Übersteuerung', async () => {
  const rate = 8000, b = Buffer.alloc(44 + rate * 2 * 4); b.write('RIFF', 0); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.write('data', 36); b.writeUInt32LE(rate * 8, 40)
  for (let i = 0; i < rate * 3; i++) b.writeInt16LE(i % 2 ? 32767 : -32767, 44 + i * 2)
  await writeFile(join(dir, 'e.wav'), b)
  const m = await measureWav(join(dir, 'e.wav'))
  expect(m.end).toBeCloseTo(3, 1); expect(m.total).toBeCloseTo(4, 2); expect(m.peak).toBeGreaterThan(0.99)
  expect(songFilter(m, 3, false)).toMatch(/^atrim=0:3\.250,.*volume=0\.84/)
  expect(songFilter({ end: 36, total: 36, peak: 1 }, 30, false)).toMatch(/^atrim=0:30\.000,afade=t=out:st=27/)
  expect(songFilter({ end: 36, total: 36.5, peak: 1 }, 30, true)).toMatch(/^atrim=0:36\.250/)
})
test('Farben folgen dem Startbild', async () => {
  const w = 16, h = 16, n = w * h * 3, frame = (base: number, amp: number): Buffer => Buffer.from(Array.from({ length: n }, (_, i) => base + (i % 2 ? amp : -amp)))
  await writeFile(join(dir, 'a.yuv'), Buffer.concat([frame(130, 20), ...Array.from({ length: 20 }, () => frame(100, 30))]))
  expect(await matchColors(join(dir, 'a.yuv'), join(dir, 'b.yuv'), w, h, true)).toBe(21)
  const o = await readFile(join(dir, 'b.yuv'))
  expect(o.length).toBe(n * 21); for (const f of [0, 3, 20]) { expect(Math.abs(o[f * n]! - 110)).toBeLessThan(3); expect(Math.abs(o[f * n + 1]! - 150)).toBeLessThan(3) }
})
