import { tr } from '../../shared/i18n.ts'
import type { Feature } from '../../shared/catalog.ts'
import type { Hardware } from '../../shared/types.ts'

export interface Plan {
  components: Partial<Record<Feature, string[]>>
  backend: 'cuda' | 'vulkan' | 'cpu'
  contextTokens: number
  warnings: string[]
}

/** Main weights in GB; the 11.5 GB n-gram table stays on disk. */
const QUANTS: { id: string; needGB: number }[] = [
  { id: 'qwen4-ud-q6-k-xl', needGB: 30.5 },
  { id: 'qwen4-ud-q5-k-xl', needGB: 27.9 },
  { id: 'qwen4-ud-q4-k-xl', needGB: 25.1 },
  { id: 'qwen4-ud-q3-k-xl', needGB: 19.4 },
  { id: 'qwen4-ud-q2-k-xl', needGB: 16.2 },
  { id: 'qwen4-ud-iq2-s', needGB: 14.1 },
  { id: 'qwen4-ud-iq1-m', needGB: 11.5 }
]

/** Picks engine build, quantization and context size for the hardware. The language model is always Qwen4-35B-A3B. */
export function planFor(hw: Hardware): Plan {
  const gpu = hw.gpus[0]
  const vram = gpu?.vramGB ?? 0
  const warnings: string[] = []
  const driver = parseInt(gpu?.driver ?? '0', 10)
  const nvidia = gpu?.vendor === 'nvidia' && vram >= 4
  const backend: Plan['backend'] = nvidia && driver >= 528 ? 'cuda' : gpu && vram >= 2 ? 'vulkan' : 'cpu'
  const llama = backend === 'cuda' ? (driver >= 580 ? 'llama-cuda13' : 'llama-cuda12') : backend === 'vulkan' ? 'llama-vulkan' : 'llama-cpu'

  // Windows, Cubix and other programs need memory of their own; video memory only counts on a dedicated card.
  const usableRam = Math.max(0, hw.ramGB - 7)
  const usableVram = vram >= 4 ? Math.max(0, vram - 2.5) : 0
  const budget = usableRam + usableVram
  const fits = QUANTS.filter((q) => q.needGB <= budget)
  // More than 4 bits only pays off when the model fits entirely into video memory.
  const pick = fits.find((q) => q.needGB <= 25.1 || q.needGB <= usableVram) ?? QUANTS.at(-1)!
  if (!fits.length) warnings.push(tr('This computer has less memory than even the smallest version of Qwen4 needs. Answers will be very slow, or the model will not start.'))
  else if (pick.needGB < 16) warnings.push(tr('Because memory is limited, a strongly compressed version of Qwen4 is used. Answer quality is noticeably lower.'))
  const spare = budget - pick.needGB
  const contextTokens = spare > 20 && usableVram > 18 ? 131072 : spare > 8 ? 65536 : spare > 3 ? 32768 : 16384

  const sd = backend === 'cuda' ? 'sd-cuda' : backend === 'vulkan' ? 'sd-vulkan' : 'sd-cpu'
  if (backend === 'cpu') warnings.push(tr('No suitable graphics card was found. Images, music and especially videos take very long on the processor.'))
  else if (vram < 7.5) warnings.push(tr('With less than 8 GB of video memory, video generation is very slow or fails.'))
  return {
    backend, contextTokens, warnings,
    components: {
      chat: [llama, pick.id],
      stt: ['whisper-cpu', 'whisper-turbo', 'ffmpeg'],
      tts: ['tts-supertonic'],
      image: [sd, vram >= 10 ? 'flux2-klein-q8' : 'flux2-klein-q4', 'ffmpeg'],
      video: [sd, 'fastwan-5b', 'ffmpeg'],
      music: ['ace-step-15', 'ffmpeg'],
      materials: ['material-maker'],
      graph: ['python', 'graphify']
    }
  }
}
