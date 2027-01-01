export type BrowserName = 'chrome' | 'edge' | 'firefox'
export interface BrowserTab { id: number; title: string; url: string; active: boolean; loading: boolean }
export interface BrowserState {
  name: BrowserName; installed: boolean; version: string
  /** Cubix is registered with this browser, so its extension may connect. */
  registered: boolean
  /** Disconnected by the user. */
  off: boolean
  /** Address of the extension page, folder of the extension and store address (empty until it is published). */
  page: string; folder: string; store: string
  connected: boolean; extensionVersion: string; tabs: BrowserTab[]
}
export type SitePolicy = 'allow' | 'deny'
export interface BrowserLog { id: number; chatId: string; chat: string; at: number; site: string; action: string; ok: boolean }
export interface BrowserInfo {
  enabled: boolean; paused: boolean; browsers: BrowserState[]
  /** Chats in which Qwen4 is working in the browser right now. */
  active: { chatId: string; chat: string; action: string; browser: BrowserName }[]
  sites: { origin: string; policy: SitePolicy }[]; log: BrowserLog[]
}
export interface ProfileField { key: string; label: string; value: string; allowed: boolean }
export interface BrowserProfile { id: string; name: string; fields: ProfileField[] }
/** Fixed IDs of the self-built extension. The store versions get their own IDs, see docs/browser-agent.md. */
export const EXTENSION_IDS: { chromium: string[]; firefox: string[] } = { chromium: ['jhklfaahnckcfmeacbaglemgjeilkaai'], firefox: ['browser-agent@cubix.app'] }
