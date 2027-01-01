/** Downloads components with the app's downloader: node scripts/fetch-component.ts <data dir> <id> [...] */
import { readFileSync } from 'node:fs'
import { ComponentStore } from '../src/main/core/downloader.ts'
import type { Component } from '../src/shared/catalog.ts'

const [root, ...ids] = process.argv.slice(2)
const catalog = JSON.parse(readFileSync(new URL('../resources/catalog.json', import.meta.url), 'utf8')) as Component[]
const store = new ComponentStore(root!)
for (const id of ids) {
  const c = catalog.find((x) => x.id === id)
  if (!c) throw new Error(`Unbekannte Komponente: ${id}`)
  let last = 0
  await store.install(c, { onProgress: (p) => {
    if (Date.now() - last < 5000 && p.phase !== 'done') return
    last = Date.now()
    console.log(id, p.phase, `${((p.received / p.total) * 100).toFixed(1)}%`, `${(p.bytesPerSecond / 1e6).toFixed(0)} MB/s`)
  } })
}
