import { tr } from '../../shared/i18n.ts'
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'

export const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif']
export const AUDIO_EXT = ['.mp3', '.wav', '.m4a', '.flac', '.ogg', '.opus', '.webm', '.aac', '.wma', '.mp4', '.mkv', '.mov']
const MAX_BYTES = 200 << 20

export const kindOf = (path: string): 'image' | 'audio' | 'document' => {
  const e = extname(path).toLowerCase()
  return IMAGE_EXT.includes(e) ? 'image' : AUDIO_EXT.includes(e) ? 'audio' : 'document'
}

async function pdf(data: Buffer): Promise<string> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: new Uint8Array(data), useSystemFonts: true, isEvalSupported: false, verbosity: 0 } as Parameters<typeof getDocument>[0])
  const doc = await task.promise
  const pages: string[] = []
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent()
      let text = ''
      for (const it of content.items) if ('str' in it) text += it.str + (it.hasEOL ? '\n' : it.str.endsWith(' ') ? '' : ' ')
      pages.push(`[Page ${i}]\n${text.trim()}`)
    }
  } finally { await task.destroy() }
  if (!pages.some((p) => p.replace(/^\[Seite \d+\]/, '').trim())) throw new Error(tr('The PDF contains no text (probably a scan). Attach the pages as images so Cubix can read them.'))
  return pages.join('\n\n')
}

async function docx(data: Buffer): Promise<string> {
  const mammoth = (await import('mammoth')).default
  const html = (await mammoth.convertToHtml({ buffer: data }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) })).value
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" }
  return html
    .replace(/<h([1-6])[^>]*>/g, (_, n: string) => '\n' + '#'.repeat(Number(n)) + ' ')
    .replace(/<li>/g, '\n- ').replace(/<\/t[dh]>/g, ' | ').replace(/<\/(p|h\d|tr|ul|ol|table)>|<br ?\/?>/g, '\n')
    .replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_, e: string) => entities[e]!).replace(/\n{3,}/g, '\n\n').trim()
}

async function xlsx(data: Buffer): Promise<string> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(data as unknown as ArrayBuffer)
  const out: string[] = []
  const show = (v: unknown): string => {
    if (v === null || v === undefined) return ''
    if (v instanceof Date) return v.toISOString().slice(0, 10)
    if (typeof v === 'object') {
      const o = v as { formula?: string; sharedFormula?: string; result?: unknown; text?: unknown; richText?: { text: string }[]; error?: string }
      if (o.richText) return o.richText.map((t) => t.text).join('')
      if (o.formula || o.sharedFormula) return `${show(o.result)} (=${o.formula ?? o.sharedFormula})`
      return o.error ?? show(o.text)
    }
    return String(v)
  }
  wb.eachSheet((ws) => {
    out.push(`[Sheet ${ws.name}: ${ws.rowCount} rows, ${ws.columnCount} columns]`)
    ws.eachRow((row, n) => {
      const cells: string[] = []
      row.eachCell({ includeEmpty: true }, (c) => cells.push(show(c.value).replace(/\s*\n\s*/g, ' ')))
      out.push(`${n}: ${cells.join(' | ')}`)
    })
  })
  return out.join('\n')
}

function text(data: Buffer, name: string): string {
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString('utf16le')
  if (data.subarray(0, 8192).includes(0)) throw new Error(tr('The file type of "{name}" is not supported.', { name }))
  const s = new TextDecoder('utf-8').decode(data)
  return s.includes('\uFFFD') ? new TextDecoder('windows-1252').decode(data) : s
}

export async function extractText(path: string): Promise<string> {
  const name = basename(path)
  if ((await stat(path)).size > MAX_BYTES) throw new Error(tr('"{name}" is larger than 200 MB.', { name }))
  const data = await readFile(path)
  switch (extname(path).toLowerCase()) {
    case '.pdf': return pdf(data)
    case '.docx': return docx(data)
    case '.xlsx': case '.xlsm': return xlsx(data)
    case '.doc': case '.xls': throw new Error(tr('"{name}" uses the old Office format. Save the file as .docx or .xlsx.', { name }))
    default: return text(data, name)
  }
}

/** Splits text at paragraph or line breaks where possible, with some overlap for search. */
export function splitText(input: string, size = 6000): string[] {
  const parts: string[] = []
  let at = 0
  while (at < input.length) {
    let end = Math.min(input.length, at + size)
    if (end < input.length) {
      const window = input.slice(at + size * 0.6, end)
      const cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf('. '))
      if (cut > 0) end = at + Math.floor(size * 0.6) + cut + 1
    }
    parts.push(input.slice(at, end))
    at = end
  }
  return parts
}
