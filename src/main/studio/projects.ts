import { existsSync, readdirSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tr } from '../../shared/i18n.ts'
import type { GameEngine } from '../../shared/studio.ts'

const SKIP = new Set(['.git', 'node_modules', '.godot', 'Library', 'Temp', 'Intermediate', 'Saved', 'DerivedDataCache', 'Binaries', '.urc', '__pycache__', 'dist', 'build', 'CubixMaterials'])
const SOURCE = /\.(verse|cs|gd|cpp|cc|c|h|hpp|ts|tsx|js|jsx|mjs|py|lua|luau|go|rs|java|kt|md|swift|php|rb|sql|sh|ps1|json)$/i

export async function detectEngine(folder: string): Promise<GameEngine> {
  const names = await readdir(folder).catch(() => [] as string[])
  const has = (re: RegExp): boolean => names.some((n) => re.test(n))
  if (has(/\.uefnproject$/i)) return 'uefn'
  if (has(/^project\.godot$/i)) return 'godot'
  if (has(/^Assets$/) && has(/^ProjectSettings$/)) return 'unity'
  if (has(/\.uproject$/i)) return 'unreal'
  if (has(/\.rbxlx?$/i) || has(/^default\.project\.json$/i)) return 'roblox'
  if (has(/^package\.json$/) && /"(phaser|three|pixi\.js|@babylonjs\/core|playcanvas|kaplay)"/.test(await readFile(join(folder, 'package.json'), 'utf8').catch(() => ''))) return 'web'
  if (has(/\.verse$/i)) return 'uefn'
  return has(/^index\.html$/i) ? 'web' : 'other'
}

/** Newest change and number of source files, used to tell whether a graph is out of date. */
export async function sourceState(folder: string, limit = 40_000): Promise<{ newest: number; files: number; verse: number }> {
  const out = { newest: 0, files: 0, verse: 0 }, queue = [folder]
  let seen = 0
  while (queue.length && seen < limit) {
    const dir = queue.pop()!
    const items = await readdir(dir, { withFileTypes: true }).catch(() => [])
    seen += items.length
    await Promise.all(items.map(async (d) => {
      if (d.isDirectory()) { if (!SKIP.has(d.name) && !d.name.startsWith('.')) queue.push(join(dir, d.name)); return }
      if (!SOURCE.test(d.name)) return
      out.files++
      if (d.name.endsWith('.verse')) out.verse++
      const s = await stat(join(dir, d.name)).catch(() => null)
      if (s) out.newest = Math.max(out.newest, s.mtimeMs)
    }))
  }
  return out
}

/** Folder with the documents of the team. Projects that already use the original kit keep their own folder name. */
export function teamFolder(folder: string): string | null {
  try { return readdirSync(folder, { withFileTypes: true }).find((d) => d.isDirectory() && existsSync(join(folder, d.name, 'docs', 'ROADMAP.md')) && existsSync(join(folder, d.name, 'docs', 'STATUS.md')))?.name ?? null } catch { return null }
}

/** Copies the document templates and offline check scripts of the UEFN team. Existing files are never touched. */
export async function setupTeam(folder: string, pack: string): Promise<void> {
  const target = join(folder, 'CubixTeam')
  if (teamFolder(folder)) throw new Error(tr('This project already has the team documents.'))
  await mkdir(target, { recursive: true })
  const opt = { recursive: true, force: false, errorOnExist: false }
  await cp(join(pack, 'docs-template'), join(target, 'docs'), opt)
  await cp(join(pack, 'docs-template'), join(target, 'docs-template'), opt)
  await cp(join(pack, 'hooks'), join(target, 'hooks'), opt)
  await cp(join(pack, 'reference'), join(target, 'reference'), opt)
}

const GODOT = {
  'project.godot': (n: string) => `config_version=5\n\n[application]\n\nconfig/name=${JSON.stringify(n)}\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.4")\n`,
  'main.tscn': () => '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1"]\n\n[node name="Main" type="Node3D"]\nscript = ExtResource("1")\n\n[node name="Camera" type="Camera3D" parent="."]\ntransform = Transform3D(1, 0, 0, 0, 0.94, 0.34, 0, -0.34, 0.94, 0, 3, 7)\n\n[node name="Sun" type="DirectionalLight3D" parent="."]\ntransform = Transform3D(1, 0, 0, 0, 0.5, 0.87, 0, -0.87, 0.5, 0, 6, 0)\nshadow_enabled = true\n',
  'main.gd': () => 'extends Node3D\n\nfunc _ready() -> void:\n\tvar ground := MeshInstance3D.new()\n\tvar plane := PlaneMesh.new()\n\tplane.size = Vector2(20, 20)\n\tground.mesh = plane\n\tadd_child(ground)\n',
  '.gitignore': () => '.godot/\n'
}
const WEB = {
  'index.html': (n: string) => `<!doctype html>\n<html lang="en">\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${n.replace(/[<>&]/g, '')}</title>\n<style>html,body{margin:0;height:100%;background:#111}canvas{display:block;width:100%;height:100%}</style>\n<canvas id="game"></canvas>\n<script type="module" src="game.js"></script>\n</html>\n`,
  'game.js': () => `const canvas = document.getElementById('game')\nconst ctx = canvas.getContext('2d')\nconst keys = new Set()\naddEventListener('keydown', (e) => keys.add(e.code))\naddEventListener('keyup', (e) => keys.delete(e.code))\nconst player = { x: 100, y: 100, speed: 240 }\n\nfunction update(dt) {\n  player.x += ((keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0)) * player.speed * dt\n  player.y += ((keys.has('ArrowDown') ? 1 : 0) - (keys.has('ArrowUp') ? 1 : 0)) * player.speed * dt\n}\nfunction draw() {\n  canvas.width = innerWidth\n  canvas.height = innerHeight\n  ctx.fillStyle = '#45d3c3'\n  ctx.fillRect(player.x, player.y, 32, 32)\n}\nlet last = performance.now()\nrequestAnimationFrame(function frame(now) {\n  update(Math.min(0.05, (now - last) / 1000))\n  last = now\n  draw()\n  requestAnimationFrame(frame)\n})\n`
}
/** Creates a small project that runs right away. UEFN, Unreal and Unity projects have to be created in their own editors. */
export async function createProject(engine: 'godot' | 'web', name: string, parent: string): Promise<string> {
  const dir = join(parent, name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 80) || 'Game')
  if (existsSync(dir)) throw new Error(tr('The folder already exists: {name}', { name: dir }))
  await mkdir(dir, { recursive: true })
  for (const [f, make] of Object.entries(engine === 'godot' ? GODOT : WEB)) await writeFile(join(dir, f), make(name))
  return dir
}
