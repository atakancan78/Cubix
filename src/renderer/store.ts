import { locale } from './i18n.ts'
import { useSyncExternalStore } from 'react'
import type { Bridge } from '../shared/api.ts'
import type { CraftInfo } from '../shared/craft.ts'
import type { ModelsInfo } from '../shared/models.ts'
import type { BrowserInfo } from '../shared/browser.ts'
import { DEFAULT_SETTINGS, type Approval, type Chat, type EngineStatus, type Job, type McpServerState, type Message, type PlanStep, type Project, type Settings, type SetupInfo, type UpdateStatus } from '../shared/types.ts'
import type { DownloadProgress, Feature } from '../shared/catalog.ts'

declare global { interface Window { cubix: Bridge } }
let pending = 0
/** Calls to the main process that have not finished, such as importing a file or changing a project. */
export const pendingCalls = (): number => pending
export const api: Bridge['invoke'] = (channel, ...args) => { pending++; return window.cubix.invoke(channel, ...args).finally(() => { pending-- }) }

export type View = 'chat' | 'agent' | 'image' | 'video' | 'music' | 'audio' | 'projects' | 'mcp' | 'browser' | 'craft' | 'studio' | 'settings'
export interface FeatureProgress { received: number; total: number; phase: DownloadProgress['phase']; speed: number; error?: string }
interface State {
  loaded: boolean; view: View; chatId: string | null; version: string; encryption: boolean
  settings: Settings; engine: EngineStatus; setup: SetupInfo | null; progress: Partial<Record<Feature, FeatureProgress>>
  chats: Chat[]; projects: Project[]; projectFilter: string | null
  messages: Record<string, Message[]>; status: Record<string, { status: string; detail?: string } | undefined>; plans: Record<string, PlanStep[] | undefined>; errors: Record<string, string | undefined>
  approvals: Approval[]; jobs: Job[]; mcp: McpServerState[]; browser: BrowserInfo | null; craft: CraftInfo | null; models: ModelsInfo | null; update: UpdateStatus
  toast: { id: number; text: string; bad: boolean } | null; mediaVersion: number; materialVersion: number; studioTab: StudioTab; studioProject: string | null
}
export type StudioTab = 'agents' | 'skills' | 'uefn' | 'fortnite' | 'models' | 'maker' | 'materials' | 'graph' | 'mcp' | 'projects' | 'review'
let state: State = {
  loaded: false, view: 'chat', chatId: null, version: '', encryption: true, settings: DEFAULT_SETTINGS, engine: { state: 'stopped', model: '', backend: '', contextTokens: 0 }, setup: null, progress: {},
  chats: [], projects: [], projectFilter: null, messages: {}, status: {}, plans: {}, errors: {}, approvals: [], jobs: [], mcp: [], browser: null, craft: null, models: null, update: { state: 'unconfigured' }, toast: null, mediaVersion: 0, materialVersion: 0, studioTab: 'agents', studioProject: null
}
const subs = new Set<() => void>()
export const get = (): State => state
export const set = (p: Partial<State> | ((s: State) => Partial<State>)): void => { state = { ...state, ...(typeof p === 'function' ? p(state) : p) }; for (const f of subs) f() }
export const useStore = <T,>(pick: (s: State) => T): T => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => pick(state))

let toastId = 0
export function toast(text: string, bad = false): void {
  const id = ++toastId
  set({ toast: { id, text, bad } })
  setTimeout(() => { if (state.toast?.id === id) set({ toast: null }) }, bad ? 8000 : 3500)
}
/** Runs an action and shows errors to the user. */
export async function act<T>(p: Promise<T>): Promise<T | undefined> { try { return await p } catch (e) { toast((e as Error).message, true); return undefined } }

let query = ''
export async function loadChats(q = query): Promise<void> { query = q; set({ chats: await api('chats.list', q) }) }
export const loadProjects = async (): Promise<void> => set({ projects: await api('projects.list') })
export const loadSetup = async (): Promise<void> => set({ setup: await api('setup.info') })
export async function openChat(id: string): Promise<void> {
  const messages = await api('chats.messages', id)
  const chat = state.chats.find((c) => c.id === id)
  set((s) => ({ chatId: id, view: chat?.mode === 'agent' ? 'agent' : 'chat', messages: { ...s.messages, [id]: messages } }))
}
export async function saveSettings(p: Partial<Settings>): Promise<void> { const s = await act(api('settings.save', p)); if (s) set({ settings: s }) }

const upsert = (list: Message[] = [], m: Message): Message[] => (list.some((x) => x.id === m.id) ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m])

export async function init(): Promise<void> {
  const on = window.cubix.on.bind(window.cubix)
  // Text deltas are bundled per frame so fast answers do not slow down the interface.
  let pending: { chatId: string; messageId: string; content: string; reasoning: string }[] = [], frame = 0
  const flush = (): void => {
    frame = 0
    const list = pending; pending = []
    if (list.length) set((s) => { const messages = { ...s.messages }; for (const d of list) messages[d.chatId] = (messages[d.chatId] ?? []).map((m) => (m.id === d.messageId ? { ...m, content: m.content + d.content, reasoning: (m.reasoning ?? '') + d.reasoning } : m)); return { messages } })
  }
  on('chat', (e) => {
    if (e.type === 'delta') {
      const last = pending.at(-1)
      if (last?.messageId === e.messageId) { last.content += e.content ?? ''; last.reasoning += e.reasoning ?? '' } else pending.push({ chatId: e.chatId, messageId: e.messageId, content: e.content ?? '', reasoning: e.reasoning ?? '' })
      frame ||= requestAnimationFrame(flush)
      return
    }
    flush()
    if (e.type === 'message') set((s) => ({ messages: { ...s.messages, [e.chatId]: upsert(s.messages[e.chatId], e.message) }, errors: { ...s.errors, [e.chatId]: undefined } }))
    else if (e.type === 'status') { set((s) => ({ status: { ...s.status, [e.chatId]: e.status === 'idle' ? undefined : { status: e.status, ...(e.detail ? { detail: e.detail } : {}) } } })); if (e.status === 'idle') void loadChats() }
    else if (e.type === 'plan') set((s) => ({ plans: { ...s.plans, [e.chatId]: e.steps } }))
    else if (e.type === 'title') void loadChats()
    else if (e.type === 'approval') set((s) => ({ approvals: [...s.approvals, e.approval] }))
    else if (e.type === 'approval-done') set((s) => ({ approvals: s.approvals.filter((a) => a.id !== e.id) }))
    else if (e.type === 'error') set((s) => ({ errors: { ...s.errors, [e.chatId]: e.message } }))
  })
  on('engine', (engine) => set({ engine }))
  on('job', (j) => set((s) => ({ jobs: s.jobs.some((x) => x.id === j.id) ? s.jobs.map((x) => (x.id === j.id ? j : x)) : [...s.jobs, j], ...(j.status === 'done' ? { mediaVersion: s.mediaVersion + 1 } : {}) })))
  on('materials', () => set((s) => ({ materialVersion: s.materialVersion + 1 })))
  on('craft', (craft) => set({ craft })); on('models', (models) => set({ models }))
  on('render', ({ key, glb }) => { void import('./viewer.ts').then((v) => v.sheet(glb)).catch(() => null).then((png) => api('models.rendered', key, png)) })
  on('browser', (browser) => set({ browser }))
  on('mcp', (mcp) => set({ mcp })); on('update', (update) => set({ update }))
  on('setup', (e) => {
    if (e.type === 'progress') set((s) => ({ progress: { ...s.progress, [e.feature]: { received: e.featureReceived, total: e.featureTotal, phase: e.progress.phase, speed: e.progress.bytesPerSecond } } }))
    else {
      set((s) => { const progress = { ...s.progress }; if (e.type === 'failed' && !e.cancelled) progress[e.feature] = { received: 0, total: 1, phase: 'download', speed: 0, error: e.error }; else delete progress[e.feature]; return { progress } })
      void loadSetup()
    }
  })
  const [info, setup, mcp, update, browser, craft, models] = await Promise.all([api('app.info'), api('setup.info'), api('mcp.list'), api('update.status'), api('browser.info'), api('craft.info'), api('models.info'), loadChats(), loadProjects()])
  set({ loaded: true, version: info.version, settings: info.settings, engine: info.engine, approvals: info.approvals, jobs: info.jobs, encryption: info.encryption, setup, mcp, update, browser, craft, models, status: Object.fromEntries(info.running.map((id) => [id, { status: 'thinking' }])) })
}
export const isReady = (f: Feature): boolean => state.setup?.features.find((x) => x.feature === f)?.ready ?? false
export const useReady = (f: Feature): boolean => useStore((s) => s.setup?.features.find((x) => x.feature === f)?.ready ?? false)
export const gb = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`)
