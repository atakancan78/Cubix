import { expect, test } from 'vitest'
import { Gate, unlessAborted } from '../src/main/core/gate.ts'

test('stopping returns at once, the gate stays closed until the work ends', async () => {
  const gate = new Gate(), ac = new AbortController(); let loaded!: () => void
  const loading = new Promise<void>((r) => { loaded = r }), order: string[] = []
  const first = unlessAborted(gate.run(async () => { await loading; order.push('first') }, ac.signal), ac.signal)
  const second = gate.run(async () => { order.push('second') })
  setTimeout(() => ac.abort(new Error('stopped')), 5)
  await expect(first).rejects.toThrow('stopped'); expect(order).toEqual([])
  loaded(); await second; expect(order).toEqual(['first', 'second'])
  await expect(unlessAborted(Promise.resolve(4), new AbortController().signal)).resolves.toBe(4)
})
