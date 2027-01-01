import { readFile, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Component } from '../../shared/catalog.ts'
import { ComponentStore } from '../core/downloader.ts'

/**
 * Called by the uninstaller. Removes exactly the components of the catalog and never a whole folder:
 * the user may have picked a location that also holds other files.
 */
export async function removeDownloads(userData: string, catalogFile: string, fallback: string): Promise<number> {
  const catalog = JSON.parse(await readFile(catalogFile, 'utf8')) as Component[]
  const dataDir = await readFile(join(userData, 'location.json'), 'utf8').then((t) => (JSON.parse(t) as { dataDir: string }).dataDir, () => fallback)
  const store = new ComponentStore(dataDir)
  for (const c of catalog) await rm(store.dir(c), { recursive: true, force: true, maxRetries: 3, retryDelay: 300 })
  for (const d of [join(dataDir, 'engines'), join(dataDir, 'models'), dataDir]) await rmdir(d).catch(() => {}) // only works when empty
  return catalog.length
}
