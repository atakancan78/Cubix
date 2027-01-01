/** Separate process for speech: a crash in the native library does not end the app. */
import { createRequire } from 'node:module'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { speakable } from './core/speakable.ts'

interface Tts { generateAsync: (o: object) => Promise<{ samples: Float32Array; sampleRate: number }> }
interface Sherpa { OfflineTts: new (c: object) => Tts; writeWave: (path: string, a: { samples: Float32Array; sampleRate: number }) => void }
interface Request { id: number; dir: string; text: string; out: string; speed: number; voice: number }

const sherpa = createRequire(import.meta.url)('sherpa-onnx-node') as Sherpa
let tts: Tts | null = null

const port = process.parentPort
port.on('message', (e: { data: Request }) => {
  void (async () => {
    const { id, dir, text, out, speed, voice } = e.data
    try {
      if (!tts) {
        const root = existsSync(join(dir, 'tts.json')) ? dir : join(dir, readdirSync(dir).find((d) => existsSync(join(dir, d, 'tts.json'))) ?? '')
        const f = (n: string): string => join(root, n)
        tts = new sherpa.OfflineTts({ model: { supertonic: { durationPredictor: f('duration_predictor.int8.onnx'), textEncoder: f('text_encoder.int8.onnx'), vectorEstimator: f('vector_estimator.int8.onnx'), vocoder: f('vocoder.int8.onnx'), ttsJson: f('tts.json'), unicodeIndexer: f('unicode_indexer.bin'), voiceStyle: f('voice.bin') }, numThreads: 4, provider: 'cpu' } })
      }
      const audio = await tts.generateAsync({ text: speakable(text), enableExternalBuffer: false, generationConfig: { sid: voice, speed, numSteps: 8, silenceScale: 0.2, extra: { lang: 'na' } } })
      sherpa.writeWave(out, { samples: audio.samples, sampleRate: audio.sampleRate })
      port.postMessage({ id })
    } catch (err) { port.postMessage({ id, error: (err as Error).message }) }
  })()
})
