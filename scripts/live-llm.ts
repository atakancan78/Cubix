/** Checks Qwen4 with the real engine: node scripts/live-llm.ts <data dir> <context> [more llama-server arguments] */
import { join } from 'node:path'
import { Gate } from '../src/main/core/gate.ts'
import { Llm } from '../src/main/core/llm.ts'

const [root, ctx, ...extraArgs] = process.argv.slice(2)
const m = join(root!, 'models', 'qwen4-ud-q4-k-xl')
const llm = new Llm(async () => ({ exe: join(root!, 'engines', 'llama-cuda13', 'llama-server.exe'), model: join(m, 'Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf'), mmproj: join(m, 'mmproj-BF16.gguf'), contextTokens: Number(ctx), backend: 'cuda', label: 'Qwen4', lazyNgram: process.env['NGRAM_RAM'] !== '1', extraArgs }), new Gate())
const t0 = Date.now()
try {
  await llm.ensure()
  console.log('LADEZEIT', ((Date.now() - t0) / 1000).toFixed(1), 's')
  const a = await llm.chat({ effort: 'off', maxTokens: 220, messages: [{ role: 'user', content: 'Erkläre in etwa 120 Wörtern, warum der Himmel blau ist.' }] })
  console.log('ANTWORT', a.stats.tokensPerSecond.toFixed(1), 'Tok/s |', a.reasoning.length, 'Denkzeichen |', a.content.slice(0, 260))
  const b = await llm.chat({ effort: 'low', maxTokens: 700, messages: [{ role: 'user', content: 'Wie ist das Wetter in Köln und in Bonn? Nutze das Werkzeug.' }], tools: [{ type: 'function', function: { name: 'wetter', description: 'Wetter einer Stadt', parameters: { type: 'object', properties: { stadt: { type: 'string' } }, required: ['stadt'] } } }] })
  console.log('WERKZEUG', b.stats.tokensPerSecond.toFixed(1), 'Tok/s', JSON.stringify(b.toolCalls), b.finish, '| Denken:', b.reasoning.slice(0, 80))
  const c = await llm.chat({ effort: 'off', maxTokens: 60, messages: [{ role: 'user', content: 'Zeile mit Zahlen 17 23 42 und Text. '.repeat(700) + '\nAntworte nur mit dem Wort FERTIG.' }] })
  console.log('LANG', c.stats.promptTokens, 'Tokens in', c.stats.ms, 'ms ->', c.content.slice(0, 60))
} catch (e) { console.log('FEHLER', (e as Error).message) } finally { await llm.stop() }
