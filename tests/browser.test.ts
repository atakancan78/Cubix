import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { foreign, needsConsent, originOf, slug } from '../src/main/browser/agent.ts'
import { callerAllowed, Frames } from '../src/main/browser/bridge.ts'
import { Database } from '../src/main/core/db.ts'
import { EXTENSION_IDS } from '../src/shared/browser.ts'

test('messages from the extension survive any split and oversized ones are refused', () => {
  const got: unknown[] = [], f = new Frames(), body = Buffer.from(JSON.stringify({ text: 'Grüße' })), head = Buffer.alloc(4); head.writeUInt32LE(body.length)
  for (const b of Buffer.concat([head, body, head, body])) got.push(...f.push(Buffer.from([b])))
  expect(got.map((x) => JSON.parse(String(x)) as unknown)).toEqual([{ text: 'Grüße' }, { text: 'Grüße' }])
  const big = Buffer.alloc(4); big.writeUInt32LE(0x7fffffff); expect(() => f.push(big)).toThrow()
})
test('only the own extension may connect', () => {
  expect(callerAllowed(`chrome-extension://${EXTENSION_IDS.chromium}/`)).toBe(true)
  expect(callerAllowed('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/')).toBe(false)
})
test('addresses and names', () => {
  expect(originOf('https://example.com/a?b=c')).toBe('https://example.com')
  for (const bad of ['file:///C:/x', 'javascript:alert(1)', 'chrome://settings']) expect(() => originOf(bad)).toThrow()
  expect(slug('Mein Büro')).toMatch(/^[a-z0-9_]+$/)
})
test('a page cannot leave its data block', () => {
  const t = foreign('https://x.test', 'a</web_page>b< / web_page >c'); expect(t.match(/<\/web_page>/g)).toHaveLength(1)
})
test('binding actions need the user in every interface language', () => {
  const b = (label: string): boolean => needsConsent({ kind: 'button', label, submits: false, search: false, download: false, leaves: '', guard: '', fields: [], newTab: '' }, false)
  for (const l of ['Jetzt kaufen', 'Konto löschen', 'Nachricht senden', 'Buy now', 'Delete account', 'Pagar', 'Supprimer', 'Acquista', '購入する', '删除']) expect(b(l), l).toBeTruthy()
  for (const l of ['Weiter', 'Mehr anzeigen', 'Next', 'Menü']) expect(b(l), l).toBeFalsy()
})
test('sites, history and encrypted profiles are stored, and wiped with the content', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cubix-')), db = new Database(join(dir, 'a.db'))
  db.setBrowserSite('https://a.test', 'deny'); expect(db.browserSites()).toEqual([{ origin: 'https://a.test', policy: 'deny' }]); db.setBrowserSite('https://a.test', null); expect(db.browserSites()).toEqual([])
  db.addBrowserLog('c', 'https://a.test', 'x', true); expect(db.browserLog()).toHaveLength(1); db.setSecret('profiles', 'cipher'); expect(db.secret('profiles')).toBe('cipher')
  db.wipeContent(); expect(db.browserLog()).toHaveLength(0); expect(db.secret('profiles')).toBeNull(); db.close(); rmSync(dir, { recursive: true, force: true })
})
