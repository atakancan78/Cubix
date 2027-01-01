import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
const s = new McpServer({ name: 'testserver', version: '1.0.0' })
s.registerTool('add', { description: 'Addiert zwei Zahlen', inputSchema: { a: z.number(), b: z.number() }, annotations: { readOnlyHint: true } }, async ({ a, b }) => ({ content: [{ type: 'text', text: `${a + b}|${process.env.TEST_TOKEN ?? ''}` }] }))
s.registerTool('fail', { description: 'Schlägt fehl', inputSchema: {} }, async () => ({ isError: true, content: [{ type: 'text', text: 'kaputt' }] }))
s.registerResource('notiz', 'test://notiz', { description: 'Eine Notiz' }, async (u) => ({ contents: [{ uri: u.href, text: 'Hallo Ressource' }] }))
await s.connect(new StdioServerTransport())
