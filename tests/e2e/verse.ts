/** The Verse check with Epic's compiler, through the interface. Needs UEFN on this computer. Usage: node tests/e2e/verse.ts <out dir> */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { VERSE_EXAMPLE } from '../../src/main/studio/index.ts'
import { compileVerse } from '../../src/main/studio/verse-compiler.ts'
import { findSet } from '../../src/main/studio/verse.ts'
import { check, launch } from './app.ts'
const [out = ''] = process.argv.slice(2), work = join(out, 'Island'), file = join(work, 'Content', 'a.verse')
rmSync(out, { recursive: true, force: true }); mkdirSync(join(work, 'Content'), { recursive: true }); writeFileSync(join(work, 'Island.uefnproject'), '{"title":"Island"}')
const code = (event: string): string => `using { /Fortnite.com/Devices }\nusing { /Verse.org/Simulation }\na_device := class(creative_device):\n    @editable\n    Button : button_device = button_device{}\n    OnBegin<override>()<suspends> : void =\n        Button.${event}.Subscribe(OnPressed)\n    OnPressed(Agent : agent) : void =\n        Print("x")\n`
writeFileSync(file, code('PressedEvent'))
process.env['CUBIX_LANG'] = 'en'
const { app, page, call } = await launch(join(out, 'profile'), 'E:/CubixData'); page.setDefaultTimeout(15_000)
try {
  await call('projects.save', { name: 'Island', instructions: '', folder: work }); await page.reload()
  await page.locator('aside button', { has: page.locator('.lucide-gamepad-2') }).first().click(); await page.getByRole('tab', { name: 'Code analysis and reviews' }).or(page.getByRole('button', { name: 'Code analysis and reviews' })).first().click()
  if (!(await page.locator('.verse-check').isVisible())) await page.locator('.games-body select').first().selectOption({ label: 'Island' })
  const run = async (): Promise<string> => { await page.getByRole('button', { name: 'Check Verse code' }).click(); await page.waitForSelector('.verse-check [role=status]'); await page.getByRole('button', { name: 'Check Verse code' }).waitFor(); return page.locator('.verse-check').innerText() }
  const bad = await run(); check(/Errors found: 1/.test(bad) && /a\.verse:7/.test(bad) && /PressedEvent/.test(bad), 'an invented member is reported with its line'); await page.screenshot({ path: join(out, 'verse.png') })
  writeFileSync(file, code('InteractedWithEvent')); const good = await run(); check(/No errors\. Verse files checked: 1/.test(good), 'correct code passes')
  const set = (await findSet(join(process.env['LOCALAPPDATA']!, 'UnrealEditorFortnite', 'Saved', 'VerseProject'), work))!, vsix = join(process.env['ProgramFiles']!, 'Epic Games', 'Fortnite', 'VSCode', 'Verse.vsix')
  writeFileSync(file, code('Nope')); const r = await compileVerse(vsix, { file: set.vproject!, same: false }, join(work, 'Content')); check(r?.length === 1 && !/@fortnite/.test(r[0]!.message), 'works from the UEFN package too, without the name of another project', r)
  writeFileSync(file, VERSE_EXAMPLE); check((await compileVerse(vsix, { file: set.vproject!, same: false }, join(work, 'Content')))?.length === 0, 'the example for the agents compiles')
  writeFileSync(file, `// wrong comment\n${code('InteractedWithEvent')}`); writeFileSync(join(work, 'Content', 'b.verse'), code('InteractedWithEvent').replace('a_device', 'b_device'))
  const two = await compileVerse(vsix, { file: set.vproject!, same: false }, join(work, 'Content')); check(!!two?.some((x) => x.file === 'a.verse' && x.line === 1), 'a syntax error is found in a project with several files', two)
} catch (e) { check(false, 'run', (e as Error).stack) } finally { await app.close() }
