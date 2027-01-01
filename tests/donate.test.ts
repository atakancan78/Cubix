import { expect, test } from 'vitest'
import { DonateClock, IDLE_MS, REMIND_MS } from '../src/shared/donate.ts'

const run = (c: DonateClock, from: number, seconds: number, o: Partial<{ enabled: boolean; focused: boolean; lastInput: number; busy: boolean; typing: boolean }> = {}): number => {
  let t = from
  for (let i = 0; i < seconds; i++) { t += 1000; c.tick(t, { enabled: o.enabled ?? true, focused: o.focused ?? true, lastInput: o.lastInput ?? t, typedAt: o.typing ? t : 0, busy: o.busy ?? false }) }
  return t
}
const TEN = REMIND_MS / 1000
test('the reminder appears after ten minutes of use, once, and again ten minutes after closing', () => {
  const c = new DonateClock(); let t = run(c, 1e9, TEN); expect(c.visible).toBe(false); t = run(c, t, 1); expect(c.visible).toBe(true)
  t = run(c, t, TEN * 3); expect(c.visible).toBe(true); c.close(); t = run(c, t, TEN - 1); expect(c.visible).toBe(false); run(c, t, 1); expect(c.visible).toBe(true)
})
test('time stands still without focus, without input, and while the computer sleeps', () => {
  const c = new DonateClock(); let t = run(c, 1e9, 60); const used = c.used
  t = run(c, t, TEN, { focused: false }); expect(c.used).toBe(used)
  run(c, t, TEN, { lastInput: t }); expect(c.used - used).toBeLessThanOrEqual(IDLE_MS)
  const s = new DonateClock(), at = run(s, 1e9, 10), before = s.used; run(s, at + 8 * 3_600_000, 1); expect(s.used - before).toBeLessThanOrEqual(2000)
})
test('work and typing are never disturbed, and the switch turns it off', () => {
  const c = new DonateClock(); let t = run(c, 1e9, TEN * 2, { busy: true }); expect(c.visible).toBe(false); t = run(c, t, 30, { typing: true }); expect(c.visible).toBe(false); t = run(c, t, 6); expect(c.visible).toBe(true)
  t = run(c, t, 1, { busy: true }); expect(c.visible).toBe(false); t = run(c, t, TEN + 5, { enabled: false }); expect([c.visible, c.used]).toEqual([false, 0])
  expect(new DonateClock(Number('x')).used).toBe(0); expect(new DonateClock(1e12).used).toBe(REMIND_MS)
})
