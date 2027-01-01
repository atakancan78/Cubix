import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { ComponentStore, downloadFile, safeJoin } from '../src/main/core/downloader.ts'
import type { Component } from '../src/shared/catalog.ts'

const data = randomBytes(3_000_000)
const sha256 = createHash('sha256').update(data).digest('hex')
let server: Server, dir: string, url: string
let ranges: (string | undefined)[], mode: 'ok' | 'cut' | 'corrupt-once' | '404' | 'no-range' | 'slow'

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cubix-dl-'))
  ranges = []; mode = 'ok'
  let n = 0
  server = createServer((req, res) => {
    n++; ranges.push(req.headers.range)
    if (mode === '404') { res.writeHead(404).end(); return }
    const from = mode === 'no-range' ? 0 : Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0)
    const body = Buffer.from(data.subarray(from))
    if (mode === 'corrupt-once' && n === 1) body[10] = body[10]! ^ 0xff
    res.writeHead(from ? 206 : 200, { 'content-length': body.length })
    if (mode === 'cut' && n < 3) { res.write(body.subarray(0, 1_000_000), () => setTimeout(() => res.destroy(), 30)); return }
    if (mode === 'slow') { res.write(body.subarray(0, 500_000)); return }
    res.end(body)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/f`
})
afterEach(async () => { server.closeAllConnections(); server.close(); await rm(dir, { recursive: true, force: true }) })
const file = () => ({ url, path: 'm.bin', size: data.length, sha256 })
const comp = (): Component => ({ id: 'x', kind: 'model', feature: 'chat', name: 'X', license: 'MIT', source: '', files: [file()] })

test('setzt nach Verbindungsabbrüchen an der richtigen Stelle fort', async () => {
  mode = 'cut'
  const t = join(dir, 'm.bin')
  await downloadFile(file(), t, { retryDelayMs: 1 })
  expect((await readFile(t)).equals(data)).toBe(true)
  expect(ranges[0]).toBeUndefined()
  expect(ranges.slice(1).every((r) => /^bytes=[1-9]/.test(r ?? ''))).toBe(true)
})
test('setzt eine vorhandene Teildatei nach Neustart fort', async () => {
  const t = join(dir, 'm.bin')
  await writeFile(t + '.part', data.subarray(0, 2_000_000))
  await downloadFile(file(), t)
  expect(ranges).toEqual(['bytes=2000000-'])
  expect((await readFile(t)).equals(data)).toBe(true)
})
test('beginnt neu, wenn der Server Range ignoriert', async () => {
  mode = 'no-range'
  const t = join(dir, 'm.bin')
  await writeFile(t + '.part', data.subarray(0, 1000))
  await downloadFile(file(), t)
  expect((await readFile(t)).equals(data)).toBe(true)
})
test('erkennt beschädigte Daten und lädt neu', async () => {
  mode = 'corrupt-once'
  const t = join(dir, 'm.bin')
  await downloadFile(file(), t, { retryDelayMs: 1 })
  expect(ranges.length).toBe(2)
  expect((await readFile(t)).equals(data)).toBe(true)
})
test('meldet dauerhafte Fehler sofort', async () => {
  mode = '404'
  await expect(downloadFile(file(), join(dir, 'm.bin'))).rejects.toThrow('404')
  expect(ranges.length).toBe(1)
})
test('Abbruch behält die Teildatei', async () => {
  mode = 'slow'
  const ac = new AbortController()
  const p = downloadFile(file(), join(dir, 'm.bin'), { signal: ac.signal })
  setTimeout(() => ac.abort(), 300)
  await expect(p).rejects.toThrow()
  expect((await stat(join(dir, 'm.bin.part'))).size).toBeGreaterThan(0)
})
test('hängende Übertragung wird als Fehler erkannt', async () => {
  mode = 'slow'
  await expect(downloadFile(file(), join(dir, 'm.bin'), { stallTimeoutMs: 80, maxAttempts: 1 })).rejects.toThrow(/failed/)
})
test('Komponente: installieren, erkennen, Beschädigung finden, reparieren', async () => {
  const s = new ComponentStore(dir), c = comp()
  expect(await s.isInstalled(c)).toBe(false)
  await s.install(c)
  expect(await s.isInstalled(c)).toBe(true)
  expect(await s.verify(c)).toEqual([])
  const broken = Buffer.from(data); broken[5] = broken[5]! ^ 1
  await writeFile(s.file(c, 'm.bin'), broken)
  expect(await s.verify(c)).toEqual(['m.bin'])
  expect(await s.isInstalled(c)).toBe(false)
  await s.install(c)
  expect(await s.verify(c)).toEqual([])
})
test('verweigert Pfade außerhalb des Zielordners', async () => {
  await mkdir(join(dir, 'a'), { recursive: true })
  expect(() => safeJoin(join(dir, 'a'), '../b')).toThrow()
  expect(() => safeJoin(join(dir, 'a'), 'C:\\Windows\\x')).toThrow()
})
