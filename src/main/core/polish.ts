import { open } from 'node:fs/promises'
import type { ApiContent, ChatRequest, Completion } from './llm.ts'

/** Where a song really ends: seconds until the last audible sound, plus the highest sample (0 to 1). 16-bit WAV. */
export async function measureWav(file: string): Promise<{ end: number; total: number; peak: number }> {
  const fh = await open(file)
  try {
    const head = Buffer.alloc(4096), n = (await fh.read(head, 0, head.length, 0)).bytesRead
    let at = 12, channels = 2, rate = 48000, size = 0
    while (at + 8 <= n) {
      const id = head.toString('latin1', at, at + 4), len = head.readUInt32LE(at + 4)
      if (id === 'fmt ') { channels = head.readUInt16LE(at + 10); rate = head.readUInt32LE(at + 12) }
      if (id === 'data') { at += 8; size = len; break }
      at += 8 + len + (len % 2)
    }
    if (!size) throw new Error('Not a readable WAV file')
    size = Math.min(size, (await fh.stat()).size - at)
    const block = Math.round(rate / 20) * channels * 2, buf = Buffer.alloc(block)
    let end = 0, peak = 0
    for (let pos = 0; pos < size; pos += block) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(block, size - pos), at + pos)
      if (!bytesRead) break
      let sum = 0
      for (let i = 0; i + 1 < bytesRead; i += 2) { const v = buf.readInt16LE(i) / 32768; sum += v * v; if (Math.abs(v) > peak) peak = Math.abs(v) }
      if (Math.sqrt(sum / (bytesRead / 2)) > 0.004) end = (pos + bytesRead) / (rate * channels * 2) // -48 dB
    }
    return { end, total: size / (rate * channels * 2), peak }
  } finally { await fh.close() }
}

/** ffmpeg filter: no silence at the end, no clipping. Lyrics are never cut off. */
export function songFilter(m: { end: number; total: number; peak: number }, seconds: number, vocals: boolean): string {
  const parts: string[] = []
  const natural = vocals || m.end <= seconds + 2 // a real ending is worth two extra seconds
  const length = m.end <= 0 ? m.total : natural ? Math.min(m.total, m.end + 0.25) : seconds
  const fade = natural ? 0.2 : Math.min(3, seconds / 5)
  parts.push(`atrim=0:${length.toFixed(3)}`, `afade=t=out:st=${Math.max(0, length - fade).toFixed(3)}:d=${fade.toFixed(3)}`)
  if (m.peak > 0) parts.push(`volume=${Math.min(4, 0.84 / m.peak).toFixed(4)}`) // -1.5 dB leaves room for MP3
  return parts.join(',')
}

const stats = (b: Buffer, from: number, to: number): [number, number] => {
  let s = 0, q = 0, n = 0
  for (let i = from; i < to; i += 7) { const v = b[i]!; s += v; q += v * v; n++ }
  const m = s / n
  return [m, Math.sqrt(Math.max(0, q / n - m * m))]
}
const SETTLED = 8

/**
 * The fast video model changes brightness and color within the first frames and then stays there.
 * With a start image all frames are matched to it, otherwise the first frames to the settled ones.
 * Input and output are raw yuv444p frames. Later, intended changes remain: from frame 8 on one fixed correction applies.
 */
export async function matchColors(input: string, output: string, width: number, height: number, toFirst: boolean): Promise<number> {
  const plane = width * height, size = plane * 3, inp = await open(input), out = await open(output, 'w')
  try {
    const frames = Math.floor((await inp.stat()).size / size), buf = Buffer.alloc(size)
    const read = async (i: number): Promise<[number, number][]> => { await inp.read(buf, 0, size, i * size); return [0, 1, 2].map((p) => stats(buf, p * plane, (p + 1) * plane)) }
    if (!frames) return 0
    const first = await read(0), settled: [number, number][] = [[0, 0], [0, 0], [0, 0]]
    const from = Math.min(SETTLED, frames - 1), to = Math.min(frames, from + 9)
    for (let i = from; i < to; i++) (await read(i)).forEach((s, p) => { settled[p]![0] += s[0] / (to - from); settled[p]![1] += s[1] / (to - from) })
    const target = toFirst ? first : settled
    for (let i = 0; i < frames; i++) {
      const own = await read(i)
      if (!(toFirst ? i === 0 : i >= SETTLED)) for (let p = 0; p < 3; p++) {
        const [m, s] = i >= SETTLED ? settled[p]! : own[p]!, [tm, ts] = target[p]!
        const gain = Math.min(1.6, Math.max(0.6, ts / Math.max(1, s))), lut = Uint8Array.from({ length: 256 }, (_, v) => Math.min(255, Math.max(0, Math.round((v - m) * gain + tm))))
        for (let k = p * plane; k < (p + 1) * plane; k++) buf[k] = lut[buf[k]!]!
      }
      await out.write(buf, 0, size, i * size)
    }
    return frames
  } finally { await inp.close(); await out.close() }
}

const SCENE = `You write the scene description for a small video model. It only draws what is written, so be concrete.
Write ONE English paragraph of 80 to 120 words, plain text, nothing else.
Order: main subject with size, material, shape and color; what it does; surroundings; light; camera movement; look.
- Keep exactly what the user wants. Say clearly what an unusual thing really is (a paper boat: a small origami boat folded from white paper, as long as a hand).
- Do not add people, text, logos or events the user did not ask for.
- One continuous shot, one simple motion. No cuts.`
const FROM_IMAGE = `
The video starts with the attached image. Describe precisely what is visible in it: every important object with its exact shape, parts, material, condition and colors, the background and the light. Then the motion the user wants. End with: everything else stays unchanged, natural colors like in the image.`

/** Qwen4 turns a short idea into the detailed description the video model needs. Falls back to the original text. */
export async function describeScene(chat: (r: ChatRequest) => Promise<Completion>, prompt: string, image: string | undefined, signal: AbortSignal): Promise<string> {
  const text = `What the user wants:\n${prompt}`
  const content: ApiContent = image ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: image } }] : text
  try {
    const r = await chat({ effort: 'off', maxTokens: 320, signal, messages: [{ role: 'system', content: SCENE + (image ? FROM_IMAGE : '') }, { role: 'user', content }] })
    const out = r.content.replace(/\s+/g, ' ').trim()
    return out.length > prompt.length / 2 && out.length > 80 ? out : prompt
  } catch (e) { if (signal.aborted) throw e; return prompt }
}
