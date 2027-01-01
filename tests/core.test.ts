import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { Database, ftsQuery } from '../src/main/core/db.ts'
import { extractText, splitText } from '../src/main/core/documents.ts'
import { Gate } from '../src/main/core/gate.ts'
import { parseNvidiaSmi } from '../src/main/core/hardware.ts'
import { planFor } from '../src/main/core/planner.ts'
import { htmlToText, isPrivateAddress, locate, runCommand } from '../src/main/core/tools.ts'
import type { Hardware, Message } from '../src/shared/types.ts'
import catalog from '../resources/catalog.json'

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'cubix-core-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('Hardware-Planung', () => {
  const hw = (ramGB: number, vramGB: number, vendor: 'nvidia' | 'amd' | 'intel' = 'nvidia', driver = '621.47'): Hardware => ({ cpu: '', cores: 8, ramGB, gpus: vramGB ? [{ name: '', vendor, vramGB, driver }] : [] })
  test('wählt passende Stufen', () => {
    expect(planFor(hw(64, 16)).components.chat).toEqual(['llama-cuda13', 'qwen4-ud-q4-k-xl'])
    expect(planFor(hw(32, 12)).components.chat![1]).toBe('qwen4-ud-q4-k-xl')
    expect(planFor(hw(16, 8)).components.chat![1]).toBe('qwen4-ud-iq2-s')
    expect(planFor(hw(64, 48)).components.chat![1]).toBe('qwen4-ud-q6-k-xl')
    expect(planFor(hw(64, 16, 'nvidia', '560.10')).components.chat![0]).toBe('llama-cuda12')
    expect(planFor(hw(32, 16, 'amd')).backend).toBe('vulkan')
    expect(planFor(hw(32, 0)).backend).toBe('cpu')
    expect(planFor(hw(8, 0)).warnings.length).toBeGreaterThan(0)
  })
  test('jede geplante Komponente steht im Katalog', () => {
    const ids = new Set(catalog.map((c) => c.id))
    for (const r of [8, 16, 32, 64, 128]) for (const v of [0, 4, 8, 12, 16, 24, 48]) for (const g of ['nvidia', 'amd', 'intel'] as const)
      for (const list of Object.values(planFor(hw(r, v, g)).components)) for (const id of list!) expect(ids.has(id), id).toBe(true)
  })
  test('Katalog ist vollständig und gepinnt', () => {
    for (const c of catalog) for (const f of c.files) { expect(f.sha256).toMatch(/^[0-9a-f]{64}$/); expect(f.size).toBeGreaterThan(0); expect(f.url).toMatch(/^https:\/\/(huggingface\.co\/.+\/resolve\/[0-9a-f]{40}\/|github\.com\/|files\.pythonhosted\.org\/packages\/)/) }
  })
  test('liest nvidia-smi', () => expect(parseNvidiaSmi('NVIDIA GeForce RTX 4060 Ti, 16380, 621.47\r\n')[0]).toMatchObject({ driver: '621.47', vendor: 'nvidia' }))
})

describe('Datenbank', () => {
  const msg = (chatId: string, id: string, content: string, role: Message['role'] = 'user'): Message => ({ id, chatId, role, content, createdAt: 1 })
  test('Chats, Suche, Kürzen, Löschen', () => {
    const db = new Database(join(dir, 'a.db'))
    const c = db.createChat('chat', null), d = db.createChat('agent', null)
    db.saveMessage(msg(c.id, '1', 'Wie backe ich Käsekuchen?')); db.saveMessage({ ...msg(c.id, '2', 'Mit Quark.', 'assistant'), toolCalls: [{ id: 'x', name: 'y', arguments: '{}' }] })
    db.saveMessage(msg(d.id, '3', 'Steuererklärung'))
    expect(db.chats('kasekuch').map((x) => x.id)).toEqual([c.id])
    expect(db.chats('"; DROP TABLE chats; --')).toEqual([])
    expect(db.messages(c.id)[1]!.toolCalls![0]!.id).toBe('x')
    db.saveMessage(msg(c.id, '2', 'Mit Frischkäse.', 'assistant'))
    expect(db.chats('Quark')).toEqual([]); expect(db.chats('Frischkäse').length).toBe(1)
    db.truncateFrom(c.id, '2'); expect(db.messages(c.id).length).toBe(1)
    db.deleteChat(c.id); expect(db.chats('Käsekuchen')).toEqual([])
    db.close()
    const again = new Database(join(dir, 'a.db')); expect(again.chats().length).toBe(1); again.close()
  })
  test('Dokumente sind nur in ihrem Bereich sichtbar', () => {
    const db = new Database(':memory:')
    const p = db.saveProject({ name: 'P', instructions: '', folder: null })
    const a = db.createChat('chat', p.id), b = db.createChat('chat', null)
    const doc = db.addDocument('x.txt', ['Alpha Beta', 'Die Kündigungsfrist beträgt drei Monate'], { projectId: p.id })
    expect(db.visibleDocuments(a.id).map((x) => x.id)).toEqual([doc.id]); expect(db.visibleDocuments(b.id)).toEqual([])
    expect(db.searchDocuments([doc.id], 'Wie lang ist die Kündigungsfrist?')[0]!.part).toBe(2)
    db.wipeContent(); expect(db.chats()).toEqual([]); db.close()
  })
  test('Einstellungen werden geprüft', () => {
    const db = new Database(':memory:')
    expect(db.saveSettings({ theme: 'dark' }).theme).toBe('dark')
    expect(() => db.saveSettings({ theme: 5 } as never)).toThrow(); expect(() => db.saveSettings({ foo: 1 } as never)).toThrow(); db.close()
  })
  test('ftsQuery', () => expect(ftsQuery('a "b* OR')).toBe('"a"* AND "b"* AND "OR"*'))
})

describe('Dokumente', () => {
  test('Excel mit Formeln', async () => {
    const X = (await import('exceljs')).default, wb = new X.Workbook(), ws = wb.addWorksheet('Umsatz')
    ws.addRow(['Monat', 'Euro']); ws.addRow(['Mai', 1200]); ws.getCell('B3').value = { formula: 'SUM(B2:B2)', result: 1200 }
    await wb.xlsx.writeFile(join(dir, 'a.xlsx'))
    const t = await extractText(join(dir, 'a.xlsx')); expect(t).toContain('Umsatz'); expect(t).toContain('Mai | 1200'); expect(t).toContain('=SUM(B2:B2)')
  })
  test('PDF-Text', async () => {
    const s = 'BT /F1 18 Tf 50 700 Td (Rechnung 4711 Betrag 99 Euro) Tj ET'
    const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${s.length}>>stream\n${s}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
    let p = '%PDF-1.4\n'; const off: number[] = []
    objs.forEach((o, i) => { off.push(p.length); p += `${i + 1} 0 obj${o}endobj\n` })
    const x = p.length; p += `xref\n0 6\n0000000000 65535 f \n${off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`
    await writeFile(join(dir, 'a.pdf'), p, 'latin1')
    expect(await extractText(join(dir, 'a.pdf'))).toMatch(/\[Page 1\]\s+Rechnung 4711 Betrag 99 Euro/)
  })
  test('Windows-1252, Binärdateien, Teilen ohne Verlust', async () => {
    await writeFile(join(dir, 'a.txt'), Buffer.from('Gr\xfc\xdfe', 'latin1')); expect(await extractText(join(dir, 'a.txt'))).toBe('Grüße')
    await writeFile(join(dir, 'a.bin'), Buffer.from([1, 0, 2])); await expect(extractText(join(dir, 'a.bin'))).rejects.toThrow('not supported')
    const t = Array.from({ length: 900 }, (_, i) => `Zeile ${i}.`).join('\n'); expect(splitText(t).join('')).toBe(t)
  })
})

describe('Werkzeug-Sicherheit', () => {
  test('erkennt Pfade außerhalb des Arbeitsordners, auch über Verknüpfungen', async () => {
    const w = join(dir, 'ws'); await mkdir(w); await mkdir(join(dir, 'geheim'))
    expect((await locate(w, 'a/b.txt')).inside).toBe(true); expect((await locate(w, '../geheim/x')).inside).toBe(false)
    expect((await locate(w, 'C:\\Windows\\win.ini')).inside).toBe(false); expect((await locate(w, join(dir, 'ws2', 'x'))).inside).toBe(false)
    await symlink(join(dir, 'geheim'), join(w, 'link'), 'junction'); expect((await locate(w, 'link/neu.txt')).inside).toBe(false)
    await expect(locate(w, '\\\\server\\share')).rejects.toThrow()
  })
  test('private Adressen', () => {
    for (const a of ['127.0.0.1', '10.1.1.1', '192.168.0.1', '172.20.0.1', '169.254.169.254', '::1', 'fe80::1', '::ffff:127.0.0.1']) expect(isPrivateAddress(a), a).toBe(true)
    for (const a of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) expect(isPrivateAddress(a), a).toBe(false)
  })
  test('Befehle: Ausgabe, Exitcode, Zeitlimit', async () => {
    const s = new AbortController().signal
    const [ok, slow] = await Promise.all([runCommand('Write-Output "Grüße"; exit 3', dir, 20000, s), runCommand('Start-Sleep 30', dir, 1500, s)])
    expect(ok).toMatchObject({ code: 3, output: 'Grüße' }); expect(slow.timedOut).toBe(true)
  }, 30000)
  test('HTML zu Text', () => expect(htmlToText('<head><title>x</title></head><p>A &amp; B</p><script>alert(1)</script><p>C</p>')).toBe('A & B\nC'))
})

test('Gate: Reihenfolge, Abbruch beim Warten blockiert nicht', async () => {
  const g = new Gate(), log: string[] = [], ac = new AbortController()
  const a = g.run(async () => { await new Promise((r) => setTimeout(r, 40)); log.push('a') })
  const b = g.run(async () => { log.push('b') }, ac.signal); const c = g.run(async () => { log.push('c') })
  ac.abort(new Error('weg')); await expect(b).rejects.toThrow('weg'); await Promise.all([a, c])
  expect(log).toEqual(['a', 'c']); expect(g.busy).toBe(false)
  await writeFile(join(dir, 'x'), ''); expect((await readFile(join(dir, 'x'))).length).toBe(0)
})
