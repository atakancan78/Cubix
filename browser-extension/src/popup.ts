/* eslint-disable @typescript-eslint/no-explicit-any */
const ext: any = (globalThis as any).browser ?? (globalThis as any).chrome
const t = (k: string): string => ext.i18n.getMessage(k) || k
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
let s: any = {}
function show(n: any): void {
  s = { ...s, ...n }
  const off = s.enabled === false
  $('state').className = off ? '' : s.paused ? 'wait' : s.online ? 'on' : ''
  $('state').querySelector('span')!.textContent = off ? t('off') : s.paused ? t('paused') : s.online ? t('connected') : t('waiting')
  $('text').textContent = off ? t('offText') : s.online ? s.busy || t('ready') : /not found|No such native/i.test(s.error) ? t('noHost') : t('startCubix')
  $('pause').hidden = $('stop').hidden = off || !s.online || !s.busy
  $('pause').textContent = s.paused ? t('resume') : t('pause'); $('stop').textContent = t('stop')
  $('toggle').textContent = off ? t('connect') : t('disconnect'); $('toggle').className = off ? 'main' : ''
}
const send = (d: string): Promise<any> => ext.runtime.sendMessage({ from: 'popup', do: d })
$('pause').onclick = () => void send(s.paused ? 'resume' : 'pause'); $('stop').onclick = () => void send('stop')
$('toggle').onclick = () => { const on = s.enabled === false; void send(on ? 'enable' : 'disable'); show({ enabled: on, online: false }) }
ext.runtime.onMessage.addListener((m: any) => { if (m.to === 'popup') show(m) })
void send('status').then(show)
export {}
