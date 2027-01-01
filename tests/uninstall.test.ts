import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { removeDownloads } from '../src/main/services/uninstall.ts'

test('the uninstaller removes only components of the catalog', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cubix-un-')), data = join(root, 'data')
  for (const f of ['models/whisper-turbo/a.bin', 'engines/ffmpeg/bin/x.exe', 'models/my-own/keep.txt', 'holiday.jpg']) { await mkdir(join(data, f, '..'), { recursive: true }); await writeFile(join(data, f), 'x') }
  await writeFile(join(root, 'location.json'), JSON.stringify({ dataDir: data }))
  await removeDownloads(root, 'resources/catalog.json', join(root, 'other'))
  expect(existsSync(join(data, 'models/whisper-turbo'))).toBe(false); expect(existsSync(join(data, 'engines'))).toBe(false)
  expect(existsSync(join(data, 'models/my-own/keep.txt'))).toBe(true); expect(existsSync(join(data, 'holiday.jpg'))).toBe(true)
  await rm(join(data, 'models/my-own'), { recursive: true }); await rm(join(data, 'holiday.jpg'))
  await removeDownloads(root, 'resources/catalog.json', join(root, 'other')); expect(existsSync(data)).toBe(false)
  await rm(root, { recursive: true, force: true })
})
