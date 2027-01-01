/** Voluntary donations to the developer. Cubix only opens this page in the browser and handles no payments. */
export const DONATE_URL = 'https://www.paypal.biz/JDCOKE1978'

/** Minutes of active use between two reminders. */
export const REMIND_MS = 10 * 60_000
/** Without mouse or keyboard for this long, Cubix counts as not in use. */
export const IDLE_MS = 2 * 60_000
/** Nothing appears while the user types or right after a task has ended. */
const CALM_MS = 4000

/** Counts active use and decides when the reminder may appear. It never appears during work and never twice at once. */
export class DonateClock {
  used: number
  visible = false
  private last = 0
  private calmSince = 0
  constructor(used = 0) { this.used = Number.isFinite(used) && used > 0 ? Math.min(used, REMIND_MS) : 0 }
  tick(now: number, s: { enabled: boolean; focused: boolean; lastInput: number; typedAt: number; busy: boolean }): void {
    // A gap between two ticks means that the computer slept.
    const step = this.last ? Math.min(2000, Math.max(0, now - this.last)) : 0; this.last = now
    if (!s.enabled) { this.used = 0; this.visible = false; return }
    if (s.busy || now - s.typedAt < CALM_MS) this.calmSince = now
    if (this.visible) { if (s.busy) this.close(); return }
    const active = s.focused && now - s.lastInput < IDLE_MS
    if (active) this.used = Math.min(REMIND_MS, this.used + step)
    if (active && this.used >= REMIND_MS && now - this.calmSince >= CALM_MS) this.visible = true
  }
  /** The next ten minutes start here. */
  close(): void { this.visible = false; this.used = 0 }
}
