import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { differences, firstUrl, guessIntent } from '../src/main/craft/index.ts'
import { access, condense } from '../src/main/craft/rules.ts'
import { serve } from '../src/main/craft/serve.ts'

test('only analysis tools are offered', () => {
  for (const t of ['core_target_triage', 'native_functions_list', 'game_pak_list', 'web_pixels_compare', 'managed_members_list', 'js_app_map']) expect(access(t), t).toBe('read')
  expect(access('web_site_open')).toBe('web'); expect(access('core_archive_extract')).toBe('write')
  for (const t of ['settings_set', 'setup_apply', 'plugins_add', 'engines_install', 'core_action_approve', 'adb_app_install', 'frida_script_run', 'assets_key_set', 'ai_model_set', 'rebuild_start', 'project_play', 'build_command_run', 'native_gdb_command_run', 'native_rizin_command_run', 'native_cutter_command_run', 'managed_ilspy_decompile', 'web_site_sign_in', 'web_browser_connect', 'runtime_ui_walkthrough_record', 'something_new']) expect(access(t), t).toBeNull()
})
test('address and kind of task from plain language', () => {
  expect(firstUrl('Analysiere https://example.com/a?b=1, bitte.')).toBe('https://example.com/a?b=1'); expect(firstUrl('ohne Adresse')).toBe('')
  expect(guessIntent('Analysiere diese Seite', 'https://a.test')).toBe('analyze'); expect(guessIntent('Rekonstruiere diese Seite', 'https://a.test')).toBe('create'); expect(guessIntent('Verbessere mein Projekt', 'C:/x')).toBe('improve'); expect(guessIntent('Ein Spiel', '')).toBe('create')
})
test('records are shortened without losing evidence id and limits', () => {
  const t = condense(`${JSON.stringify({ id: 'ev_1', confidence: 'observed', coverage: { examined: 5, total: 9, next_offset: 5 }, limitations: [{ message: 'static only' }], environment: { x: 1 }, result: { a: 1 } })}\nnote`)
  expect(t).toContain('ev_1'); expect(t).toContain('offset 5'); expect(t).toContain('static only'); expect(t).not.toContain('environment')
  expect(condense('{"error":{"message":"no","remediation":"do"}}')).toBe('Error: no do')
})
test('the preview server stays inside its folder, and changes are listed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cubix-')), a = join(dir, 'a'), b = join(dir, 'b'); for (const d of [a, b]) mkdirSync(d)
  writeFileSync(join(a, 'same.txt'), '1'); writeFileSync(join(b, 'same.txt'), '1'); writeFileSync(join(a, 'x.txt'), '1'); writeFileSync(join(b, 'x.txt'), '2'); writeFileSync(join(a, 'old.txt'), ''); writeFileSync(join(b, 'index.html'), 'hi'); writeFileSync(join(b, '.env'), 'secret'); writeFileSync(join(dir, 'private.txt'), 'p')
  expect((await differences(a, b)).map((f) => `${f.state} ${f.path}`).sort()).toEqual(['added .env', 'added index.html', 'changed x.txt', 'removed old.txt'])
  const s = await serve(b); expect(await (await fetch(s.url)).text()).toBe('hi')
  for (const p of ['.env', '..%2fprivate.txt', '%2e%2e/private.txt', '..%5cprivate.txt', 'missing.js']) expect((await fetch(s.url + p)).status, p).toBe(404)
  s.close(); rmSync(dir, { recursive: true, force: true })
})
test('a watched page reports errors, and the report address is closed otherwise', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cubix-')); writeFileSync(join(dir, 'index.html'), '<!doctype html><html><head><title>x</title></head><body>hi</body></html>')
  const post = (u: string, b: unknown): Promise<number> => fetch(`${u}.cubix`, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.status)
  const s = await serve(dir, true); expect(await (await fetch(s.url)).text()).toMatch(/<head><script>.*<\/script><title>x/s); expect(s.seen()).toBeNull()
  await post(s.url, ['error', 'boom']); await post(s.url, ['error', 'boom']); await post(s.url, ['seen', '0']); expect(s.errors).toEqual(['boom']); expect(s.seen()).toBe(0); s.close()
  const quiet = await serve(dir); expect(await post(quiet.url, ['error', 'x'])).toBe(404); expect(quiet.errors).toEqual([]); quiet.close(); rmSync(dir, { recursive: true, force: true })
})
