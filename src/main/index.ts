import { language, setLanguage, tr } from '../shared/i18n.ts'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { cpus, tmpdir } from 'node:os'
import { basename, extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, protocol, safeStorage, session, shell, utilityProcess, type UtilityProcess, nativeImage } from 'electron'
import type { Api, Channel, Events } from '../shared/api.ts'
import type { McpServerConfig, UpdateStatus } from '../shared/types.ts'
import { Assistant } from './core/assistant.ts'
import { Database } from './core/db.ts'
import { AUDIO_EXT, extractText, splitText } from './core/documents.ts'
import { killAll } from './core/engine-process.ts'
import { BrowserAgent, originOf, slug } from './browser/agent.ts'
import { BrowserBridge, BROWSERS } from './browser/bridge.ts'
import { Craft, CRAFT_AGENT } from './craft/index.ts'
import { MODEL_AGENT, Models } from './models/index.ts'
import { serve } from './craft/serve.ts'
import type { CraftIntent } from '../shared/craft.ts'
import type { BrowserInfo, BrowserName, BrowserProfile } from '../shared/browser.ts'
import { Gate } from './core/gate.ts'
import { describeScene } from './core/polish.ts'
import { Llm } from './core/llm.ts'
import { McpHub, parseMcpJson } from './core/mcp.ts'
import { MediaStudio } from './core/media.ts'
import { materialFolder } from './studio/tools.ts'
import { Studio } from './studio/index.ts'
import { createProject, setupTeam } from './studio/projects.ts'
import { UEFN_URL, UefnGuard } from './studio/uefn.ts'
import type { Project } from '../shared/types.ts'
import { Components } from './services/components.ts'
import { removeDownloads } from './services/uninstall.ts'
import { attachFiles, IMAGE_FILTER } from './services/files.ts'

app.setName('Cubix')
const testData = process.env['CUBIX_USER_DATA']
app.setPath('userData', testData ?? join(app.getPath('appData'), 'Cubix'))
const uninstalling = process.argv.includes('--remove-downloads')
if (!uninstalling && !app.requestSingleInstanceLock()) app.exit(0)
protocol.registerSchemesAsPrivileged([{ scheme: 'cubix-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }])

const documents = (): string => (testData ? join(testData, 'Documents') : app.getPath('documents'))
const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
// The engines need the Visual C++ runtime. Cubix ships it instead of asking for an installation.
process.env['PATH'] = `${join(resources, 'vcruntime')};${process.env['PATH'] ?? ''}`
let win: BrowserWindow | null = null
const send = <E extends keyof Events>(event: E, data: Events[E]): void => { if (win && !win.isDestroyed()) win.webContents.send(`cubix:${event}`, data) }

/** Text to speech in its own process. */
class Speaker {
  private proc: UtilityProcess | null = null
  private dir = ''
  private readonly waiting = new Map<number, (e?: Error) => void>()
  private next = 1
  speak(dir: string, text: string, out: string, speed: number, voice: number): Promise<void> {
    if (this.dir !== dir) this.stop()
    this.dir = dir
    if (!this.proc) {
      const p = (this.proc = utilityProcess.fork(join(import.meta.dirname, 'tts.js'), [], { serviceName: 'Cubix speech' }))
      p.on('message', (m: { id: number; error?: string }) => { this.waiting.get(m.id)?.(m.error ? new Error(m.error) : undefined); this.waiting.delete(m.id) })
      p.on('exit', () => { if (this.proc === p) this.proc = null; for (const f of this.waiting.values()) f(new Error(tr('Text to speech stopped.'))); this.waiting.clear() })
    }
    const id = this.next++
    return new Promise((res, rej) => { this.waiting.set(id, (e) => (e ? rej(e) : res())); this.proc!.postMessage({ id, dir, text, out, speed, voice }) })
  }
  stop(): void { this.proc?.kill(); this.proc = null }
}

async function start(): Promise<void> {
  const userData = app.getPath('userData')
  await mkdir(userData, { recursive: true })
  const db = new Database(join(userData, 'cubix.db'))
  const applyLanguage = (l: string): void => { setLanguage(l === 'system' ? (app.getPreferredSystemLanguages()[0] ?? 'en') : l) }
  applyLanguage(process.env['CUBIX_LANG'] ?? db.settings().language)
  ipcMain.on('cubix-language', (e) => { e.returnValue = language() })
  const attachDir = join(userData, 'attachments'), tmp = testData ? join(testData, 'tmp') : join(tmpdir(), 'cubix')
  const components = new Components({ resources, userData, emit: (e) => send('setup', e) })
  await components.init(join(app.getPath('home'), 'CubixData'))

  const gate = new Gate(), speaker = new Speaker()
  let contextTokens = 32768
  const llm = new Llm(async () => {
    const c = await components.llm()
    contextTokens = db.settings().contextTokens || c.plan.contextTokens
    return { exe: c.exe, model: c.model, mmproj: c.mmproj, contextTokens, backend: c.plan.backend.toUpperCase(), label: c.name, extraArgs: c.plan.backend === 'cpu' ? [] : ['--moe-cache-fit', '-ub', '2048', '-b', '2048'] }
  }, gate, (s) => send('engine', s))
  llm.idleMinutes = () => db.settings().autoUnloadMinutes
  void components.plan().then((p) => { contextTokens = db.settings().contextTokens || p.contextTokens })

  // ---- Media ----
  const speak = async (text: string, out: string, speed: number): Promise<void> => {
    if (!(await components.ready('tts'))) throw new Error(tr('Text to speech is not installed.'))
    await speaker.speak(components.ttsDir(), text, out, Math.min(2, Math.max(0.5, speed)), Math.min(9, Math.max(0, Math.trunc(Number(db.settings().voice) || 0))))
  }
  const studio = new MediaStudio({
    db, gate, dir: join(documents(), 'Cubix'), tmp, paths: () => components.mediaPaths(), speak, onJob: (j) => send('job', j),
    describe: async (prompt, image, signal) => ((await components.ready('chat')) ? describeScene((r) => llm.chat(r), prompt, image, signal) : prompt), threads: Math.max(2, Math.floor(cpus().length / 2)),
    freeGpu: async () => { const hw = await components.hardware(); if ((hw.gpus[0]?.vramGB ?? 0) < 40) await llm.stop() }
  })
  await studio.cleanTmp()
  const need = async (f: 'image' | 'video' | 'music' | 'stt' | 'tts', label: string): Promise<void> => { if (!(await components.ready(f))) throw new Error(tr('{name} is not installed. You can install it under Settings → Models.', { name: label })) }
  const transcribe = async (p: string): Promise<string> => { await need('stt', tr('Speech recognition')); return studio.transcribe(p) }

  // ---- MCP: environment variables and headers are encrypted with Windows DPAPI ----
  const mcp = new McpHub(() => send('mcp', publicMcp()))
  const MASK = '••••••••'
  const mask = (o?: Record<string, string>): Record<string, string> => Object.fromEntries(Object.keys(o ?? {}).map((k) => [k, MASK]))
  const publicMcp = (): ReturnType<Api['mcp.list']> => mcp.states().map((s) => ({ ...s, config: { ...s.config, env: mask(s.config.env), headers: mask(s.config.headers) } }))
  const saveMcp = (c: McpServerConfig): void => {
    const secrets = { env: c.env ?? {}, headers: c.headers ?? {} }
    const any = Object.keys(secrets.env).length + Object.keys(secrets.headers).length > 0
    if (any && !safeStorage.isEncryptionAvailable()) throw new Error(tr('Windows encryption is not available, so credentials are not saved.'))
    db.saveMcpServer({ ...c, env: {}, headers: {} }, any ? safeStorage.encryptString(JSON.stringify(secrets)).toString('base64') : null)
    mcp.register(c)
  }
  for (const { config, secrets } of db.mcpServers()) {
    let s = { env: {}, headers: {} }
    try { if (secrets) s = JSON.parse(safeStorage.decryptString(Buffer.from(secrets, 'base64'))) as typeof s } catch { /* different Windows account: credentials must be entered again */ }
    mcp.register({ ...config, ...s })
    if (config.enabled) void mcp.connect(config.id)
  }
  const mcpConfig = (id: string): McpServerConfig => { const s = mcp.states().find((x) => x.config.id === id); if (!s) throw new Error(tr('Unknown MCP server')); return s.config }

  // ---- Assistant ----
  const ready = { image: false, video: false, music: false, materials: false, graph: false }
  const refreshReady = async (): Promise<void> => { for (const k of ['image', 'video', 'music', 'materials', 'graph'] as const) ready[k] = await components.ready(k)
    // Scripts of the bundled packs need Python. The user's own installation comes first.
    const py = await components.python(), dir = py ? join(py.exe, '..') : ''
    if (dir && !(process.env['PATH'] ?? '').includes(dir)) process.env['PATH'] += `;${dir}`
  }
  await refreshReady()
  // ---- Game Development Studio ----
  const games = new Studio({
    digests: join(process.env['LOCALAPPDATA'] ?? '', 'UnrealEditorFortnite', 'Saved', 'VerseProject'), compiler: { extensions: join(app.getPath('home'), '.vscode', 'extensions'), packages: [join(process.env['ProgramFiles'] ?? '', 'Epic Games', 'Fortnite', 'VSCode', 'Verse.vsix')] }, db, packs: join(resources, 'gamedev', 'packs'), own: join(userData, 'studio'), has: (f) => ready[f],
    materials: { program: () => components.materialMaker(), library: join(documents(), 'Cubix', 'Materials'), helper: join(resources, 'gamedev', 'material-maker', 'cubix_wait.gd'), exclusive: (fn) => gate.run(fn), changed: () => send('materials', null) },
    graphs: { model: (use) => llm.lend(use), python: () => components.python(), dir: join(userData, 'graphs'), script: join(resources, 'gamedev', 'cubix_graph.py') }
  })
  await games.packs.load()
  await games.packs.prepareVault()
  process.env['CUBIX_STUDIO'] = join(userData, 'studio'); process.env['SECOND_BRAIN'] ??= games.packs.vault // read by the scripts of the second-brain agents
  await mkdir(join(userData, 'graphs'), { recursive: true })
  const gameProject = (id: string): Project & { folder: string } => { const p = db.project(id); if (!p?.folder || !existsSync(p.folder)) throw new Error(tr('This project has no working folder.')); return p as Project & { folder: string } }

  // ---- Browser agent: own extensions, connected through native messaging and a private pipe ----
  let browserTimer: NodeJS.Timeout | undefined
  const browserChanged = (): void => { browserTimer ??= setTimeout(() => { browserTimer = undefined; send('browser', browserInfo()) }, 120) }
  const bridge = new BrowserBridge({ userData, resources, version: app.getVersion(), changed: browserChanged, off: () => db.settings().browsersOff.split(',').filter(Boolean) as BrowserName[], command: (c) => (c === 'stop' ? browser.stopAll() : browser.pause(c === 'pause')) })
  const profiles = (): BrowserProfile[] => { const s = db.secret('profiles'); if (!s) return []; try { return JSON.parse(safeStorage.decryptString(Buffer.from(s, 'base64'))) as BrowserProfile[] } catch { return [] /* different Windows account */ } }
  const browser = new BrowserAgent({ db, bridge, profiles, changed: browserChanged, stopChat: (id) => assistant.stop(id) })
  const browserInfo = (): BrowserInfo => browser.info()
  if (db.settings().browserEnabled) void bridge.start().catch((e: Error) => console.error('browser', e.message))

  // ---- Craft Studio ----
  let craftTimer: NodeJS.Timeout | undefined
  const craft = new Craft({
    data: join(userData, 'craft'), projects: join(documents(), 'Cubix', 'Craft'), exe: join(resources, 'craft-engine', 'craft-anything-cli.exe'),
    changed: () => { craftTimer ??= setTimeout(() => { craftTimer = undefined; send('craft', craft.info()) }, 200) },
    disabled: () => db.settings().craftDisabled.split(',').filter(Boolean), taint: (s) => browser.taint(s),
    classify: async (goal, target) => {
      try {
        const r = await llm.chat({ effort: 'off', maxTokens: 8, signal: AbortSignal.timeout(120_000), onStatus: () => {}, onDelta: () => {}, messages: [{ role: 'user', content: `What does this task ask for? Answer with one word only.\nanalyze = only examine or explain something, nothing is built\ncreate = build something new, also after a model\nimprove = change an existing project folder of the user\n\nTarget: ${target || 'none'}\nTask: ${goal.slice(0, 2000)}` }] })
        const w = /analyze|create|improve/.exec(r.content.toLowerCase())?.[0] as CraftIntent | undefined
        return w === 'improve' && (!target || /^https?:/i.test(target)) ? 'create' : w === 'analyze' && !target ? 'create' : w ?? null
      } catch { return null }
    },
    createChat: ({ name, folder }) => { const p = db.saveProject({ name, instructions: '', folder }), c = db.createChat('agent', p.id, CRAFT_AGENT); db.updateChat(c.id, { title: name }); return { chatId: c.id, projectId: p.id } },
    send: (chatId, text) => { void background(assistant.send(chatId, text, [], db.settings().effort)) },
    isRunning: (id) => assistant.isRunning(id), stop: (id) => assistant.stop(id),
    remove: async (p) => { db.deleteProject(p.cubixProject); await games.graphs.remove(p.cubixProject) },
    picture: (p) => { const i = nativeImage.createFromPath(p); return i.isEmpty() ? '' : `data:image/jpeg;base64,${(i.getSize().width > 900 ? i.resize({ width: 900 }) : i).toJPEG(82).toString('base64')}` }
  })
  void craft.load()

  // ---- 3D Asset Studio ----
  let modelsTimer: NodeJS.Timeout | undefined
  const drawings = new Map<string, (png: Uint8Array | null) => void>()
  const models: Models = new Models({
    data: join(userData, 'models'), projects: join(documents(), 'Cubix', '3D'), engine: join(resources, 'geomeshy'),
    changed: () => { modelsTimer ??= setTimeout(() => { modelsTimer = undefined; send('models', models.info()) }, 200) },
    disabled: () => db.settings().modelsDisabled.split(',').filter(Boolean),
    createChat: ({ name, folder }) => { const p = db.saveProject({ name, instructions: '', folder }), c = db.createChat('agent', p.id, MODEL_AGENT); db.updateChat(c.id, { title: name }); return { chatId: c.id, projectId: p.id } },
    // The picture shows mistakes faster than long thinking finds them.
    send: (chatId, text) => { void background(assistant.send(chatId, text, [], db.settings().effort === 'off' ? 'off' : 'low')) },
    isRunning: (id) => assistant.isRunning(id), stop: (id) => assistant.stop(id),
    remove: async (p) => { db.deleteProject(p.cubixProject); await games.graphs.remove(p.cubixProject) },
    picture: (p) => { const i = nativeImage.createFromPath(p); return i.isEmpty() ? '' : `data:image/jpeg;base64,${(i.getSize().width > 900 ? i.resize({ width: 900 }) : i).toJPEG(84).toString('base64')}` },
    materials: { library: games.materials.library, list: () => games.materials.list() },
    // The window of Cubix draws the picture with the same viewer the user sees.
    render: (glb) => new Promise((res, rej) => {
      const key = randomUUID(), end = (png: Uint8Array | null): void => { clearTimeout(timer); drawings.delete(key); if (png) res(Buffer.from(png)); else rej(new Error('The textured model could not be drawn. The textures are saved.')) }, timer = setTimeout(() => end(null), 60_000)
      drawings.set(key, end); send('render', { key, glb })
    })
  })
  void models.load()
  let craftPage: Awaited<ReturnType<typeof serve>> | undefined

  /** Scaled down: a full page screenshot would otherwise fill the context. */
  const picture = (path: string): string => {
    const i = nativeImage.createFromPath(path); if (i.isEmpty()) return ''
    const { width, height } = i.getSize(), k = Math.min(1, 1280 / width, Math.sqrt(1_300_000 / (width * height)))
    return `data:image/jpeg;base64,${(k < 1 ? i.resize({ width: Math.max(1, Math.round(width * k)) }) : i).toJPEG(85).toString('base64')}`
  }
  // The chat shows the model a picture as it was when a tool returned it, even if the file changes later.
  const seen = join(userData, 'seen'), SEEN_DAYS = 30
  await mkdir(seen, { recursive: true })
  void readdir(seen).then((l) => Promise.all(l.map(async (f) => { const p = join(seen, f); if (Date.now() - (await stat(p)).mtimeMs > SEEN_DAYS * 86_400_000) await rm(p, { force: true }) }))).catch(() => {})
  const keepPicture = async (path: string): Promise<string> => {
    if (path.startsWith(seen)) return path
    const data = await readFile(path).catch(() => null); if (!data) return path
    const to = join(seen, `${createHash('sha256').update(data).digest('hex').slice(0, 16)}-${basename(path)}`); await writeFile(to, data); return to
  }
  const savePicture = async (data: Buffer, mime: string): Promise<string> => { const to = join(seen, `${createHash('sha256').update(data).digest('hex').slice(0, 16)}-mcp.${mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png'}`); await writeFile(to, data); return to }
  const assistant: Assistant = new Assistant({
    picture, keepPicture, savePicture, craft, models, browser, studio: games, db, llm, mcp, emit: (e) => send('chat', e), contextTokens: () => contextTokens, trash: (p) => shell.trashItem(p),
    workspace: async (chatId, folder) => {
      if (folder) { if (!existsSync(folder)) throw new Error(tr('The project folder does not exist: {name}', { name: folder })); return folder }
      const d = join(documents(), 'Cubix', 'Workspaces', chatId.slice(0, 8))
      if (db.chat(chatId)?.mode === 'agent') await mkdir(d, { recursive: true })
      return d
    },
    media: () => (ready.image || ready.video || ready.music) ? {
      image: async (prompt, width, height, references, signal) => { await need('image', tr('Image generation')); return studio.image({ prompt, width, height, seed: -1, format: 'png', references }, signal) },
      music: async (prompt, lyrics, seconds, signal) => { await need('music', tr('Music generation')); return studio.music({ prompt, lyrics, instrumental: !lyrics, seconds, seed: -1, bpm: 0, format: 'mp3' }, signal) },
      video: async (prompt, seconds, image, signal) => { await need('video', tr('Video generation')); return studio.video({ prompt, seconds, width: 832, height: 480, seed: -1, format: 'mp4', ...(image ? { image } : {}) }, signal) }
    } : null
  })
  const background = (p: Promise<void>): void => { void p.catch((e: Error) => console.error(e.message)) }

  // ---- Updates: only active when the build contains an update source ----
  let update: UpdateStatus = { state: 'unconfigured' }
  const setUpdate = (u: UpdateStatus): void => { update = u; send('update', u) }
  let updater: typeof import('electron-updater')['autoUpdater'] | null = null
  if (app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml'))) {
    updater = (await import('electron-updater')).default.autoUpdater
    updater.autoDownload = true
    updater.autoInstallOnAppQuit = false // only when the user agrees
    updater.on('checking-for-update', () => setUpdate({ state: 'checking' })).on('update-not-available', () => setUpdate({ state: 'idle' }))
      .on('update-available', (i) => setUpdate({ state: 'available', version: i.version })).on('download-progress', (p) => setUpdate({ state: 'downloading', percent: p.percent }))
      .on('update-downloaded', (i) => setUpdate({ state: 'ready', version: i.version })).on('error', (e) => setUpdate({ state: 'error', error: e.message }))
    update = { state: 'idle' }
    if (db.settings().checkUpdates) void updater.checkForUpdates().catch(() => {})
  }

  // The interface may only use files the user picked or Cubix created.
  const granted = new Set<string>()
  const grant = (paths: string[]): string[] => { for (const p of paths) granted.add(resolve(p).toLowerCase()); return paths }
  const FILTERS = { image: [{ name: tr('Images'), extensions: IMAGE_FILTER }], video: [{ name: 'Videos', extensions: ['mp4', 'webm', 'mkv', 'mov', 'avi', 'gif'] }], audio: [{ name: 'Audio', extensions: AUDIO_EXT.map((e) => e.slice(1)) }], any: [] }
  const pickDir = async (title: string): Promise<string | null> => (await dialog.showOpenDialog(win!, { title, properties: ['openDirectory', 'createDirectory'] })).filePaths[0] ?? null
  const saveCopy = async (from: string, name: string): Promise<boolean> => { const r = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('downloads'), name) }); if (r.canceled || !r.filePath) return false; await copyFile(from, r.filePath); return true }
  const item = (id: string): NonNullable<ReturnType<Database['mediaItem']>> => { const m = db.mediaItem(id); if (!m) throw new Error(tr('File not found')); return m }

  const api: { [C in Channel]: (...a: Parameters<Api[C]>) => ReturnType<Api[C]> | Promise<ReturnType<Api[C]>> } = {
    'app.info': () => ({ version: app.getVersion(), settings: db.settings(), engine: llm.status, running: assistant.running(), approvals: assistant.pendingApprovals(), jobs: studio.list(), encryption: safeStorage.isEncryptionAvailable() }),
    'settings.save': async (patch) => {
      const s = db.saveSettings(patch)
      if (patch.theme) nativeTheme.themeSource = s.theme
      if (patch.language !== undefined) { applyLanguage(s.language); setTimeout(() => win?.webContents.reload(), 50) }
      if (patch.contextTokens !== undefined) { contextTokens = s.contextTokens || (await components.plan()).contextTokens; void gate.run(() => llm.stop()) }
      return s
    },
    'setup.info': () => components.info(),
    'setup.chooseDir': async () => { const d = await pickDir(tr('Choose a location for the models')); if (d) { await gate.run(() => llm.stop()); await components.setDir(basename(d).toLowerCase() === 'cubixdata' ? d : join(d, 'CubixData')); await refreshReady() } return components.info() },
    'setup.install': (f) => { background(components.install(f).finally(refreshReady).then(async () => { if (f.includes('chat') && (await components.ready('chat'))) await gate.run(() => llm.ensure()) })) },
    'setup.cancel': () => components.cancel(),
    'setup.verify': async (f) => { if (f === 'chat') await gate.run(() => llm.stop()); const bad = await components.verify(f); await refreshReady(); return bad },
    'setup.remove': async (f) => { if (f === 'chat') await gate.run(() => llm.stop()); if (f === 'tts') speaker.stop(); await gate.run(() => components.remove(f)); await refreshReady(); return components.info() },
    'engine.start': () => gate.run(() => llm.ensure()), 'engine.stop': () => gate.run(() => llm.stop()),
    'chats.list': (q, p) => db.chats(q, p), 'chats.create': (m, p, a) => { if (a && a !== 'studio') games.agentInfo(a); return db.createChat(m, p, a ?? null) }, 'chats.update': (id, p) => db.updateChat(id, p),
    'chats.remove': (id) => { assistant.stop(id); for (const m of db.messages(id)) for (const a of m.attachments ?? []) if (a.path) void rm(a.path, { force: true }); db.deleteChat(id) },
    'chats.messages': (id) => db.messages(id),
    'chats.export': async (id) => {
      const c = db.chat(id); if (!c) return false
      const r = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('downloads'), `${c.title.replace(/[<>:"/\\|?*]/g, '_')}.md`), filters: [{ name: 'Markdown', extensions: ['md'] }] })
      if (r.canceled || !r.filePath) return false
      await writeFile(r.filePath, `# ${c.title}\n\n` + db.messages(id).filter((m) => m.role !== 'tool' && m.content).map((m) => `## ${m.role === 'user' ? tr('You') : 'Cubix'}\n\n${m.content}`).join('\n\n'))
      return true
    },
    'chat.send': (id, text, att, effort) => background(assistant.send(id, text, att, effort)),
    'chat.edit': (id, mid, text, effort) => { if (assistant.isRunning(id)) throw new Error(tr('Stop the current answer first.')); const att = db.messages(id).find((m) => m.id === mid)?.attachments ?? []; db.truncateFrom(id, mid); background(assistant.send(id, text, att, effort)) },
    'chat.regenerate': (id, effort) => background(assistant.regenerate(id, effort)),
    'chat.stop': (id) => assistant.stop(id), 'chat.approve': (id, d) => assistant.decide(id, d),
    'files.pick': async (what) => grant((await dialog.showOpenDialog(win!, { properties: what === 'any' ? ['openFile', 'multiSelections'] : ['openFile'], filters: FILTERS[what] })).filePaths),
    'files.pickFolder': () => pickDir(tr('Choose folder')),
    'files.attach': (chatId, paths) => attachFiles(db, attachDir, chatId, paths, transcribe),
    'files.saveRecording': async (data) => { await mkdir(tmp, { recursive: true }); const p = join(tmp, `recording-${randomUUID()}.webm`); await writeFile(p, data); grant([p]); return p },
    'files.savePasted': async (data, ext) => { await mkdir(tmp, { recursive: true }); const p = join(tmp, `pasted-${randomUUID().slice(0, 8)}.${/^[a-z0-9]{1,5}$/.test(ext) ? ext : 'png'}`); await writeFile(p, data); grant([p]); return p },
    'files.preview': async (p) => {
      const full = resolve(p), ok = granted.has(full.toLowerCase()) || full.toLowerCase().startsWith(resolve(attachDir).toLowerCase() + sep)
      if (!ok) throw new Error(tr('No access to this file'))
      return `cubix-media://file/${encodeURIComponent(full)}`
    },
    'projects.list': () => db.projects(), 'projects.save': (p) => db.saveProject(p), 'projects.remove': async (id) => { db.deleteProject(id); await games.graphs.remove(id) }, 'projects.documents': (id) => db.projectDocuments(id),
    'projects.addDocuments': async (id, paths) => { const errors: string[] = []; for (const p of paths) try { const isAudio = AUDIO_EXT.includes(extname(p).toLowerCase()); db.addDocument(basename(p), splitText(isAudio ? await transcribe(p) : await extractText(p)), { projectId: id }) } catch (e) { errors.push(`${basename(p)}: ${(e as Error).message}`) } return { errors } },
    'documents.remove': (id) => db.deleteDocument(id),
    'memory.list': () => db.memories(), 'memory.add': (t) => { db.addMemory(t.slice(0, 500)) }, 'memory.remove': (id) => db.deleteMemory(id),
    'media.list': (k) => db.media(k),
    'media.image': async (r) => { await need('image', tr('Image generation')); return studio.image(r) },
    'media.video': async (r) => { await need('video', tr('Video generation')); return studio.video(r) },
    'media.editVideo': async (r) => { if (!(await components.mediaPaths()).ffmpeg) throw new Error(tr('Video editing needs one of the media features to be installed.')); return studio.editVideo(r) },
    'media.music': async (r) => { await need('music', tr('Music generation')); return studio.music(r) },
    'media.speech': async (t, s) => { await need('tts', tr('Text to speech')); return studio.speech(t, s, (await components.mediaPaths()).ffmpeg ? 'mp3' : 'wav') },
    'media.speak': async (t) => { await mkdir(tmp, { recursive: true }); const f = join(tmp, `${randomUUID()}.wav`); try { await speak(t.slice(0, 4000), f, 1); return new Uint8Array(await readFile(f)) } finally { await rm(f, { force: true }) } },
    'media.transcribe': async (p) => { try { return await transcribe(p) } finally { if (resolve(p).startsWith(resolve(tmp) + sep)) await rm(p, { force: true }) } },
    'media.cancel': (id) => studio.cancel(id), 'media.dismiss': (id) => studio.dismiss(id), 'media.remove': (id) => studio.remove(id),
    'media.saveAs': (id) => saveCopy(studio.filePath(item(id)), item(id).name), 'media.reveal': (id) => shell.showItemInFolder(studio.filePath(item(id))), 'media.path': (id) => grant([studio.filePath(item(id))])[0]!,
    'mcp.list': publicMcp,
    'mcp.save': async (c) => {
      const old = c.id ? mcpConfig(c.id) : null
      const keep = (n?: Record<string, string>, o?: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(n ?? {}).map(([k, v]) => [k, v === MASK ? (o?.[k] ?? '') : v]))
      const full: McpServerConfig = { ...c, id: c.id ?? randomUUID(), policies: old?.policies ?? {}, env: keep(c.env, old?.env), headers: keep(c.headers, old?.headers) }
      saveMcp(full)
      if (full.enabled) void mcp.connect(full.id); else await mcp.disconnect(full.id)
    },
    'mcp.import': (json) => { const list = parseMcpJson(json); for (const c of list) { const full = { ...c, id: randomUUID() }; saveMcp(full); void mcp.connect(full.id) } return list.length },
    'mcp.remove': async (id) => { await mcp.remove(id); db.deleteMcpServer(id) },
    'mcp.connect': async (id) => { saveMcp({ ...mcpConfig(id), enabled: true }); await mcp.connect(id) },
    'mcp.disconnect': async (id) => { saveMcp({ ...mcpConfig(id), enabled: false }); await mcp.disconnect(id) },
    'mcp.policy': (id, tool, policy) => { const c = mcpConfig(id); saveMcp({ ...c, policies: { ...c.policies, [tool]: policy } }) },
    'mcp.resource': (id, uri) => mcp.readResource(id, uri),
    'craft.info': () => craft.info(), 'craft.create': (s) => craft.create(s), 'craft.detail': (id) => craft.detail(id), 'craft.tools': (id) => craft.toolList(id), 'craft.continue': (id, t) => craft.continue(id, t), 'craft.setDeep': (id, d) => craft.setDeep(id, d), 'craft.remove': (id) => craft.remove(id),
    'craft.pickTarget': async (what) => what === 'folder' ? pickDir(tr('Choose folder')) : (await dialog.showOpenDialog(win!, { properties: ['openFile'] })).filePaths[0] ?? null,
    'craft.use': async (id, tool, args) => {
      if (tool === 'web_site_open') { const r = await dialog.showMessageBox(win!, { type: 'question', message: tr('Examine {site}?', { site: String(args['url'] ?? '') }), buttons: [tr('Allow'), tr('Cancel')], defaultId: 1, cancelId: 1 }); if (r.response !== 0) throw new Error(tr('Canceled')) }
      return craft.use(id, tool, args)
    },
    'craft.toggle': (tool, on) => { const off = new Set(db.settings().craftDisabled.split(',').filter(Boolean)); if (on) off.delete(tool); else off.add(tool); db.saveSettings({ craftDisabled: [...off].join(',') }); send('craft', craft.info()) },
    'craft.open': async (id, what) => {
      if (what === 'result') { craftPage?.close(); craftPage = await serve(craft.folder(id)); await shell.openExternal(craftPage.url); return }
      const e = await shell.openPath(what === 'backup' ? craft.backupFolder(id) : craft.folder(id)); if (e) throw new Error(e)
    },
    'models.info': () => models.info(), 'models.create': (s) => models.create(s), 'models.detail': (id, m) => models.detail(id, m), 'models.version': (id, v) => models.versionDetail(id, v), 'models.glb': (id, v, t) => models.glb(id, v, t), 'models.sheet': (id, v) => models.sheet(id, v),
    'models.pick': async (what) => (await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [what === 'model' ? { name: 'GLB, OBJ, STL', extensions: ['glb', 'obj', 'stl'] } : { name: tr('Pictures'), extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })).filePaths[0] ?? null,
    'models.continue': (id, t, part) => models.continue(id, t, part), 'models.restore': (id, v) => models.restore(id, v), 'models.paint': (id, v, part, m, meters) => models.paint(id, v, part, m, meters), 'models.export': (id, v, t) => models.export(id, v, t),
    'models.toGame': async (id, v, game) => { const g = gameProject(game); return models.toGame(id, v, { folder: g.folder, engine: await games.engine(g.folder) }) },
    'models.tools': (id) => models.toolList(id), 'models.remove': (id) => models.remove(id), 'models.open': async (id) => { const e = await shell.openPath(models.folder(id)); if (e) throw new Error(e) },
    'models.toggle': (tool, on) => { db.saveSettings({ modelsDisabled: models.switch(tool, on).join(',') }); send('models', models.info()) },
    'models.rendered': (key, png) => { drawings.get(key)?.(png) },
    'browser.info': browserInfo, 'browser.refresh': async () => { await bridge.detect(); browserChanged() },
    'browser.enable': async (on) => { if (on) await bridge.start(); else { browser.stopAll(); await bridge.stop(true) } db.saveSettings({ browserEnabled: on }); browserChanged() },
    'browser.connect': (name, on) => { const off = new Set(db.settings().browsersOff.split(',').filter(Boolean)); if (on) off.delete(name); else { off.add(name); browser.stopAll() } db.saveSettings({ browsersOff: [...off].join(',') }); browserChanged() },
    'browser.test': async (name) => { const t = Date.now(); await bridge.request(name, 'tabs', {}); return Date.now() - t },
    'browser.openFolder': async (name) => { const e = await shell.openPath(bridge.extensionDir(name)); if (e) throw new Error(e) }, 'browser.openStore': async (name) => { const u = BROWSERS[name]?.store; if (u) await bridge.launch(name, u) },
    'browser.pause': (on) => browser.pause(on), 'browser.stop': () => browser.stopAll(),
    'browser.site': (url, policy) => { db.setBrowserSite(originOf(/^https?:/i.test(url) ? url : `https://${url}`), policy === 'allow' || policy === 'deny' ? policy : null); browserChanged() },
    'browser.clearLog': () => { db.clearBrowserLog(); browserChanged() },
    'browser.profiles': profiles,
    'browser.saveProfiles': (list) => {
      if (!safeStorage.isEncryptionAvailable()) throw new Error(tr('Windows encryption is not available, so credentials are not saved.'))
      const names = new Set<string>()
      const clean = list.slice(0, 20).map((p) => {
        let name = p.name.trim().slice(0, 40) || 'Profile'; while (names.has(slug(name))) name += ' 2'; names.add(slug(name))
        const keys = new Set<string>()
        return { id: p.id, name, fields: p.fields.filter((f) => f.key || f.label.trim()).slice(0, 80).map((f) => { let key = f.key || slug(f.label); while (keys.has(key)) key += '_2'; keys.add(key); return { key, label: f.label.trim().slice(0, 60), value: f.value.slice(0, 500), allowed: f.allowed === true } }) }
      })
      db.setSecret('profiles', safeStorage.encryptString(JSON.stringify(clean)).toString('base64'))
      return clean
    },
    'studio.skills': () => games.packs.skills(db.settings().disabledSkills), 'studio.agents': () => games.packs.agents(),
    'studio.source': (k, n) => (k === 'skill' ? games.packs.skillSource(n) : games.packs.agentSource(n)), 'studio.save': (k, n, d, b) => games.packs.save(k, n, d, b), 'studio.remove': (k, n) => games.packs.remove(k, n),
    'studio.projects': () => games.projects(),
    'studio.addProject': async () => { const d = await pickDir(tr('Choose the project folder')); if (!d) return null; return db.projects().find((p) => p.folder?.toLowerCase() === d.toLowerCase()) ?? db.saveProject({ name: basename(d), instructions: '', folder: d }) },
    'studio.createProject': async (engine, name) => { if (engine !== 'godot' && engine !== 'web') throw new Error(tr('Request not allowed')); const d = await pickDir(tr('Choose where the project is created')); return d ? db.saveProject({ name, instructions: '', folder: await createProject(engine, name, d) }) : null },
    'studio.setupTeam': (id) => setupTeam(gameProject(id).folder, join(resources, 'gamedev', 'packs', 'uefn-team')),
    'studio.connectUefn': async () => {
      const known = mcp.states().find((s) => UefnGuard.is(s.config))
      const c: McpServerConfig = known?.config ?? { id: randomUUID(), name: 'UEFN', transport: 'http', url: UEFN_URL, enabled: true, policies: {} }
      saveMcp({ ...c, enabled: true })
      await mcp.connect(c.id)
    },
    'studio.checkVerse': (id) => games.compile(gameProject(id).folder),
    'studio.openFolder': async (id) => { await shell.openPath(gameProject(id).folder) },
    'graph.build': (id, documents) => games.graphs.build(id, gameProject(id).folder, documents === true), 'graph.view': (id) => games.graphs.view(id), 'graph.ask': (id, w, a, b) => games.graphs.ask(id, gameProject(id).folder, w, a, b),
    'graph.export': async (id, format) => { const dir = await games.graphs.export(id, format, join(documents(), 'Cubix', 'Graphs', `${gameProject(id).name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')}-${format}`)); await shell.openPath(dir); return dir },
    'graph.addMcp': async (id) => { const g = await games.graphs.mcpConfig(id), name = `Graph ${gameProject(id).name}`; if (mcp.states().some((s) => s.config.name === name)) throw new Error(tr('This connection already exists.')); const c: McpServerConfig = { id: randomUUID(), name, transport: 'stdio', ...g, enabled: true, policies: {} }; saveMcp(c); await mcp.connect(c.id) },
    'materials.list': async () => { const l = await games.materials.list(); for (const m of l) grant(Object.values(m.maps)); return l },
    'materials.templates': async () => (await games.materials.templates()).map((t) => t.name), 'materials.fromTemplate': (template, name) => games.materials.create(name, { template }),
    'materials.import': async () => { const p = (await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Material Maker', extensions: ['ptex'] }] })).filePaths[0]; return p ? games.materials.create(basename(p, '.ptex'), JSON.parse(await readFile(p, 'utf8'))) : null },
    'materials.detail': (id) => games.materials.detail(id), 'materials.set': (id, c) => games.materials.setParams(id, c), 'materials.remove': (id) => games.materials.remove(id),
    'materials.maps': async (id) => Object.fromEntries(await Promise.all(Object.entries((await games.materials.info(id)).maps).map(async ([k, p]) => [k, new Uint8Array(await readFile(p))] as const))),
    'materials.export': async (id, target, size, projectId) => { const p = projectId ? gameProject(projectId) : null; const r = await games.materials.export(id, target, size, p ? join(p.folder, materialFolder(await games.engine(p.folder), id)) : undefined); if (!p) await shell.openPath(r.folder); return r },
    'materials.open': (id) => games.materials.open(id ? { id } : null),
    'materials.paint': async () => { const p = (await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: tr('3D models'), extensions: ['obj', 'glb', 'gltf', 'fbx'] }] })).filePaths[0]; if (p) await games.materials.open({ model: p }); return !!p },
    'materials.reveal': (id) => shell.showItemInFolder(games.materials.file(id)),
    'data.open': async () => { await shell.openPath(userData) },
    'data.wipe': async () => {
      const r = await dialog.showMessageBox(win!, { type: 'warning', buttons: [tr('Cancel'), tr('Delete everything')], defaultId: 0, cancelId: 0, title: tr('Delete data'), message: tr('Delete all chats, projects, documents and memory?'), detail: tr('This cannot be undone. Media files in {path}, models and settings are kept.', { path: 'Documents\\Cubix' }) })
      if (r.response !== 1) return false
      assistant.stopAll(); studio.cancelAll(); db.wipeContent(); await rm(attachDir, { recursive: true, force: true }); return true
    },
    'update.status': () => update, 'update.check': async () => { await updater?.checkForUpdates() }, 'update.install': () => { updater?.quitAndInstall(true, true) },
    'link.open': async (url) => { if (/^https?:\/\//i.test(url)) await shell.openExternal(url) }
  }
  const trusted = (url: string): boolean => (process.env['ELECTRON_RENDERER_URL'] && !app.isPackaged ? url.startsWith(process.env['ELECTRON_RENDERER_URL']) : url.startsWith(pathToFileURL(join(import.meta.dirname, '../renderer/')).href))
  ipcMain.handle('cubix', async (e, channel: Channel, args: unknown[]) => {
    try {
      if (!e.senderFrame || !trusted(e.senderFrame.url) || !Object.hasOwn(api, channel)) throw new Error(tr('Request not allowed'))
      return { ok: true, value: await (api[channel] as (...a: unknown[]) => unknown)(...args) }
    } catch (err) { return { ok: false, error: (err as Error).message } }
  })

  protocol.handle('cubix-media', async (req) => {
    try {
      const u = new URL(req.url), arg = decodeURIComponent(u.pathname.slice(1))
      let path: string
      if (u.hostname === 'item') path = studio.filePath(item(arg))
      else {
        path = resolve(arg)
        if (!granted.has(path.toLowerCase()) && !(await realpath(path)).toLowerCase().startsWith((await realpath(attachDir)).toLowerCase() + sep)) return new Response(null, { status: 403 })
      }
      await stat(path)
      return await net.fetch(pathToFileURL(path).href, { headers: req.headers, bypassCustomProtocolHandlers: true })
    } catch { return new Response(null, { status: 404 }) }
  })
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(trusted(wc.getURL()) && (permission === 'media' || permission === 'clipboard-sanitized-write')))

  nativeTheme.themeSource = db.settings().theme
  Menu.setApplicationMenu(null)
  win = new BrowserWindow({
    width: 1360, height: 880, minWidth: 420, minHeight: 520, show: false, title: 'Cubix', backgroundColor: nativeTheme.shouldUseDarkColors ? '#101216' : '#f7f8fa', icon: join(resources, 'icon.ico'),
    titleBarStyle: 'hidden', titleBarOverlay: overlay(), webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false }
  })
  nativeTheme.on('updated', () => win?.setTitleBarOverlay(overlay()))
  win.once('ready-to-show', () => { if (!process.env['CUBIX_HIDDEN']) win?.show() })
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) void shell.openExternal(url); return { action: 'deny' } })
  win.webContents.on('will-navigate', (e, url) => { if (!trusted(url)) e.preventDefault() })
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) await win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else await win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus() })

  let closing = false
  app.on('before-quit', (e) => {
    if (closing) return
    e.preventDefault()
    closing = true
    assistant.stopAll(); studio.cancelAll(); components.cancel(); speaker.stop()
    void Promise.race([Promise.all([craft.close(), models.close(), bridge.stop(false), mcp.closeAll(), llm.stop()]), new Promise((r) => setTimeout(r, 5000))]).finally(() => { killAll(); db.close(); app.exit(0) })
  })
}
const overlay = (): Electron.TitleBarOverlayOptions => ({ color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#c9ced8' : '#3b414d', height: 44 })

app.on('window-all-closed', () => app.quit())
if (uninstalling) app.whenReady().then(() => removeDownloads(app.getPath('userData'), join(resources, 'catalog.json'), join(app.getPath('home'), 'CubixData'))).then(() => app.exit(0), (e: Error) => { console.error(e.message); app.exit(1) })
else app.whenReady().then(start).catch((e: Error) => { dialog.showErrorBox(tr('Cubix could not start'), e.stack ?? e.message); app.exit(1) })
