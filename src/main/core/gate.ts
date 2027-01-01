/** Ordered lock: only one task uses video memory at a time. */
export class Gate {
  private tail: Promise<void> = Promise.resolve()
  private waiting = 0
  get busy(): boolean { return this.waiting > 0 }
  async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const prev = this.tail
    let release!: () => void
    this.tail = new Promise((r) => { release = r })
    this.waiting++
    try {
      if (signal) {
        let onAbort!: () => void
        const aborted = new Promise<never>((_, rej) => { onAbort = () => rej(signal.reason); signal.addEventListener('abort', onAbort, { once: true }); if (signal.aborted) onAbort() })
        try { await Promise.race([prev, aborted]) }
        catch (e) { void prev.then(release); throw e }
        finally { signal.removeEventListener('abort', onAbort) }
      } else await prev
      try { return await fn() } finally { release() }
    } finally { this.waiting-- }
  }
}

/** Gives the caller back at once when it is stopped. The work itself ends in order and keeps its place at the gate until then, such as a model that is being loaded. */
export async function unlessAborted<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  let stop!: () => void
  const aborted = new Promise<never>((_, reject) => { stop = () => reject(signal.reason); signal.addEventListener('abort', stop, { once: true }); if (signal.aborted) stop() })
  work.catch(() => {})
  try { return await Promise.race([work, aborted]) } finally { signal.removeEventListener('abort', stop) }
}
