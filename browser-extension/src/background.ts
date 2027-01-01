/** Connects the browser with the Cubix desktop app through native messaging and carries out its requests. */
/* eslint-disable @typescript-eslint/no-explicit-any */
declare const __VERSION__: string
const ext: any = (globalThis as any).browser ?? (globalThis as any).chrome
const HOST = 'app.cubix.browser'
let port: any = null, online = false, paused = false, error = '', busy = ''

const ua = navigator.userAgent
const browser = /Firefox\//.test(ua) ? 'firefox' : /Edg\//.test(ua) ? 'edge' : 'chrome'
const browserVersion = /(?:Firefox|Edg|Chrome)\/([\d.]+)/.exec(browser === 'edge' ? ua.slice(ua.indexOf('Edg/')) : ua)?.[1] ?? ''
const enabled = async (): Promise<boolean> => (await ext.storage.local.get({ enabled: true })).enabled

function badge(): void {
  const s = paused ? ['II', '#b7791f'] : online ? ['', '#5b6cff'] : ['!', '#8a8f98']
  void ext.action.setBadgeText({ text: busy && !paused ? '•' : s[0] }); void ext.action.setBadgeBackgroundColor({ color: busy && !paused ? '#5b6cff' : s[1] })
  void ext.runtime.sendMessage({ to: 'popup', ...status() }).catch(() => {})
}
const status = (): object => ({ online, paused, error, busy, browser })
const post = (m: object): void => { try { port?.postMessage(m) } catch { /* the connection is closing */ } }

async function connect(): Promise<void> {
  if (port || !(await enabled())) { badge(); return }
  try { port = ext.runtime.connectNative(HOST) } catch (e) { error = (e as Error).message; badge(); return }
  const mine = port
  port.onMessage.addListener((m: any) => { if (mine === port) void receive(m) })
  port.onDisconnect.addListener((p: any) => {
    error = (p?.error ?? ext.runtime.lastError)?.message ?? ''
    if (mine !== port) return
    port = null; online = false; paused = false; busy = ''; badge(); void clearOverlays()
  })
}
async function disconnect(): Promise<void> { const p = port; port = null; online = false; busy = ''; p?.disconnect(); await clearOverlays(); badge() }

const tabInfo = (t: any): object => ({ id: t.id, title: t.title ?? '', url: t.url ?? '', active: t.active && t.windowId === lastWindow, loading: t.status === 'loading' })
let lastWindow = -1
const web = (t: any): boolean => /^https?:/.test(t.url ?? '') && !t.incognito
async function tabs(): Promise<object[]> {
  lastWindow = (await ext.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null))?.id ?? -1
  return (await ext.tabs.query({})).filter(web).map(tabInfo)
}
let tabTimer: ReturnType<typeof setTimeout> | undefined
const tabsChanged = (): void => { if (!online) return; clearTimeout(tabTimer); tabTimer = setTimeout(() => void tabs().then((t) => post({ event: 'tabs', tabs: t })), 250) }

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** Until the tab has finished loading, at most 20 seconds. Some pages never finish; they are used as they are. */
async function loaded(id: number): Promise<any> {
  for (let i = 0; i < 100; i++) { const t = await ext.tabs.get(id); if (t.status === 'complete') return t; await wait(200) }
  return ext.tabs.get(id)
}
async function inPage(tabId: number, frameId: number, cmd: string, args: object): Promise<any> {
  const target = { tabId, frameIds: [frameId] }
  const work = (async () => {
    await ext.scripting.executeScript({ target, files: ['page.js'] })
    const [r] = await ext.scripting.executeScript({ target, func: (c: string, a: object) => (globalThis as any).__cubix.run(c, a), args: [cmd, args] })
    return r?.result
  })()
  const late = wait(25_000).then(() => { throw new Error('The page does not answer. A browser message may be open that the user has to confirm.') })
  const r = await Promise.race([work, late])
  if (!r) throw new Error('The page was left or cannot be used by extensions.')
  if (!r.ok) throw new Error(r.error)
  return r.result
}
async function frames(tabId: number): Promise<{ frameId: number; url: string }[]> {
  const f = (await ext.webNavigation.getAllFrames({ tabId })) ?? []
  return f.filter((x: any) => x.frameId === 0 || /^https?:/.test(x.url)).slice(0, 25).map((x: any) => ({ frameId: x.frameId, url: x.url }))
}
async function clearOverlays(): Promise<void> { for (const t of (await ext.tabs.query({})).filter(web)) if (touched.has(t.id)) void inPage(t.id, 0, 'overlay', {}).catch(() => {}); touched.clear() }
const touched = new Set<number>()

async function handle(cmd: string, a: any): Promise<any> {
  switch (cmd) {
    case 'tabs': return tabs()
    case 'open': {
      if (!/^https?:\/\//i.test(a.url)) throw new Error('Only web addresses can be opened.')
      let t = a.tab ? await ext.tabs.update(a.tab, { url: a.url }) : await ext.tabs.create({ url: a.url, active: true })
      await wait(150); t = await loaded(t.id); return tabInfo(t)
    }
    case 'back': await ext.tabs.goBack(a.tab); await wait(300); return tabInfo(await loaded(a.tab))
    case 'activate': { const t = await ext.tabs.update(a.tab, { active: true }); await ext.windows.update(t.windowId, { focused: true }); return tabInfo(t) }
    case 'close': await ext.tabs.remove(a.tab); return {}
    case 'tab': return tabInfo(await loaded(a.tab))
    case 'frames': await loaded(a.tab); return frames(a.tab)
    case 'page': if (a.cmd === 'overlay') touched.add(a.tab); return inPage(a.tab, a.frame ?? 0, a.cmd, a.args ?? {})
    case 'reload': setTimeout(() => ext.runtime.reload(), 200); return {}
    default: throw new Error(`Unknown command ${cmd}`)
  }
}
async function receive(m: any): Promise<void> {
  if (m.host === 'online') { online = true; error = ''; post({ event: 'hello', browser, browserVersion, version: __VERSION__, tabs: await tabs() }); badge(); return }
  if (m.host === 'offline') { online = false; paused = false; busy = ''; badge(); void clearOverlays(); return }
  if (m.event === 'state') { paused = !!m.paused; busy = String(m.busy ?? ''); badge(); return }
  if (typeof m.id !== 'number') return
  try { post({ id: m.id, ok: true, result: await handle(m.cmd, m.args ?? {}) }) } catch (e) { post({ id: m.id, ok: false, error: (e as Error).message }) }
}

ext.runtime.onMessage.addListener((m: any, sender: any, reply: (r: object) => void) => {
  if (sender.id !== ext.runtime.id) return false
  if (m.from === 'overlay' || m.from === 'popup') {
    if (m.do === 'pause' || m.do === 'resume' || m.do === 'stop') post({ event: m.do })
    if (m.do === 'enable') void ext.storage.local.set({ enabled: true }).then(connect)
    if (m.do === 'disable') void ext.storage.local.set({ enabled: false }).then(disconnect)
    if (m.do === 'status') { void connect(); void enabled().then((on) => reply({ ...status(), enabled: on })); return true }
  }
  return false
})
for (const e of [ext.tabs.onUpdated, ext.tabs.onRemoved, ext.tabs.onActivated, ext.tabs.onCreated]) e.addListener(tabsChanged)
ext.alarms.create('connect', { periodInMinutes: 1 })
ext.alarms.onAlarm.addListener(() => void connect())
ext.runtime.onStartup.addListener(() => void connect()); ext.runtime.onInstalled.addListener(() => void connect())
void connect()
export {}
