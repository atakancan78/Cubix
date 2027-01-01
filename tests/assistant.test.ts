import { readFileSync, writeFileSync } from 'node:fs'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { Assistant } from '../src/main/core/assistant.ts'
import { Database } from '../src/main/core/db.ts'
import type { ChatRequest, Completion } from '../src/main/core/llm.ts'
import { McpHub, parseMcpJson } from '../src/main/core/mcp.ts'
import type { ChatEvent, McpServerConfig } from '../src/shared/types.ts'

let dir: string, db: Database, events: ChatEvent[], hub: McpHub, requests: ChatRequest[], script: ((r: ChatRequest) => Partial<Completion> | Promise<Partial<Completion>>)[], ctx = 60000
const reply = (p: Partial<Completion>): Completion => ({ content: '', reasoning: '', toolCalls: [], finish: 'stop', stats: { promptTokens: 1, outputTokens: 1, tokensPerSecond: 1, ms: 1 }, ...p })
const call = (name: string, args: object, id = name): Partial<Completion> => ({ toolCalls: [{ id, name, arguments: JSON.stringify(args) }] })
let decide: 'once' | 'session' | 'deny' | null
const make = (extra: Partial<ConstructorParameters<typeof Assistant>[0]> = {}): Assistant => {
  const a: Assistant = new Assistant({ studio: null, ...extra,
    db, mcp: hub, workspace: async () => dir, trash: async () => {}, media: () => null, contextTokens: () => ctx,
    emit: (e) => { events.push(e); if (e.type === 'approval' && decide) { const d = decide; setTimeout(() => a.decide(e.approval.id, d)) } },
    llm: { status: { contextTokens: ctx }, chat: async (r) => { if (r.maxTokens === 24) return reply({ content: 'Titel' }); requests.push(r); const s = script.shift(); if (!s) throw new Error('Skript leer'); return reply(await s(r)) } }
  })
  return a
}
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'cubix-as-')); db = new Database(':memory:'); events = []; hub = new McpHub(); requests = []; script = []; decide = 'once'; ctx = 60000 })
afterEach(async () => { await hub.closeAll(); db.close(); await rm(dir, { recursive: true, force: true }) })
const tools = (id: string) => db.messages(id).filter((m) => m.role === 'tool')

test('Agent schreibt nach Zustimmung eine Datei und antwortet', async () => {
  const c = db.createChat('agent', null)
  script = [() => call('write_file', { path: 'a/hallo.txt', content: 'Hallo' }), () => ({ content: 'Fertig' })]
  await make().send(c.id, 'los', [], 'off')
  expect(await readFile(join(dir, 'a/hallo.txt'), 'utf8')).toBe('Hallo')
  expect(events.filter((e) => e.type === 'approval').length).toBe(1)
  expect(db.messages(c.id).map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']); expect(db.chat(c.id)!.title).toBe('Titel')
})
test('Ablehnung verhindert die Aktion', async () => {
  decide = 'deny'; const c = db.createChat('agent', null)
  script = [() => call('write_file', { path: 'x.txt', content: '1' }), () => ({ content: 'ok' })]
  await make().send(c.id, 'los', [], 'off')
  await expect(readFile(join(dir, 'x.txt'))).rejects.toThrow(); expect(tools(c.id)[0]!.isError).toBe(true)
})
test('Sitzungsfreigabe gilt für Schreiben, nie für Befehle', async () => {
  decide = 'session'; const c = db.createChat('agent', null)
  script = [() => call('write_file', { path: '1', content: '' }, 'a'), () => call('write_file', { path: '2', content: '' }, 'b'), () => call('run_command', { command: 'exit 0' }, 'c'), () => call('run_command', { command: 'exit 0' }, 'd'), () => ({ content: 'ok' })]
  await make().send(c.id, 'los', [], 'off')
  expect(events.flatMap((e) => (e.type === 'approval' ? [e.approval.tool] : []))).toEqual(['write_file', 'run_command', 'run_command'])
}, 20000)
test('Chat-Modus hat keinen Zugriff auf Agent-Werkzeuge', async () => {
  const c = db.createChat('chat', null)
  script = [(r) => { expect(r.tools!.map((t) => t.function.name)).not.toContain('run_command'); return call('run_command', { command: 'exit' }) }, () => ({ content: 'ok' })]
  await make().send(c.id, 'x', [], 'off'); expect(tools(c.id)[0]!.content).toContain('There is no tool')
})
test('Abbruch während einer Rückfrage hinterlässt einen gültigen Verlauf', async () => {
  decide = null; const c = db.createChat('agent', null), a = make()
  script = [() => call('run_command', { command: 'exit' })]
  const p = a.send(c.id, 'x', [], 'off'); setTimeout(() => a.stop(c.id), 60); await p
  expect(tools(c.id).map((m) => m.content)).toEqual(['Canceled.']); expect(a.isRunning(c.id)).toBe(false); expect(a.pendingApprovals()).toEqual([])
})
test('Kaputte Parameter werden dem Modell gemeldet', async () => {
  const c = db.createChat('agent', null)
  script = [() => ({ toolCalls: [{ id: '1', name: 'read_file', arguments: '{kaputt' }] }), () => ({ content: 'ok' })]
  await make().send(c.id, 'x', [], 'off'); expect(tools(c.id)[0]!.content).toContain('JSON')
})
test('Langer Verlauf wird zusammengefasst und bleibt im Budget', async () => {
  ctx = 16000; const c = db.createChat('chat', null)
  for (let i = 0; i < 12; i++) db.saveMessage({ id: `m${i}`, chatId: c.id, role: i % 2 ? 'assistant' : 'user', content: `Punkt ${i} ` + 'wort '.repeat(900), createdAt: i })
  script = [(r) => { expect(r.maxTokens).toBe(1500); return { content: 'KURZFASSUNG' } }, (r) => { expect(r.messages[0]!.content).toContain('KURZFASSUNG'); expect(r.messages.length).toBe(2); return { content: 'ok' } }]
  await make().send(c.id, 'Neue Frage', [], 'off'); expect(events.filter((e) => e.type === 'error')).toEqual([]); expect(requests.length).toBe(2)
})
test('Neu generieren ersetzt die letzte Antwort', async () => {
  const c = db.createChat('chat', null), a = make(); script = [() => ({ content: 'eins' }), () => ({ content: 'zwei' })]
  await a.send(c.id, 'x', [], 'off'); await a.regenerate(c.id, 'off'); expect(db.messages(c.id).map((m) => m.content)).toEqual(['x', 'zwei'])
})

const stdio = (p: Partial<McpServerConfig> = {}): McpServerConfig => ({ id: 's', name: 'Test Server', transport: 'stdio', command: process.execPath, args: [resolve('tests/fixtures/mcp-server.mjs')], env: { TEST_TOKEN: 'geheim' }, enabled: true, policies: {}, ...p })
test('MCP über stdio: Werkzeuge, Ressourcen, echter Aufruf durch den Assistenten', async () => {
  hub.register(stdio()); await hub.connect('s'); const st = hub.states()[0]!
  expect(st.error).toBeFalsy(); expect(st.tools.map((t) => t.name)).toEqual(['add', 'fail']); expect(await hub.readResource('s', 'test://notiz')).toBe('Hallo Ressource')
  const c = db.createChat('chat', null)
  script = [(r) => { expect(r.tools!.some((t) => t.function.name === 'mcp_Test_Server_add')).toBe(true); return call('mcp_Test_Server_add', { a: 2, b: 40 }) }, () => ({ content: '42' })]
  await make().send(c.id, '2+40', [], 'off'); expect(tools(c.id)[0]!.content).toBe('42|geheim'); expect(events.some((e) => e.type === 'approval')).toBe(true)
}, 20000)
test('MCP: gesperrte Werkzeuge fehlen, Startfehler werden erklärt', async () => {
  hub.register(stdio({ policies: { add: 'deny', fail: 'allow' } })); await hub.connect('s'); expect(hub.tools().map((t) => t.tool)).toEqual(['fail'])
  hub.register(stdio({ id: 'x', command: 'gibtesnicht-123' })); await hub.connect('x'); expect(hub.states()[1]).toMatchObject({ status: 'error' })
}, 20000)
test('MCP über HTTP', async () => {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js'), { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js')
  let auth: string | undefined
  const srv: Server = createServer((q, s) => { void (async () => { auth = q.headers.authorization; const m = new McpServer({ name: 'h', version: '1' }); m.registerTool('ping', { description: 'p' }, async () => ({ content: [{ type: 'text', text: 'pong' }, { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }] })); const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined } as never); await m.connect(t as never); await t.handleRequest(q, s) })() })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  hub.register({ id: 'h', name: 'Web', transport: 'http', url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/mcp`, headers: { Authorization: 'Bearer t' }, enabled: true, policies: {} })
  await hub.connect('h'); expect(hub.states()[0]!.error).toBeFalsy(); expect(await hub.call('h', 'ping', {}, new AbortController().signal)).toEqual({ text: 'pong\n[picture]', isError: false, images: [{ data: 'iVBORw0KGgo=', mime: 'image/png' }] }); expect(auth).toBe('Bearer t')
  await hub.closeAll(); srv.closeAllConnections(); srv.close()
}, 20000)
test('MCP-JSON wird eingelesen', () => {
  expect(parseMcpJson('{"mcpServers":{"fs":{"command":"npx","args":["-y","x"]},"web":{"url":"https://a.b/mcp"}}}').map((s) => s.transport)).toEqual(['stdio', 'http'])
  expect(() => parseMcpJson('{"mcpServers":{"x":{}}}')).toThrow()
})
test('Aufrufe mit fremden Werkzeugnamen laufen mit den Werkzeugen und Rückfragen von Cubix', async () => {
  const c = db.createChat('agent', null)
  script = [() => call('Write', { file_path: 'a.txt', content: 'x x' }, '1'), () => call('Edit', { file_path: 'a.txt', old_string: 'x', new_string: 'y', replace_all: true }, '2'), () => call('Read', { file_path: 'a.txt' }, '3'), () => ({ content: 'ok' })]
  await make().send(c.id, 'x', [], 'off')
  expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('y y'); expect(tools(c.id).map((m) => !!m.isError)).toEqual([false, false, false]); expect(tools(c.id)[2]!.content).toContain('[Read = read_file]\ny y')
  expect(events.flatMap((e) => (e.type === 'approval' ? [e.approval.tool] : []))).toEqual(['write_file', 'edit_file'])
})
test('Übersetzte Aufrufe umgehen weder Ablehnung noch Chat-Modus', async () => {
  decide = 'deny'; const c = db.createChat('agent', null), d = db.createChat('chat', null)
  script = [() => call('Write', { file_path: 'b.txt', content: 'x' }), () => ({ content: 'ok' }), () => call('Bash', { command: 'exit 0' }), () => ({ content: 'ok' })]
  const a = make(); await a.send(c.id, 'x', [], 'off'); await a.send(d.id, 'x', [], 'off')
  await expect(readFile(join(dir, 'b.txt'))).rejects.toThrow(); expect(tools(c.id)[0]!.isError).toBe(true); expect(tools(d.id)[0]!.content).toContain('There is no tool')
})
test('Eine Antwort darf keine Dateien nennen, die es nicht gibt', async () => {
  const c = db.createChat('agent', null)
  script = [() => ({ content: 'Ich habe `bericht.md` erstellt.' }), (r) => { expect(JSON.stringify(r.messages.at(-1))).toContain('bericht.md'); return call('write_file', { path: 'bericht.md', content: 'x' }) }, () => ({ content: 'Ich habe `bericht.md` erstellt.' })]
  await make().send(c.id, 'x', [], 'off'); expect(await readFile(join(dir, 'bericht.md'), 'utf8')).toBe('x'); expect(script).toEqual([])
})
test('Dreimal derselbe Fehler wird dem Modell als Sackgasse gemeldet', async () => {
  const c = db.createChat('agent', null), same = (): Partial<Completion> => call('read_file', { path: 'fehlt.txt' }, String(Math.random()))
  script = [same, same, same, () => ({ content: 'ok' })]
  await make().send(c.id, 'x', [], 'off'); expect(tools(c.id).map((m) => m.content.includes('STOP'))).toEqual([false, false, true])
})
test('Dateien außerhalb des Projekts gelten nicht als erfunden, wenn ein Werkzeug sie geschrieben hat', async () => {
  const c = db.createChat('agent', null), far = await mkdtemp(join(tmpdir(), 'cubix-far-')), file = join(far, 'wiki', 'log.md')
  script = [() => call('write_file', { path: file, content: 'x' }), () => ({ content: 'Ich habe `wiki/log.md` erstellt.' })]
  await make().send(c.id, 'x', [], 'off'); expect(script).toEqual([]); expect(await readFile(file, 'utf8')).toBe('x')
  expect(db.messages(c.id).some((m) => m.content.includes('Automatic check'))).toBe(false); await rm(far, { recursive: true, force: true })
})
test('Ein geändertes Bild ersetzt im Verlauf nicht die frühere Ansicht', async () => {
  const c = db.createChat('agent', null), file = join(dir, 'a.png'); let n = 0; await writeFile(file, 'ALT')
  const look = (): Partial<Completion> => call('read_file', { path: 'a.png' }, String(n++)), shown = (r: ChatRequest): string => JSON.stringify(r.messages)
  script = [look, () => { writeFileSync(file, 'NEU'); return look() }, (r) => { expect(shown(r)).toContain('data:ALT'); expect(shown(r)).toContain('data:NEU'); return { content: 'ok' } }]
  await make({ picture: (p) => `data:${readFileSync(p, 'utf8')}`, keepPicture: async (p) => { const to = join(dir, `0123456789abcde${n}-a.png`); await copyFile(p, to); return to } }).send(c.id, 'x', [], 'off'); expect(script).toEqual([])
})
test('read_file zeigt bei einem Ordner dessen Inhalt', async () => {
  const c = db.createChat('agent', null); await writeFile(join(dir, 'x.txt'), '1')
  script = [() => call('read_file', { path: '.' }), () => ({ content: 'ok' })]
  await make().send(c.id, 'x', [], 'off'); expect(tools(c.id)[0]!.content).toContain('x.txt'); expect(tools(c.id)[0]!.isError).toBeFalsy()
})
