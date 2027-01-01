/** Stand-in for the MCP server of the UEFN editor: same four entry tools, no editor. Usage: node uefn-server.mjs <port> */
import { createServer } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'

const calls = []
const text = (t) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t) }] })
const make = () => {
  const s = new McpServer({ name: 'uefn-stand-in', version: '1.0.0' })
  s.registerTool('list_toolsets', { description: 'Lists toolsets', inputSchema: {} }, async () => text(['SceneTools', 'ActorTools']))
  s.registerTool('describe_toolsets', { description: 'Describes toolsets', inputSchema: { toolset_names: z.array(z.string()).optional() } }, async () => text('SceneTools: find_actors. ActorTools: set_label'))
  s.registerTool('describe_tools', { description: 'Describes tools', inputSchema: { tool_names: z.array(z.string()).optional() } }, async () => text('find_actors(name: string)'))
  s.registerTool('call_tool', { description: 'Calls an editor tool', inputSchema: { toolset_name: z.string().optional(), tool_name: z.string(), arguments: z.record(z.string(), z.unknown()).optional() } }, async (a) => { if (a.tool_name === 'GetProjectInfo') return text({ returnValue: { name: 'Open', contentDirectory: process.env.UEFN_CONTENT ?? '', bIsActive: !!process.env.UEFN_CONTENT } }); calls.push(a); return text({ ok: true, tool: a.tool_name, actors: ['Player Spawner 1', 'Player Spawner 2'] }) })
  return s
}
createServer(async (req, res) => {
  if (req.url === '/calls') { res.end(JSON.stringify(calls)); return }
  if (req.method !== 'POST') { res.writeHead(405).end(); return }
  const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined }), s = make()
  res.on('close', () => { void t.close(); void s.close() })
  await s.connect(t)
  await t.handleRequest(req, res)
}).listen(Number(process.argv[2] ?? 8000), '127.0.0.1', () => console.log('ready'))
