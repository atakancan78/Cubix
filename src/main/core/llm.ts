import { tr } from '../../shared/i18n.ts'
import { randomBytes } from 'node:crypto'
import { dirname } from 'node:path'
import type { Effort, EngineStatus, GenStats, ToolCall } from '../../shared/types.ts'
import { EngineProcess, freePort } from './engine-process.ts'
import { Gate, unlessAborted } from './gate.ts'

export type ApiContent = string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[]
export interface ApiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'; content: ApiContent; reasoning_content?: string
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]; tool_call_id?: string
}
export interface ToolSpec { type: 'function'; function: { name: string; description: string; parameters: object } }
export interface LaunchConfig { exe: string; model: string; mmproj?: string; contextTokens: number; backend: string; label: string; lazyNgram?: boolean; extraArgs: string[] }
export interface Completion { content: string; reasoning: string; toolCalls: ToolCall[]; finish: string; stats: GenStats }
export interface ChatRequest { messages: ApiMessage[]; tools?: ToolSpec[]; effort: Effort; maxTokens?: number; signal?: AbortSignal; onDelta?: (d: { content?: string; reasoning?: string }) => void; onStatus?: (s: 'queued' | 'loading' | 'thinking', detail?: string) => void }

interface Chunk {
  choices?: { delta?: { content?: string | null; reasoning_content?: string | null; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[]
  timings?: { prompt_n: number; cache_n?: number; predicted_n: number; predicted_per_second: number; prompt_ms: number; predicted_ms: number }
  prompt_progress?: { total: number; processed: number }
  error?: { message: string }
}

export async function* sse(body: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const dec = new TextDecoder()
  let buf = ''
  for await (const c of body) {
    buf += dec.decode(c, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trimEnd()
      buf = buf.slice(i + 1)
      if (line.startsWith('data:')) yield line.slice(5).trim()
      else if (line.startsWith('error:')) yield line.slice(6).trim()
    }
  }
}

export function buildArgs(c: LaunchConfig, port: number): string[] {
  return ['-m', c.model, ...(c.mmproj ? ['--mmproj', c.mmproj] : []), '--host', '127.0.0.1', '--port', String(port), '-c', String(c.contextTokens),
    // One slot: several parallel slots currently garble Qwen4 output (llama.cpp #34920).
    '-np', '1', '--jinja', '--no-ui', '--load-mode', 'mmap', ...(c.lazyNgram === false ? ['--lazy-mode', 'off'] : ['--lazy-mode', 'on']), ...c.extraArgs]
}

export class Llm {
  private proc: EngineProcess | null = null
  private url = ''
  private readonly key = randomBytes(24).toString('hex')
  private idle: NodeJS.Timeout | undefined
  private starting: Promise<void> | null = null
  status: EngineStatus = { state: 'stopped', model: '', backend: '', contextTokens: 0 }
  private readonly config: () => Promise<LaunchConfig>
  readonly gate: Gate
  private readonly onStatus: (s: EngineStatus) => void
  idleMinutes: () => number = () => 0

  constructor(config: () => Promise<LaunchConfig>, gate: Gate, onStatus: (s: EngineStatus) => void = () => {}) { this.config = config; this.gate = gate; this.onStatus = onStatus }

  private set(s: Partial<EngineStatus>): void { this.status = { ...this.status, ...s }; if (s.state !== 'error') delete this.status.error; this.onStatus(this.status) }

  async ensure(): Promise<void> {
    if (this.proc?.alive && this.status.state === 'ready') return
    this.starting ??= this.start().finally(() => { this.starting = null })
    return this.starting
  }

  private async start(): Promise<void> {
    try {
      const c = await this.config()
      this.set({ state: 'starting', model: c.label, backend: c.backend, contextTokens: c.contextTokens })
      const port = await freePort()
      this.url = `http://127.0.0.1:${port}`
      const p = new EngineProcess({ exe: c.exe, args: buildArgs(c, port), cwd: dirname(c.exe), env: { LLAMA_API_KEY: this.key } })
      this.proc = p
      void p.exited.then(() => { if (this.proc === p) { this.proc = null; if (this.status.state === 'ready') this.set({ state: 'error', error: p.errorText() }) } })
      try { await p.waitHealthy(this.url + '/health', 300_000) } catch (e) { await p.stop(); throw e }
      this.set({ state: 'ready' })
    } catch (e) { this.set({ state: 'error', error: (e as Error).message }); throw e }
  }

  async stop(): Promise<void> {
    clearTimeout(this.idle)
    await this.starting?.catch(() => {})
    const p = this.proc
    this.proc = null
    if (p) { await p.stop(); this.set({ state: 'stopped' }) }
  }

  private armIdle(): void {
    clearTimeout(this.idle)
    const min = this.idleMinutes()
    if (min > 0) { this.idle = setTimeout(() => { if (!this.gate.busy) void this.stop() }, min * 60_000); this.idle.unref?.() }
  }

  /** Lends the running model to a helper program on this computer. Nobody else uses it meanwhile. */
  lend<T>(use: (url: string, key: string) => Promise<T>): Promise<T> {
    return this.gate.run(async () => { clearTimeout(this.idle); try { await this.ensure(); return await use(this.url, this.key) } finally { this.armIdle() } })
  }

  chat(r: ChatRequest): Promise<Completion> {
    if (this.gate.busy) r.onStatus?.('queued')
    return unlessAborted(this.gate.run(async () => {
      clearTimeout(this.idle)
      try {
        if (this.status.state !== 'ready') r.onStatus?.('loading')
        await this.ensure()
        r.signal?.throwIfAborted()
        r.onStatus?.('thinking')
        return await this.complete(r)
      } finally { this.armIdle() }
    }, r.signal), r.signal)
  }

  private async complete(r: ChatRequest): Promise<Completion> {
    const think = r.effort !== 'off'
    const started = Date.now()
    const res = await fetch(this.url + '/v1/chat/completions', {
      method: 'POST', signal: r.signal ?? null,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.key}` },
      body: JSON.stringify({
        messages: r.messages, stream: true, timings_per_token: false, return_progress: true, cache_prompt: true,
        ...(r.tools?.length ? { tools: r.tools, parallel_tool_calls: true } : {}),
        ...(r.maxTokens ? { max_tokens: r.maxTokens } : {}),
        reasoning_effort: think ? r.effort : 'none',
        chat_template_kwargs: { enable_thinking: think },
        ...(think ? { temperature: 1, top_p: 0.95, presence_penalty: 0 } : { temperature: 0.7, top_p: 0.8, presence_penalty: 1.5 }), top_k: 20, min_p: 0
      })
    })
    if (!res.ok) {
      const t = await res.text()
      let msg = t
      try { msg = (JSON.parse(t) as { error: { message: string } }).error.message } catch { /* plain text */ }
      throw new Error(/exceed.*context|context.*size/i.test(msg) ? tr('The conversation is longer than the available context.') : tr('Qwen4 reported an error: {e}', { e: msg.slice(0, 500) }))
    }
    const out: Completion = { content: '', reasoning: '', toolCalls: [], finish: '', stats: { promptTokens: 0, outputTokens: 0, tokensPerSecond: 0, ms: 0 } }
    for await (const data of sse(res.body as unknown as AsyncIterable<Uint8Array>)) {
      if (data === '[DONE]') break
      const c = JSON.parse(data) as Chunk
      if (c.error) throw new Error(tr('Qwen4 reported an error: {e}', { e: c.error.message }))
      if (c.prompt_progress && c.prompt_progress.total > 4000) r.onStatus?.('thinking', `Liest ${Math.round((c.prompt_progress.processed / c.prompt_progress.total) * 100)} %`)
      if (c.timings) out.stats = { promptTokens: c.timings.prompt_n + (c.timings.cache_n ?? 0), outputTokens: c.timings.predicted_n, tokensPerSecond: c.timings.predicted_per_second, ms: Date.now() - started }
      const ch = c.choices?.[0]
      if (!ch) continue
      if (ch.finish_reason) out.finish = ch.finish_reason
      const d = ch.delta
      if (d?.reasoning_content) { out.reasoning += d.reasoning_content; r.onDelta?.({ reasoning: d.reasoning_content }) }
      if (d?.content) { out.content += d.content; r.onDelta?.({ content: d.content }) }
      for (const t of d?.tool_calls ?? []) {
        const call = (out.toolCalls[t.index] ??= { id: '', name: '', arguments: '' })
        if (t.id) call.id = t.id
        if (t.function?.name) call.name += t.function.name
        if (t.function?.arguments) call.arguments += t.function.arguments
      }
    }
    if (!out.finish && this.proc === null) throw new Error(tr('The AI engine quit unexpectedly.'))
    out.toolCalls = out.toolCalls.filter(Boolean).map((t, i) => ({ ...t, id: t.id || `call_${started}_${i}` }))
    return out
  }
}
