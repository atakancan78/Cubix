import type { ModelDetail, ModelExport, ModelProject, ModelsInfo, ModelStart, ModelTarget, ModelTool, VersionDetail } from './models.ts'
import type { BrowserInfo, BrowserName, BrowserProfile, SitePolicy } from './browser.ts'
import type { CraftDetail, CraftInfo, CraftProject, CraftStart, CraftTool } from './craft.ts'
import type { Feature } from './catalog.ts'
import type { AgentInfo, GameEngine, GameProject, GraphExport, GraphQuestion, GraphState, GraphView, MaterialDetail, MaterialInfo, MaterialTarget, SkillInfo, VerseResult } from './studio.ts'
import type { Approval, ApprovalDecision, Attachment, Chat, ChatEvent, ChatMode, DocumentInfo, Effort, EngineStatus, ImageRequest, Job, McpServerConfig, McpServerState, MediaItem, MediaKind, Memory, Message, MusicRequest, Project, Settings, SetupEvent, SetupInfo, ToolPolicy, UpdateStatus, VideoEditRequest, VideoRequest } from './types.ts'

/** Complete interface between the UI and the main process. */
export interface Api {
  'app.info': () => { version: string; settings: Settings; engine: EngineStatus; running: string[]; approvals: Approval[]; jobs: Job[]; encryption: boolean }
  'settings.save': (patch: Partial<Settings>) => Settings
  'setup.info': () => SetupInfo
  'setup.chooseDir': () => SetupInfo
  'setup.install': (features: Feature[]) => void
  'setup.cancel': () => void
  'setup.verify': (feature: Feature) => string[]
  'setup.remove': (feature: Feature) => SetupInfo
  'engine.start': () => void
  'engine.stop': () => void
  'chats.list': (query: string, projectId?: string) => Chat[]
  'chats.create': (mode: ChatMode, projectId: string | null, agent?: string | null) => Chat
  'chats.update': (id: string, patch: { title?: string; projectId?: string | null; mode?: ChatMode }) => void
  'chats.remove': (id: string) => void
  'chats.messages': (id: string) => Message[]
  'chats.export': (id: string) => boolean
  'chat.send': (id: string, text: string, attachments: Attachment[], effort: Effort) => void
  'chat.edit': (id: string, messageId: string, text: string, effort: Effort) => void
  'chat.regenerate': (id: string, effort: Effort) => void
  'chat.stop': (id: string) => void
  'chat.approve': (approvalId: string, decision: ApprovalDecision) => void
  'files.pick': (what: 'any' | 'image' | 'video' | 'audio') => string[]
  'files.pickFolder': () => string | null
  'files.attach': (chatId: string, paths: string[]) => { attachments: Attachment[]; errors: string[] }
  'files.saveRecording': (data: Uint8Array) => string
  'files.savePasted': (data: Uint8Array, ext: string) => string
  'files.preview': (path: string) => string
  'projects.list': () => Project[]
  'projects.save': (p: { id?: string; name: string; instructions: string; folder: string | null }) => Project
  'projects.remove': (id: string) => void
  'projects.documents': (id: string) => DocumentInfo[]
  'projects.addDocuments': (id: string, paths: string[]) => { errors: string[] }
  'documents.remove': (id: string) => void
  'memory.list': () => Memory[]
  'memory.add': (text: string) => void
  'memory.remove': (id: string) => void
  'media.list': (kind: MediaKind) => MediaItem[]
  'media.image': (r: ImageRequest) => MediaItem
  'media.video': (r: VideoRequest) => MediaItem
  'media.editVideo': (r: VideoEditRequest) => MediaItem
  'media.music': (r: MusicRequest) => MediaItem
  'media.speech': (text: string, speed: number) => MediaItem
  'media.speak': (text: string) => Uint8Array
  'media.transcribe': (path: string) => string
  'media.cancel': (jobId: string) => void
  'media.dismiss': (jobId: string) => void
  'media.remove': (id: string) => void
  'media.saveAs': (id: string) => boolean
  'media.reveal': (id: string) => void
  'media.path': (id: string) => string
  'mcp.list': () => McpServerState[]
  'mcp.save': (c: Omit<McpServerConfig, 'id' | 'policies'> & { id?: string }) => void
  'mcp.import': (json: string) => number
  'mcp.remove': (id: string) => void
  'mcp.connect': (id: string) => void
  'mcp.disconnect': (id: string) => void
  'mcp.policy': (id: string, tool: string, policy: ToolPolicy) => void
  'mcp.resource': (id: string, uri: string) => string
  'craft.info': () => CraftInfo
  'craft.pickTarget': (what: 'file' | 'folder') => string | null
  'craft.create': (s: CraftStart) => CraftProject
  'craft.detail': (id: string) => CraftDetail
  'craft.tools': (id: string) => CraftTool[]
  'craft.use': (id: string, tool: string, args: Record<string, unknown>) => string
  'craft.toggle': (tool: string, on: boolean) => void
  'craft.continue': (id: string, text: string) => void
  'craft.setDeep': (id: string, deep: boolean) => void
  'craft.open': (id: string, what: 'folder' | 'result' | 'backup') => void
  'craft.remove': (id: string) => void
  'models.info': () => ModelsInfo
  'models.pick': (what: 'model' | 'picture') => string | null
  'models.create': (s: ModelStart) => ModelProject
  'models.detail': (id: string, model?: string) => ModelDetail
  'models.version': (id: string, version: string) => VersionDetail
  'models.glb': (id: string, version: string, textured: boolean) => Uint8Array
  'models.sheet': (id: string, version: string) => string
  'models.continue': (id: string, text: string, part: string) => void
  'models.restore': (id: string, version: string) => void
  'models.paint': (id: string, version: string, part: string, material: string, meters: number) => void
  'models.export': (id: string, version: string, target: ModelTarget) => ModelExport
  'models.toGame': (id: string, version: string, game: string) => ModelExport
  'models.tools': (id: string) => ModelTool[]
  'models.toggle': (tool: string, on: boolean) => void
  'models.open': (id: string) => void
  'models.remove': (id: string) => void
  'models.rendered': (key: string, png: Uint8Array | null) => void
  'browser.info': () => BrowserInfo
  'browser.refresh': () => void
  'browser.enable': (on: boolean) => void
  'browser.connect': (name: BrowserName, on: boolean) => void
  'browser.test': (name: BrowserName) => number
  'browser.openFolder': (name: BrowserName) => void
  'browser.openStore': (name: BrowserName) => void
  'browser.pause': (on: boolean) => void
  'browser.stop': () => void
  'browser.site': (url: string, policy: SitePolicy | null) => void
  'browser.clearLog': () => void
  'browser.profiles': () => BrowserProfile[]
  'browser.saveProfiles': (list: BrowserProfile[]) => BrowserProfile[]
  'studio.skills': () => SkillInfo[]
  'studio.agents': () => AgentInfo[]
  'studio.source': (kind: 'skill' | 'agent', name: string) => { description: string; body: string }
  'studio.save': (kind: 'skill' | 'agent', name: string, description: string, body: string) => void
  'studio.remove': (kind: 'skill' | 'agent', name: string) => void
  'studio.projects': () => GameProject[]
  'studio.addProject': () => Project | null
  'studio.createProject': (engine: Extract<GameEngine, 'godot' | 'web'>, name: string) => Project | null
  'studio.setupTeam': (projectId: string) => void
  'studio.connectUefn': () => void
  'studio.checkVerse': (projectId: string) => VerseResult
  'studio.openFolder': (projectId: string) => void
  'graph.build': (projectId: string, documents?: boolean) => GraphState
  'graph.view': (projectId: string) => GraphView
  'graph.ask': (projectId: string, what: GraphQuestion, a: string, b: string) => string
  'graph.export': (projectId: string, format: GraphExport) => string
  'graph.addMcp': (projectId: string) => void
  'materials.list': () => MaterialInfo[]
  'materials.templates': () => string[]
  'materials.fromTemplate': (template: string, name: string) => MaterialInfo
  'materials.import': () => MaterialInfo | null
  'materials.detail': (id: string) => MaterialDetail
  'materials.maps': (id: string) => Record<string, Uint8Array>
  'materials.set': (id: string, changes: { node: string; name: string; value: unknown }[]) => MaterialInfo
  'materials.export': (id: string, target: MaterialTarget, size: number, projectId: string | null) => { folder: string; files: string[] }
  'materials.open': (id: string | null) => void
  'materials.paint': () => boolean
  'materials.remove': (id: string) => void
  'materials.reveal': (id: string) => void
  'data.open': () => void
  'data.wipe': () => boolean
  'update.status': () => UpdateStatus
  'update.check': () => void
  'update.install': () => void
  'link.open': (url: string) => void
}
export type Channel = keyof Api
export interface Events {
  chat: ChatEvent; setup: SetupEvent; engine: EngineStatus; job: Job; mcp: McpServerState[]; browser: BrowserInfo; craft: CraftInfo; models: ModelsInfo; render: { key: string; glb: Uint8Array }; materials: null; update: UpdateStatus
}
export interface Bridge {
  language: string
  invoke<C extends Channel>(channel: C, ...args: Parameters<Api[C]>): Promise<Awaited<ReturnType<Api[C]>>>
  on<E extends keyof Events>(event: E, fn: (data: Events[E]) => void): () => void
  pathOf(file: File): string
}
