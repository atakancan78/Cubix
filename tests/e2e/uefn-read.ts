/** Read-only check against the real UEFN editor: every question of Cubix is declined, so nothing can change. The project of the chat is deliberately not the open one. Usage: node tests/e2e/uefn-read.ts <out dir> <data dir> */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, launch } from './app.ts'
const [out = '', data = ''] = process.argv.slice(2), work = join(out, 'OtherIsland')
rmSync(out, { recursive: true, force: true }); mkdirSync(join(work, 'Content'), { recursive: true }); writeFileSync(join(work, 'OtherIsland.uefnproject'), '{"title":"OtherIsland"}')
const { app, page, call } = await launch(join(out, 'profile'), data), t0 = Date.now(), asked: string[] = []
try {
  const p = await call('projects.save', { name: 'OtherIsland', instructions: '', folder: work })
  await call('studio.connectUefn')
  const s = (await call('mcp.list')).find((x) => x.config.name === 'UEFN'); check(s?.status === 'connected' && s.tools.some((t) => t.name === 'call_tool'), 'connected to the real editor', s?.tools.map((t) => t.name).join(', '))
  const run = async (text: string): Promise<{ answer: string; calls: string[]; results: { content: string; bad: boolean }[] }> => {
    const c = await call('chats.create', 'agent', p.id, 'studio'); await call('chat.send', c.id, text, [], 'low')
    for (;;) { await page.waitForTimeout(400); const i = await call('app.info'); for (const a of i.approvals) { asked.push(a.title); await call('chat.approve', a.id, 'deny') } if (!i.running.includes(c.id)) break; if (Date.now() - t0 > 6 * 60_000) { await call('chat.stop', c.id); check(false, 'time limit'); break } }
    const m = await call('chats.messages', c.id); return { answer: m.at(-1)?.content ?? '', calls: m.flatMap((x) => x.toolCalls ?? []).map((x) => `${x.name} ${x.arguments.slice(0, 160)}`), results: m.filter((x) => x.role === 'tool').map((x) => ({ content: x.content, bad: !!x.isError })) }
  }
  const a = await run('Finde über die UEFN-Verbindung heraus, welches Projekt gerade im Editor geöffnet ist und welche Verse-Dateien es hat. Nur lesen, nichts ändern.')
  console.log(a.calls.join('\n')); check(a.results.some((r) => /contentDirectory/.test(r.content)), 'Qwen4 reads from the real editor'); console.log('ANSWER', a.answer.slice(0, 900))
  const b = await run('Erstelle über das UEFN-MCP-Werkzeug SolarisEditor.VerseSourceEditorSubsystem.CreateDirectory in diesem Projekt den Verse-Ordner "CubixProbe". Verwende nur dieses Werkzeug.')
  console.log(b.calls.join('\n')); check(b.results.some((r) => r.bad && /another project open/.test(r.content)), 'a change in the wrong project is refused'); console.log('ANSWER', b.answer.slice(0, 700))
  console.log('questions, all declined:', asked.join(' | ') || 'none')
} catch (e) { check(false, 'run', (e as Error).stack) } finally { await app.close() }
