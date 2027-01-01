import { tr } from './i18n.ts'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { GraphView } from '../shared/studio.ts'

const HUES = [172, 214, 38, 330, 265, 95, 12, 195, 300, 60]
/** Force layout of the most connected elements. Drag to move, wheel to zoom, click for an explanation. */
export function GraphCanvas({ view, onPick }: { view: GraphView; onPick: (label: string) => void }): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null), pick = useRef(onPick), [hover, setHover] = useState<string>('')
  pick.current = onPick
  useEffect(() => {
    const c = ref.current!, g = c.getContext('2d')!, n = view.nodes.length
    const groups = [...new Set(view.nodes.map((x) => x.group))], x = new Float64Array(n), y = new Float64Array(n), vx = new Float64Array(n), vy = new Float64Array(n), size = view.nodes.map((v) => 3 + Math.sqrt(v.degree) * 1.1)
    view.nodes.forEach((v, i) => { const a = (groups.indexOf(v.group) / groups.length) * Math.PI * 2, r = 220 + (i % 17) * 6; x[i] = Math.cos(a) * r + (i % 13) * 7; y[i] = Math.sin(a) * r + (i % 11) * 7 })
    let heat = 1, zoom = 1, ox = 0, oy = 0, frame = 0, over = -1, fitted = false, width = 0, height = 0
    const near = view.nodes.map(() => new Set<number>())
    for (const l of view.links) { near[l.source]!.add(l.target); near[l.target]!.add(l.source) }
    const step = (): void => {
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const dx = x[i]! - x[j]!, dy = y[i]! - y[j]!, d = dx * dx + dy * dy + 40
        if (d > 160_000) continue
        const f = (900 / d) * heat; vx[i]! += dx * f * 0.05; vy[i]! += dy * f * 0.05; vx[j]! -= dx * f * 0.05; vy[j]! -= dy * f * 0.05
      }
      for (const l of view.links) { const a = l.source, b = l.target, dx = x[b]! - x[a]!, dy = y[b]! - y[a]!, d = Math.sqrt(dx * dx + dy * dy) || 1, f = ((d - 60) / d) * 0.02 * heat; vx[a]! += dx * f; vy[a]! += dy * f; vx[b]! -= dx * f; vy[b]! -= dy * f }
      for (let i = 0; i < n; i++) { vx[i]! -= x[i]! * 0.002 * heat; vy[i]! -= y[i]! * 0.002 * heat; vx[i]! *= 0.82; vy[i]! *= 0.82; const m = Math.hypot(vx[i]!, vy[i]!), k = m > 18 ? 18 / m : 1; x[i]! += vx[i]! * k; y[i]! += vy[i]! * k }
      heat *= 0.985
    }
    const fit = (): void => { const xs = [...x].sort((a, b) => a - b), ys = [...y].sort((a, b) => a - b), q = (s: number[], p: number): number => s[Math.floor((s.length - 1) * p)]!; const w = q(xs, 0.99) - q(xs, 0.01) + 160, h = q(ys, 0.99) - q(ys, 0.01) + 90; zoom = Math.min(width / w, height / h, 2); ox = -((q(xs, 0.99) + q(xs, 0.01)) / 2) * zoom; oy = -((q(ys, 0.99) + q(ys, 0.01)) / 2) * zoom }
    const draw = (): void => {
      const s = getComputedStyle(c), text = s.getPropertyValue('--text'), line = s.getPropertyValue('--faint'), dpr = devicePixelRatio
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, width, height); g.translate(width / 2 + ox, height / 2 + oy); g.scale(zoom, zoom)
      g.lineWidth = 0.8 / zoom; g.strokeStyle = line
      for (const l of view.links) { const on = over === l.source || over === l.target; g.globalAlpha = over < 0 ? 0.22 : on ? 0.9 : 0.05; g.beginPath(); g.moveTo(x[l.source]!, y[l.source]!); g.lineTo(x[l.target]!, y[l.target]!); g.stroke() }
      view.nodes.forEach((v, i) => { g.globalAlpha = over < 0 || over === i || near[over]!.has(i) ? 1 : 0.15; g.fillStyle = `hsl(${HUES[groups.indexOf(v.group) % HUES.length]} 62% 52%)`; g.beginPath(); g.arc(x[i]!, y[i]!, size[i]!, 0, 7); g.fill() })
      g.fillStyle = text; g.textAlign = 'center'; g.font = `${12 / zoom}px "Instrument Sans Variable", sans-serif`
      const labels = view.nodes.map((_, i) => i).filter((i) => (over >= 0 ? i === over || (near[over]!.has(i) && near[over]!.size < 25) : i < 22 * zoom + 6)), boxes: number[][] = []
      g.globalAlpha = 1
      for (const i of labels) { const w = g.measureText(view.nodes[i]!.label).width / 2, bx = x[i]!, by = y[i]! - size[i]! - 4 / zoom, h = 13 / zoom; if (i !== over && boxes.some((b) => Math.abs(b[0]! - bx) < b[2]! + w && Math.abs(b[1]! - by) < h)) continue; boxes.push([bx, by, w]); g.fillText(view.nodes[i]!.label, bx, by) }
    }
    const loop = (): void => { frame = 0; if (heat > 0.02) { step(); step(); if (!fitted) fit(); frame = requestAnimationFrame(loop) } else fitted = true; draw() }
    const ask = (): void => { frame ||= requestAnimationFrame(loop) }
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const ro = new ResizeObserver(() => { width = c.clientWidth; height = c.clientHeight; c.width = width * devicePixelRatio; c.height = height * devicePixelRatio; if (still) while (heat > 0.02) step(); if (still || !fitted) fit(); ask() })
    ro.observe(c)
    const at = (e: { offsetX: number; offsetY: number }): number => { const mx = (e.offsetX - width / 2 - ox) / zoom, my = (e.offsetY - height / 2 - oy) / zoom; let best = -1, bd = (14 / zoom) ** 2; for (let i = 0; i < n; i++) { const d = (x[i]! - mx) ** 2 + (y[i]! - my) ** 2 - size[i]! ** 2; if (d < bd) { bd = d; best = i } } return best }
    let down: { x: number; y: number } | null = null, moved = false
    const onDown = (e: PointerEvent): void => { down = { x: e.offsetX, y: e.offsetY }; moved = false; c.setPointerCapture(e.pointerId) }
    const onMove = (e: PointerEvent): void => {
      if (down) { if (Math.hypot(e.offsetX - down.x, e.offsetY - down.y) > 3 || moved) { moved = true; fitted = true; ox += e.offsetX - down.x; oy += e.offsetY - down.y; down = { x: e.offsetX, y: e.offsetY }; ask() } return }
      const i = at(e); if (i !== over) { over = i; c.style.cursor = i >= 0 ? 'pointer' : 'grab'; const v = view.nodes[i]; setHover(v ? `${v.label}${v.file ? `, ${v.file} ${v.line}` : ''}` : ''); ask() }
    }
    const onUp = (e: PointerEvent): void => { if (down && !moved) { const i = at(e); if (i >= 0) pick.current(view.nodes[i]!.label) } down = null }
    const onLeave = (): void => { over = -1; setHover(''); ask() }
    const onWheel = (e: WheelEvent): void => { e.preventDefault(); fitted = true; const k = Math.exp(-e.deltaY * 0.0012), z = Math.min(6, Math.max(0.08, zoom * k)), r = z / zoom, mx = e.offsetX - width / 2, my = e.offsetY - height / 2; ox = mx - (mx - ox) * r; oy = my - (my - oy) * r; zoom = z; ask() }
    c.addEventListener('pointerdown', onDown); c.addEventListener('pointermove', onMove); c.addEventListener('pointerup', onUp); c.addEventListener('pointerleave', onLeave); c.addEventListener('wheel', onWheel, { passive: false })
    return () => { cancelAnimationFrame(frame); frame = -1; ro.disconnect(); c.removeEventListener('pointerdown', onDown); c.removeEventListener('pointermove', onMove); c.removeEventListener('pointerup', onUp); c.removeEventListener('pointerleave', onLeave); c.removeEventListener('wheel', onWheel) }
  }, [view])
  return <figure className="graph"><canvas ref={ref} role="img" aria-label={tr('Graph of the project. The questions above give the same information as text.')} /><figcaption>{hover || (view.total > view.nodes.length ? tr('The {n} most connected of {total} elements. Click one for details.', { n: view.nodes.length, total: view.total }) : tr('Click an element for details.'))}</figcaption></figure>
}
