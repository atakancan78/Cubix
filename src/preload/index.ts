import { contextBridge, ipcRenderer, webUtils } from 'electron'

const EVENTS = ['chat', 'setup', 'engine', 'job', 'mcp', 'browser', 'craft', 'models', 'render', 'materials', 'update']
contextBridge.exposeInMainWorld('cubix', {
  language: ipcRenderer.sendSync('cubix-language') as string,
  invoke: async (channel: string, ...args: unknown[]) => {
    const r = (await ipcRenderer.invoke('cubix', channel, args)) as { ok: true; value: unknown } | { ok: false; error: string }
    if (!r.ok) throw new Error(r.error)
    return r.value
  },
  on: (event: string, fn: (d: unknown) => void) => {
    if (!EVENTS.includes(event)) throw new Error('Unknown event')
    const h = (_: unknown, d: unknown): void => fn(d)
    ipcRenderer.on(`cubix:${event}`, h)
    return () => { ipcRenderer.removeListener(`cubix:${event}`, h) }
  },
  pathOf: (f: File) => webUtils.getPathForFile(f)
})
