import { tr } from '../../shared/i18n.ts'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { nativeImage } from 'electron'
import type { Attachment } from '../../shared/types.ts'
import type { Database } from '../core/db.ts'
import { extractText, IMAGE_EXT, kindOf, splitText } from '../core/documents.ts'

/** Takes attachments: copies images, reads documents, transcribes recordings. */
export async function attachFiles(db: Database, dir: string, chatId: string, paths: string[], transcribe: (p: string) => Promise<string>): Promise<{ attachments: Attachment[]; errors: string[] }> {
  const attachments: Attachment[] = [], errors: string[] = []
  for (const p of paths.slice(0, 20)) {
    const name = basename(p), kind = kindOf(p)
    try {
      if (kind === 'image') {
        const to = join(dir, `${randomUUID()}.png`)
        await mkdir(dir, { recursive: true })
        const img = nativeImage.createFromBuffer(await readFile(p))
        if (img.isEmpty()) { // pass on formats Electron cannot decode unchanged
          const raw = to.replace(/png$/, extname(p).slice(1).toLowerCase())
          await copyFile(p, raw)
          attachments.push({ id: randomUUID(), name, kind, path: raw })
          continue
        }
        const { width, height } = img.getSize(), s = Math.min(1, 1600 / Math.max(width, height))
        await writeFile(to, (s < 1 ? img.resize({ width: Math.round(width * s), height: Math.round(height * s), quality: 'best' }) : img).toPNG())
        attachments.push({ id: randomUUID(), name, kind, path: to })
      } else {
        const text = kind === 'audio' ? `Transcribed recording:\n${(await transcribe(p)) || '(no speech recognized)'}` : await extractText(p)
        if (!text.trim()) throw new Error(tr('The file contains no text.'))
        const d = db.addDocument(name, splitText(text), { chatId })
        attachments.push({ id: randomUUID(), name, kind, documentId: d.id, chars: d.chars })
      }
    } catch (e) { errors.push(`${name}: ${(e as Error).message}`) }
  }
  return { attachments, errors }
}
export const IMAGE_FILTER = IMAGE_EXT.map((e) => e.slice(1))
