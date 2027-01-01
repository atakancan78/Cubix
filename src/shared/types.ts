import type { Component, DownloadProgress, Feature } from './catalog.ts'

export type Effort = 'off' | 'low' | 'high' | 'xhigh'
export type ChatMode = 'chat' | 'agent'

export interface Hardware {
  cpu: string
  cores: number
  ramGB: number
  gpus: { name: string; vendor: 'nvidia' | 'amd' | 'intel' | 'other'; vramGB: number; driver: string }[]
}
export interface Settings {
  /** 'system' or a language code from i18n.ts */
  language: string
  theme: 'system' | 'dark' | 'light'
  sidebarWidth: number
  sidebarOpen: boolean
  effort: Effort
  contextTokens: number
  memoryEnabled: boolean
  autoApproveWrites: boolean
  /** Qwen4 may use the connected browser. */
  browserEnabled: boolean
  /** Craft tools the user has switched off, separated by commas. */
  craftDisabled: string
  /** Switched-off tools of the 3D engine; "+name" switches on a tool that is off by default. */
  modelsDisabled: string
  /** Browsers the user has disconnected, separated by commas. */
  browsersOff: string
  autoUnloadMinutes: number
  checkUpdates: boolean
  /** Friendly reminder after every ten minutes of active use. */
  donateReminder: boolean
  instructions: string
  /** Voice for text to speech, 0 to 9 */
  voice: number
  disabledSkills: string[]
}
export const DEFAULT_SETTINGS: Settings = {
  language: 'system', theme: 'system', sidebarWidth: 270, sidebarOpen: true, effort: 'high', contextTokens: 0, memoryEnabled: true,
  autoApproveWrites: false, craftDisabled: '', modelsDisabled: '', browserEnabled: false, browsersOff: '', autoUnloadMinutes: 15, checkUpdates: false, donateReminder: true, instructions: '', voice: 0, disabledSkills: []
}
export interface ToolCall { id: string; name: string; arguments: string }
export interface Attachment { id: string; name: string; kind: 'image' | 'document' | 'audio'; path?: string; documentId?: string; chars?: number }
export interface MediaRef { id: string; kind: MediaKind; name: string }
export interface GenStats { promptTokens: number; outputTokens: number; tokensPerSecond: number; ms: number }
export interface Message {
  id: string; chatId: string; role: 'user' | 'assistant' | 'tool'
  content: string; reasoning?: string; toolCalls?: ToolCall[]
  toolCallId?: string; toolName?: string; isError?: boolean
  /** Pictures a tool shows to the model. */
  see?: string[]
  attachments?: Attachment[]; media?: MediaRef[]; stats?: GenStats; createdAt: number
}
export interface Chat { id: string; title: string; projectId: string | null; mode: ChatMode; /** null: normal chat, 'studio': game development lead, otherwise the name of an agent */ agent: string | null; createdAt: number; updatedAt: number; snippet?: string }
export interface Project { id: string; name: string; instructions: string; folder: string | null; createdAt: number }
export interface DocumentInfo { id: string; name: string; chars: number; parts: number; projectId: string | null; createdAt: number }
export interface Memory { id: string; text: string; createdAt: number }
export interface PlanStep { text: string; status: 'pending' | 'active' | 'done' }

export interface Approval { id: string; chatId: string; tool: string; title: string; detail: string; external: boolean; canRemember: boolean; handover?: boolean }
export type ApprovalDecision = 'once' | 'session' | 'deny'

export type ChatEvent =
  | { type: 'status'; chatId: string; status: 'queued' | 'loading' | 'thinking' | 'idle'; detail?: string }
  | { type: 'message'; chatId: string; message: Message }
  | { type: 'delta'; chatId: string; messageId: string; content?: string; reasoning?: string }
  | { type: 'plan'; chatId: string; steps: PlanStep[] }
  | { type: 'title'; chatId: string; title: string }
  | { type: 'approval'; approval: Approval }
  | { type: 'approval-done'; id: string }
  | { type: 'error'; chatId: string; message: string }

export type MediaKind = 'image' | 'video' | 'music' | 'speech'
export interface MediaItem { id: string; kind: MediaKind; name: string; prompt: string; params: Record<string, unknown>; createdAt: number }
export interface ImageRequest { prompt: string; width: number; height: number; seed: number; references?: string[]; format: 'png' | 'jpg' | 'webp' }
export interface VideoRequest { prompt: string; width: number; height: number; seconds: number; seed: number; image?: string; format: 'mp4' | 'webm'; /** Qwen4 describes the scene in detail first (default). */ refine?: boolean }
export interface VideoEditRequest { input: string; start: number; end: number; width: number; speed: number; mute: boolean; format: 'mp4' | 'webm' | 'gif' }
export interface MusicRequest { prompt: string; lyrics: string; instrumental: boolean; seconds: number; seed: number; bpm: number; format: 'mp3' | 'wav' | 'flac' | 'ogg' }
export interface Job { id: string; kind: MediaKind | 'transcribe'; label: string; status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'; progress: number; stage: string; error?: string; item?: MediaItem }

export type ToolPolicy = 'ask' | 'allow' | 'deny'
export interface McpServerConfig {
  id: string; name: string; transport: 'stdio' | 'http'
  command?: string; args?: string[]; cwd?: string; env?: Record<string, string>
  url?: string; headers?: Record<string, string>
  enabled: boolean; policies: Record<string, ToolPolicy>
}
export interface McpServerState {
  config: McpServerConfig; status: 'off' | 'connecting' | 'connected' | 'error'; error?: string; serverName?: string
  tools: { name: string; description: string; readOnly: boolean; destructive: boolean }[]
  resources: { uri: string; name: string; description: string }[]
}

export interface FeatureStatus { feature: Feature; ready: boolean; components: { component: Component; installed: boolean; missing: number }[] }
export interface SetupInfo { dataDir: string; freeBytes: number; hardware: Hardware; features: FeatureStatus[]; running: Feature[]; warnings: string[] }
export type SetupEvent =
  | { type: 'progress'; feature: Feature; progress: DownloadProgress; featureReceived: number; featureTotal: number }
  | { type: 'finished'; feature: Feature }
  | { type: 'failed'; feature: Feature; error: string; cancelled: boolean }
export interface EngineStatus { state: 'stopped' | 'starting' | 'ready' | 'error'; model: string; backend: string; contextTokens: number; error?: string }
export interface UpdateStatus { state: 'unconfigured' | 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error'; version?: string; percent?: number; error?: string }
