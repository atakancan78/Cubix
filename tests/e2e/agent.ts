/** Agent, MCP, Dokumente, Bilder verstehen, Gedächtnis mit echtem Qwen4: node tests/e2e/agent.ts <Ablage> <Datenordner> [Testbild] */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Message } from '../../src/shared/types.ts'
import { check, launch } from './app.ts'
const [out, data, picture] = process.argv.slice(2) as [string, string, string?]
const profile = join(out, 'profil-agent'), work = join(out, 'arbeit')
for (const d of [profile, work]) rmSync(d, { recursive: true, force: true })
mkdirSync(work, { recursive: true })
const { app, page, call } = await launch(profile, data)
/** Schickt eine Nachricht und beantwortet Rückfragen, wie es ein Mensch täte. */
async function ask(chatId: string, text: string, paths: string[] = [], decide: 'once' | 'deny' = 'once'): Promise<{ last: string; messages: Message[]; asked: string[] }> {
  const asked: string[] = [], t = Date.now()
  const a = paths.length ? await call('files.attach', chatId, paths) : { attachments: [], errors: [] }
  if (a.errors.length) check(false, 'Anhang', a.errors)
  await call('chat.send', chatId, text, a.attachments, 'low')
  for (;;) {
    await page.waitForTimeout(400)
    const i = await call('app.info')
    for (const p of i.approvals) { asked.push(p.tool); await call('chat.approve', p.id, decide) }
    if (!i.running.includes(chatId)) break
    if (Date.now() - t > 150000) { await call('chat.stop', chatId); check(false, 'Zeitlimit', text.slice(0, 40)); break }
  }
  const messages = await call('chats.messages', chatId), last = messages.at(-1)?.content ?? ''
  console.log(`  ${((Date.now() - t) / 1000).toFixed(1)} s, Rückfragen: ${asked.join(', ') || 'keine'}, Werkzeuge: ${messages.flatMap((m) => m.toolCalls ?? []).map((c) => c.name).join(', ') || 'keine'}`)
  return { last, messages, asked }
}
const p = await call('projects.save', { name: 'Test', instructions: '', folder: work })
const ag = await call('chats.create', 'agent', p.id)
const r1 = await ask(ag.id, 'Erstelle summe.js mit einer Funktion summe(a,b) und teste.js, das summe(2,3) prüft und "TEST OK" ausgibt. Führe teste.js mit node aus und prüfe das Ergebnis.')
check(existsSync(join(work, 'summe.js')) && r1.asked.includes('write_file') && r1.asked.includes('run_command'), 'Agent schreibt, fragt nach und führt aus', r1.last.slice(0, 160))
writeFileSync(join(work, 'defekt.js'), 'function mittel(l) {\n  let s = 0\n  for (let i = 0; i <= l.length; i++) s += l[i]\n  return s / l.length\n}\nif (mittel([2, 4]) !== 3) { console.log("FEHLER", mittel([2, 4])); process.exit(1) }\nconsole.log("KORREKT")\n')
const r2 = await ask(ag.id, 'defekt.js schlägt fehl. Finde den Fehler, behebe ihn und bestätige es durch Ausführen.')
check(/i\s*<\s*l\.length/.test(readFileSync(join(work, 'defekt.js'), 'utf8')) && r2.messages.some((m) => m.role === 'tool' && /KORREKT/.test(m.content)), 'Agent behebt einen Fehler und prüft ihn', r2.last.slice(0, 160))
const r3 = await ask(ag.id, 'Lösche die Datei summe.js.', [], 'deny')
check(existsSync(join(work, 'summe.js')) && r3.asked.length > 0, 'Ablehnung wird beachtet', r3.last.slice(0, 160))
await call('mcp.save', { name: 'testserver', transport: 'stdio', command: process.execPath, args: [resolve('tests/fixtures/mcp-server.mjs')], env: { TEST_TOKEN: 'geheim-4711' }, enabled: true })
for (let i = 0; i < 30 && !(await call('mcp.list'))[0]?.tools?.length; i++) await page.waitForTimeout(500)
const ch = await call('chats.create', 'chat', null)
const r4 = await ask(ch.id, 'Rechne 1234 + 8765 mit dem Werkzeug add aus.')
check(/9\.?999/.test(r4.last) && r4.messages.some((m) => m.role === 'tool' && m.content.includes('9999|geheim-4711')) , 'Qwen4 benutzt ein MCP-Werkzeug', r4.last.slice(0, 120))
writeFileSync(join(out, 'vertrag.txt'), 'Mietvertrag\n' + 'Allgemeine Bestimmungen gelten unverändert fort. '.repeat(3000) + '\nDie Kaution beträgt 1.870 Euro.\n' + 'Schlussbestimmungen bleiben unberührt. '.repeat(3000))
const dc = await call('chats.create', 'chat', null)
const r5 = await ask(dc.id, 'Wie hoch ist die Kaution?', [join(out, 'vertrag.txt')]); check(/1\.?870/.test(r5.last), 'Langes Dokument', r5.last.slice(0, 120))
if (picture) { const vc = await call('chats.create', 'chat', null), r6 = await ask(vc.id, 'Was ist auf dem Bild zu sehen, und welche Farben haben die zwei wichtigsten Dinge?', [picture]); check(/Fahrrad/i.test(r6.last) && /rot/i.test(r6.last) && /blau/i.test(r6.last), 'Bild verstehen', r6.last.slice(0, 160)) }
const mc = await call('chats.create', 'chat', null); await ask(mc.id, 'Merke dir dauerhaft: Mein Hund heißt Bruno.')
const mc2 = await call('chats.create', 'chat', null), r7 = await ask(mc2.id, 'Wie heißt mein Hund?'); check(/Bruno/.test(r7.last), 'Gedächtnis über Chats hinweg', r7.last.slice(0, 100))
const db = Buffer.concat(['cubix.db', 'cubix.db-wal'].map((f) => join(profile, f)).filter(existsSync).map((f) => readFileSync(f)))
check(/"mcp|testserver/.test(db.toString('latin1')), 'MCP-Konfiguration gespeichert')
const cfg = db.toString('latin1'); check(!/TEST_TOKEN["']?\s*[:=]\s*["']?geheim/.test(cfg), 'Zugangsdaten nicht im Klartext in der Konfiguration')
await page.reload(); await page.waitForSelector('.app'); await page.screenshot({ path: join(out, 'agent.png') })
await app.close()
