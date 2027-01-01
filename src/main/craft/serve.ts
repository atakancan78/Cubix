import { createReadStream } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, relative, isAbsolute } from 'node:path'

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary' }
/** Runs inside the checked page: reports script errors and whether anything is visible. With ?cubix-try it also presses the buttons and the usual game keys once. */
const PROBE = `<script>(()=>{const say=(t,m)=>{try{navigator.sendBeacon('/.cubix',JSON.stringify([t,String(m).slice(0,400)]))}catch{}};
addEventListener('error',e=>{if(e.message)say('error',e.message+' ('+String(e.filename||'').split('/').pop().split('?')[0]+':'+e.lineno+')')});addEventListener('unhandledrejection',e=>say('error',e.reason&&e.reason.message||e.reason));
const wait=t=>new Promise(r=>setTimeout(r,t));addEventListener('load',async()=>{await wait(300);const b=document.body;say('seen',(b.innerText||'').trim().length+b.querySelectorAll('canvas,img,svg,video').length);
if(!location.search.includes('cubix-try'))return;window.alert=()=>{};window.confirm=()=>false;window.prompt=()=>null;
for(const x of [...document.querySelectorAll('button,[role=button]')].filter(x=>!x.closest('form')).slice(0,12)){if(x.isConnected&&x.getClientRects().length&&!x.disabled){x.click();await wait(60)}}
for(const k of ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown',' ','Enter'])for(const t of ['keydown','keyup']){(document.activeElement||b).dispatchEvent(new KeyboardEvent(t,{key:k,code:k===' '?'Space':k,bubbles:true}));await wait(30)}
await wait(900);say('tried',1)})})()</script>`
/** Shows a finished web project on this computer only. Files outside the folder and hidden files are never served. */
export async function serve(folder: string, watch = false): Promise<{ url: string; missing: string[]; errors: string[]; seen: () => number | null; tried: () => boolean; close: () => void }> {
  const root = await realpath(folder), missing: string[] = [], errors: string[] = []; let seen: number | null = null, tried = false
  const server = createServer((req, res) => {
    void (async () => {
      const host = req.headers.host ?? '', port = (server.address() as AddressInfo).port
      if (host !== `127.0.0.1:${port}`) { res.writeHead(403).end(); return }
      if (watch && req.method === 'POST' && req.url === '/.cubix') {
        let body = ''; for await (const c of req) { body += String(c); if (body.length > 4000) break }
        const [kind, text] = JSON.parse(body) as [string, string]
        if (kind === 'error' && errors.length < 10 && !errors.includes(text)) errors.push(text); else if (kind === 'seen') seen = Number(text); else if (kind === 'tried') tried = true
        res.writeHead(204).end(); return
      }
      let p = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'
      const file = await realpath(join(root, p)), rel = relative(root, file)
      if (rel.startsWith('..') || isAbsolute(rel) || /(^|[\\/])\./.test(rel) || !(await stat(file)).isFile()) throw new Error('outside')
      res.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
      if (watch && /\.html?$/i.test(file)) { const t = await readFile(file, 'utf8'), at = /<head[^>]*>/i.exec(t) ?? /<html[^>]*>/i.exec(t) ?? /<!doctype[^>]*>/i.exec(t), n = at ? at.index + at[0].length : 0; res.end(t.slice(0, n) + PROBE + t.slice(n)); return }
      createReadStream(file).on('error', () => res.destroy()).pipe(res)
    })().catch(() => { const u = req.url ?? ''; if (u !== '/favicon.ico' && !missing.includes(u)) missing.push(u); res.writeHead(404).end('not found') })
  })
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok) })
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, missing, errors, seen: () => seen, tried: () => tried, close: () => { server.closeAllConnections(); server.close() } }
}
