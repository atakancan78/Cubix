/** Shows GLB models. Nothing is loaded from outside: three.js is part of Cubix. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three'
import { GLTFLoader } from './vendor/three/addons/loaders/GLTFLoader.js'

const T = THREE as any
export type Side = 'free' | 'front' | 'back' | 'left' | 'right' | 'top'
const ANGLES: Record<Side, [number, number]> = { free: [0.6, 0.32], front: [0, 0.02], back: [Math.PI, 0.02], left: [-Math.PI / 2, 0.02], right: [Math.PI / 2, 0.02], top: [0, 1.55] }
export interface ViewState { yaw: number; pitch: number; zoom: number; shift: [number, number, number] }

const load = (glb: Uint8Array): Promise<any> => new Promise((res, rej) => { const b = glb.slice().buffer; new GLTFLoader().parse(b, '', res, (e: unknown) => rej(e instanceof Error ? e : new Error(String(e)))) })
function stage(canvas: HTMLCanvasElement, keep: boolean): { renderer: any; scene: any; camera: any } {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: keep }), scene = new T.Scene(), camera = new T.PerspectiveCamera(35, 1, 0.01, 1000)
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15
  const light = (c: number, i: number, x: number, y: number, z: number): void => { const l = new T.DirectionalLight(c, i); l.position.set(x, y, z); scene.add(l) }
  scene.add(new T.HemisphereLight(0xffffff, 0x77808c, 1.5)); light(0xfff4e6, 2.6, 4, 7, 6); light(0xcfe0ff, 1.1, -6, 3, 2); light(0xffffff, 1.3, 0, 4, -7)
  // Metals need something to reflect.
  const room = new T.Scene(), wall = (c: number, y: number): void => { const m = new T.Mesh(new T.BoxGeometry(12, 1, 12), new T.MeshBasicMaterial({ color: c })); m.position.y = y; room.add(m) }
  room.add(new T.Mesh(new T.SphereGeometry(20, 24, 12), new T.MeshBasicMaterial({ color: 0x8a929e, side: T.BackSide }))); wall(0xffffff, 9); wall(0x4a4f58, -9)
  const gen = new T.PMREMGenerator(renderer); scene.environment = gen.fromScene(room, 0.03).texture; scene.environmentIntensity = 0.75; gen.dispose()
  return { renderer, scene, camera }
}
const sizeOf = (o: any): { center: any; radius: number } => { const b = new T.Box3().setFromObject(o); return { center: b.getCenter(new T.Vector3()), radius: Math.max(0.001, b.getSize(new T.Vector3()).length() / 2) } }
function aim(camera: any, c: any, radius: number, s: ViewState): void {
  const d = (radius / Math.sin((camera.fov / 2) * Math.PI / 180) / Math.min(1, camera.aspect)) * s.zoom, t = new T.Vector3(c.x + s.shift[0], c.y + s.shift[1], c.z + s.shift[2])
  camera.position.set(t.x + d * Math.cos(s.pitch) * Math.sin(s.yaw), t.y + d * Math.sin(s.pitch), t.z + d * Math.cos(s.pitch) * Math.cos(s.yaw)); camera.near = Math.max(radius / 500, d - radius * 4); camera.far = d + radius * 8; camera.up.set(0, 1, 0); camera.lookAt(t); camera.updateProjectionMatrix()
}
function dispose(o: any): void { o.traverse((m: any) => { m.geometry?.dispose(); for (const x of [m.material].flat()) if (x) { for (const v of Object.values(x)) (v as any)?.isTexture && (v as any).dispose(); x.dispose() } }) }

/** One picture with four sides, for Qwen4. */
export async function sheet(glb: Uint8Array): Promise<Uint8Array> {
  const canvas = document.createElement('canvas'), { renderer, scene, camera } = stage(canvas, true), S = 560, g = await load(glb)
  try {
    scene.background = new T.Color(0xd9dde3); scene.add(g.scene); const { center, radius } = sizeOf(g.scene); renderer.setSize(S * 2, S * 2, false); renderer.setScissorTest(true)
    for (const [i, [yaw, pitch]] of ([ANGLES.free, [0, 0.1], [Math.PI / 2, 0.1], [Math.PI + 0.6, 0.45]] as [number, number][]).entries()) { const x = (i % 2) * S, y = i < 2 ? S : 0; renderer.setViewport(x, y, S, S); renderer.setScissor(x, y, S, S); aim(camera, center, radius, { yaw, pitch, zoom: 0.82, shift: [0, 0, 0] }); renderer.render(scene, camera) }
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png')); if (!blob) throw new Error('no picture')
    return new Uint8Array(await blob.arrayBuffer())
  } finally { dispose(g.scene); renderer.dispose(); renderer.forceContextLoss() }
}

export class Viewer {
  private readonly canvas: HTMLCanvasElement
  private readonly s: { renderer: any; scene: any; camera: any }
  private readonly grid: any
  private model: any = null
  private clips: any[] = []
  private mixer: any = null
  private frame = 0
  private last = 0
  private box: { center: any; radius: number } | null = null
  private wire = false
  private selected = ''
  private turn = false
  private readonly cleanup: (() => void)[] = []
  state: ViewState = { yaw: ANGLES.free[0], pitch: ANGLES.free[1], zoom: 1, shift: [0, 0, 0] }
  onPick: (part: string) => void = () => {}
  onMove: (s: ViewState) => void = () => {}
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas; this.s = stage(canvas, false)
    this.grid = new T.GridHelper(20, 20, 0x8a93a3, 0x8a93a3); this.grid.material.transparent = true; this.grid.material.opacity = 0.22; this.s.scene.add(this.grid)
    const fit = new ResizeObserver(() => this.resize()); fit.observe(canvas.parentElement ?? canvas); this.cleanup.push(() => fit.disconnect())
    let from: { x: number; y: number; moved: number; pan: boolean } | null = null
    const on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void): void => { canvas.addEventListener(k, f, { passive: false }); this.cleanup.push(() => canvas.removeEventListener(k, f)) }
    on('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); from = { x: e.clientX, y: e.clientY, moved: 0, pan: e.button !== 0 || e.shiftKey } })
    on('pointermove', (e) => {
      if (!from) return; const dx = e.clientX - from.x, dy = e.clientY - from.y; from.x = e.clientX; from.y = e.clientY; from.moved += Math.abs(dx) + Math.abs(dy)
      if (from.pan && this.box) { const k = (this.box.radius * 2.4 * this.state.zoom) / canvas.clientHeight, { yaw } = this.state; this.state.shift = [this.state.shift[0] - dx * k * Math.cos(yaw), this.state.shift[1] + dy * k, this.state.shift[2] + dx * k * Math.sin(yaw)] }
      else { this.state.yaw -= dx * 0.008; this.state.pitch = Math.max(-1.55, Math.min(1.55, this.state.pitch + dy * 0.008)) }
      this.moved()
    })
    on('pointerup', (e) => { if (from && from.moved < 5 && !from.pan) this.pick(e); from = null }); on('contextmenu', (e) => e.preventDefault())
    on('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0012)) })
    on('keydown', (e) => { const k = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, 0.12], ArrowDown: [0, -0.12] }[e.key]; if (k) { e.preventDefault(); this.state.yaw += k[0]!; this.state.pitch = Math.max(-1.55, Math.min(1.55, this.state.pitch + k[1]!)); this.moved() } else if (e.key === '+' || e.key === '-') this.zoom(e.key === '+' ? 0.88 : 1.14) })
  }
  private moved(): void { this.draw(); this.onMove({ ...this.state, shift: [...this.state.shift] }) }
  zoom(k: number): void { this.state.zoom = Math.max(0.08, Math.min(5, this.state.zoom * k)); this.moved() }
  side(s: Side): void { const [yaw, pitch] = ANGLES[s]; this.state = { yaw, pitch, zoom: 1, shift: [0, 0, 0] }; this.moved() }
  follow(s: ViewState): void { this.state = { ...s, shift: [...s.shift] }; this.draw() }
  private resize(): void { const p = this.canvas.parentElement ?? this.canvas, w = Math.max(1, p.clientWidth), h = Math.max(1, p.clientHeight); this.s.renderer.setPixelRatio(Math.min(2, devicePixelRatio)); this.s.renderer.setSize(w, h, false); this.s.camera.aspect = w / h; this.paint() }
  async show(glb: Uint8Array): Promise<{ animations: string[] }> {
    const g = await load(glb); if (this.model) { this.s.scene.remove(this.model); dispose(this.model) }
    this.model = g.scene; this.clips = g.animations; this.mixer = null; this.s.scene.add(g.scene); this.box = sizeOf(g.scene)
    const step = 10 ** Math.floor(Math.log10(this.box.radius * 2)); this.grid.scale.setScalar(step); this.wireframe(this.wire); this.select(this.selected); this.resize()
    return { animations: this.clips.map((c) => String(c.name)) }
  }
  play(name: string): void { this.mixer?.stopAllAction(); this.mixer = null; const c = this.clips.find((x) => x.name === name); if (c) { this.mixer = new T.AnimationMixer(this.model); this.mixer.clipAction(c).play() } this.draw() }
  spin(on: boolean): void { this.turn = on; this.draw() }
  wireframe(on: boolean): void { this.wire = on; this.model?.traverse((m: any) => { for (const x of [m.material].flat()) if (x) x.wireframe = on }); this.draw() }
  /** The name a part has in the report: object/material. */
  private nameOf(m: any): string[] { const mat = m.material?.name ?? ''; return [m.name, m.parent?.name ?? '', m.parent?.userData?.name ?? ''].flatMap((n: string) => [`${n}/${mat}`, n]) }
  select(part: string): void {
    this.selected = part; const same = (m: any): boolean => { const plain = (s: string): string => s.replace(/[\s.:/[\]]+/g, '_'), obj = part.split('/')[0]!; return this.nameOf(m).some((n) => plain(n) === plain(part) || plain(n) === plain(obj) && !part.includes('/')) }
    this.model?.traverse((m: any) => { if (!m.isMesh) return; m.userData.plain ??= m.material; const old = m.userData.plain; if (m.material !== old) m.material.dispose(); m.material = old; if (part && same(m)) { const c = old.clone(); c.emissive = new T.Color(0x2f7bff); c.emissiveMap = null; c.emissiveIntensity = 0.45; c.wireframe = this.wire; m.material = c } }); this.draw()
  }
  private pick(e: PointerEvent): void {
    if (!this.model) return; const r = this.canvas.getBoundingClientRect(), ray = new T.Raycaster(); ray.setFromCamera(new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.s.camera)
    const hit = ray.intersectObject(this.model, true)[0]; if (!hit) { this.onPick(''); return }
    let n = hit.object; while (n.parent && n.parent !== this.model && !n.parent.isBone) n = n.parent
    const mat = hit.object.userData.plain?.name || hit.object.material?.name || ''; this.onPick(mat ? `${n.userData?.name ?? n.name}/${mat}` : String(n.userData?.name ?? n.name))
  }
  private draw(): void { if (!this.frame) this.frame = requestAnimationFrame((t) => { this.frame = 0; const dt = Math.min(0.1, (t - this.last) / 1000); this.last = t; if (this.turn) this.state.yaw += dt * 0.5; this.mixer?.update(dt); this.paint(); if (this.turn || this.mixer) this.draw() }) }
  private paint(): void { if (!this.box) return; aim(this.s.camera, this.box.center, this.box.radius, this.state); this.s.renderer.render(this.s.scene, this.s.camera) }
  close(): void { cancelAnimationFrame(this.frame); for (const f of this.cleanup) f(); if (this.model) dispose(this.model); this.s.renderer.dispose(); this.s.renderer.forceContextLoss() }
}
