import { Heart, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { DONATE_URL, DonateClock } from '../shared/donate.ts'
import { tr } from './i18n.ts'
import { act, api, get, pendingCalls, useStore } from './store.ts'
import { Button, IconButton } from './ui.tsx'

const KEY = 'cubix.activeUse'
/** Everything that must not be disturbed: answers, generations, downloads, installations, open questions and dialogs. */
function busy(): boolean {
  const s = get()
  return Object.values(s.status).some(Boolean) || s.jobs.some((j) => j.status === 'queued' || j.status === 'running') || Object.values(s.progress).some((p) => p && !p.error)
    || s.approvals.length > 0 || s.update.state === 'downloading' || s.engine.state === 'starting' || pendingCalls() > 0 || !!document.querySelector('dialog[open], [role="dialog"]')
}
/** A card at the edge that takes neither focus nor clicks away from the rest of the window. */
export function DonateReminder(): ReactNode {
  const enabled = useStore((s) => s.settings.donateReminder), on = useRef(enabled), clock = useRef<DonateClock | null>(null), [visible, setVisible] = useState(false)
  on.current = enabled
  useEffect(() => {
    const c = (clock.current ??= new DonateClock(Number(localStorage.getItem(KEY)))); let lastInput = Date.now(), typedAt = 0, n = 0
    const moved = (): void => { lastInput = Date.now() }, typed = (): void => { lastInput = typedAt = Date.now() }
    for (const e of ['pointermove', 'pointerdown', 'wheel'] as const) addEventListener(e, moved, { passive: true, capture: true })
    addEventListener('keydown', typed, true)
    const t = setInterval(() => { c.tick(Date.now(), { enabled: on.current, focused: document.hasFocus(), lastInput, typedAt, busy: busy() }); setVisible(c.visible); if (++n % 10 === 0 || c.visible) localStorage.setItem(KEY, String(c.visible ? 0 : c.used)) }, 1000)
    return () => { clearInterval(t); for (const e of ['pointermove', 'pointerdown', 'wheel'] as const) removeEventListener(e, moved, true); removeEventListener('keydown', typed, true) }
  }, [])
  if (!visible) return null
  const close = (): void => { clock.current?.close(); localStorage.setItem(KEY, '0'); setVisible(false) }
  return (
    <section className="donate-card" role="region" aria-label={tr('Support Cubix')}>
      <IconButton label={tr('Close')} onClick={close}><X size={16} /></IconButton>
      <span className="beat" aria-hidden="true"><Heart size={26} /></span>
      <h3>{tr('Support Cubix ❤️')}</h3>
      <p>{tr('Do you like Cubix? Support the developer so that this software can be developed further and improved. Every contribution helps. Thank you!')}</p>
      <div className="row"><Button kind="primary" icon={<Heart size={15} />} title={tr('Opens PayPal in your browser')} onClick={() => { void act(api('link.open', DONATE_URL)); close() }}>{tr('Donate now')}</Button><Button onClick={close}>{tr('Close')}</Button></div>
      <small className="hint">{tr('Opens PayPal in your browser')}</small>
    </section>
  )
}
