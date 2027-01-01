// Loaded into the app by the offline test: every connection that leaves this computer fails, as without a network, and is written down.
const net = require('node:net'), dns = require('node:dns'), fs = require('node:fs')
const local = (h) => !h || /^(localhost|127\.|::1$|\[::1\])/.test(h)
const note = (h) => { try { fs.appendFileSync(process.env.CUBIX_TEST_OFFLINE_LOG, `${h}\n`) } catch { /* only a log */ } }
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...a) {
  const o = Array.isArray(a[0]) ? a[0][0] : a[0], h = o && typeof o === 'object' ? (o.path ? '' : o.host) : typeof a[1] === 'string' ? a[1] : ''
  if (local(h)) return connect.apply(this, a)
  note(h); process.nextTick(() => this.destroy(Object.assign(new Error('offline test'), { code: 'ENETUNREACH' }))); return this
}
const lookup = dns.lookup
dns.lookup = (h, ...a) => { if (local(h)) return lookup(h, ...a); note(h); process.nextTick(a.at(-1), Object.assign(new Error('offline test'), { code: 'ENOTFOUND' })) }
