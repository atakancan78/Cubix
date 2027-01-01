/** Creates resources/icon.ico from the Cubix cube: npx electron scripts/make-icon.cjs */
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const src = readFileSync(join(__dirname, '../src/renderer/ui.tsx'), 'utf8')
const svg = src.slice(src.indexOf('<defs>'), src.indexOf('</svg>')).replace(/ \/>/g, '/>').replace(/stopColor/g, 'stop-color').replace(/strokeOpacity/g, 'stroke-opacity').replace(/strokeWidth/g, 'stroke-width')
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 300, height: 300, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } })
  await w.loadURL('data:text/html,<body></body>')
  const sizes = [16, 24, 32, 48, 64, 128, 256], pngs = []
  for (const s of sizes) {
    const url = await w.webContents.executeJavaScript(`new Promise((ok,no)=>{const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=c.height=${s};c.getContext('2d').drawImage(i,0,0,${s},${s});ok(c.toDataURL('image/png'))};i.onerror=()=>no(new Error('SVG'));i.src='data:image/svg+xml;utf8,'+encodeURIComponent(${JSON.stringify(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 64 64">${svg}</svg>`)})})`)
    pngs.push(Buffer.from(url.split(',')[1], 'base64'))
  }
  const head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4)
  let off = head.length
  sizes.forEach((s, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(pngs[i].length, o + 8); head.writeUInt32LE(off, o + 12); off += pngs[i].length })
  writeFileSync(join(__dirname, '../resources/icon.ico'), Buffer.concat([head, ...pngs])); writeFileSync(join(__dirname, '../resources/icon.png'), pngs.at(-1)); app.quit()
}).catch((e) => { console.error(e); app.exit(1) })
