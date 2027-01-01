import { tr } from '../../shared/i18n.ts'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { McpServerConfig, McpServerState, ToolPolicy } from '../../shared/types.ts'

export interface McpTool { fullName: string; server: string; serverId: string; tool: string; description: string; schema: object; policy: ToolPolicy; config: McpServerConfig; external: boolean; destructive: boolean }
interface Conn { state: McpServerState; client: Client | null; schemas: Map<string, object> }

export const isLoopback = (u = ''): boolean => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(u)
const slug = (s: string): string => s.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 24)

/** Reads the common JSON notation {"mcpServers": {...}}. */
export function parseMcpJson(json: string): Omit<McpServerConfig, 'id'>[] {
  const raw = JSON.parse(json) as Record<string, unknown>
  const map = (raw['mcpServers'] ?? raw['servers'] ?? raw) as Record<string, Record<string, unknown>>
  const strings = (v: unknown): Record<string, string> => Object.fromEntries(Object.entries((v ?? {}) as object).map(([k, x]) => [k, String(x)]))
  return Object.entries(map).map(([name, s]) => {
    if (typeof s !== 'object' || s === null) throw new Error(tr('The entry "{name}" is invalid.', { name }))
    const base = { name, enabled: true, policies: {} }
    if (typeof s['url'] === 'string') return { ...base, transport: 'http' as const, url: s['url'], headers: strings(s['headers']) }
    if (typeof s['command'] === 'string') return { ...base, transport: 'stdio' as const, command: s['command'], args: Array.isArray(s['args']) ? s['args'].map(String) : [], env: strings(s['env']), ...(typeof s['cwd'] === 'string' ? { cwd: s['cwd'] } : {}) }
    throw new Error(tr('"{name}" needs either "command" or "url".', { name }))
  })
}

export class McpHub {
  private readonly conns = new Map<string, Conn>()
  private readonly changed: () => void
  constructor(changed: () => void = () => {}) { this.changed = changed }

  states(): McpServerState[] { return [...this.conns.values()].map((c) => c.state) }

  register(config: McpServerConfig): void {
    const old = this.conns.get(config.id)
    if (old) old.state = { ...old.state, config }
    else this.conns.set(config.id, { state: { config, status: 'off', tools: [], resources: [] }, client: null, schemas: new Map() })
    this.changed()
  }

  async connect(id: string): Promise<void> {
    const c = this.conns.get(id)
    if (!c) throw new Error(tr('Unknown MCP server'))
    await this.disconnect(id)
    const set = (p: Partial<McpServerState>): void => { c.state = { ...c.state, ...p }; this.changed() }
    set({ status: 'connecting', error: '' })
    let stderr = ''
    try {
      const cfg = c.state.config
      const open = async (legacy: boolean): Promise<Client> => {
        const client = new Client({ name: 'Cubix', version: '0.1.0' })
        if (cfg.transport === 'stdio') {
          if (!cfg.command) throw new Error(tr('No command was given.'))
          const t = new StdioClientTransport({ command: cfg.command, args: cfg.args ?? [], env: { ...getDefaultEnvironment(), ...cfg.env }, ...(cfg.cwd ? { cwd: cfg.cwd } : {}), stderr: 'pipe' })
          t.stderr?.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-1500) })
          await client.connect(t, { timeout: 60_000 })
        } else {
          const url = new URL(cfg.url ?? '')
          if (!/^https?:$/.test(url.protocol)) throw new Error(tr('The address must start with http:// or https://.'))
          const requestInit = { headers: cfg.headers ?? {} }
          await client.connect((legacy ? new SSEClientTransport(url, { requestInit }) : new StreamableHTTPClientTransport(url, { requestInit })) as Parameters<Client['connect']>[0], { timeout: 30_000 })
        }
        return client
      }
      let client: Client
      try { client = await open(false) } catch (e) {
        const code = (e as { code?: number }).code
        if (cfg.transport !== 'http' || !(code === 404 || code === 405 || code === 400)) throw e
        client = await open(true) // older servers only speak SSE
      }
      c.client = client
      client.onclose = () => { if (c.client === client) { c.client = null; set({ status: 'error', error: tr('The connection was closed.'), tools: [], resources: [] }) } }
      await this.refresh(c)
      const { ToolListChangedNotificationSchema } = await import('@modelcontextprotocol/sdk/types.js')
      client.setNotificationHandler(ToolListChangedNotificationSchema, async () => { await this.refresh(c).catch(() => {}); this.changed() })
      set({ status: 'connected', serverName: client.getServerVersion()?.name ?? '' })
    } catch (e) {
      const cl = c.client; c.client = null
      await cl?.close().catch(() => {})
      const m = (e as NodeJS.ErrnoException).code === 'ENOENT' ? tr('The program "{name}" was not found.', { name: c.state.config.command ?? '' }) : (e as Error).message
      set({ status: 'error', error: [m, stderr.trim()].filter(Boolean).join('\n'), tools: [], resources: [] })
    }
  }

  private async refresh(c: Conn): Promise<void> {
    const cl = c.client
    if (!cl) return
    const caps = cl.getServerCapabilities()
    c.schemas.clear()
    const tools: McpServerState['tools'] = []
    if (caps?.tools) {
      let cursor: string | undefined
      do {
        const r = await cl.listTools(cursor ? { cursor } : {})
        for (const t of r.tools) { c.schemas.set(t.name, t.inputSchema); tools.push({ name: t.name, description: t.description ?? '', readOnly: t.annotations?.readOnlyHint === true, destructive: t.annotations?.destructiveHint === true }) }
        cursor = r.nextCursor
      } while (cursor && tools.length < 500)
    }
    const resources = caps?.resources ? (await cl.listResources().catch(() => ({ resources: [] }))).resources.map((r) => ({ uri: r.uri, name: r.name, description: r.description ?? '' })) : []
    c.state = { ...c.state, tools, resources }
  }

  async disconnect(id: string): Promise<void> {
    const c = this.conns.get(id)
    if (!c) return
    const cl = c.client; c.client = null
    await cl?.close().catch(() => {})
    c.state = { ...c.state, status: 'off', tools: [], resources: [] }
    this.changed()
  }
  async remove(id: string): Promise<void> { await this.disconnect(id); this.conns.delete(id); this.changed() }
  async closeAll(): Promise<void> { await Promise.all([...this.conns.keys()].map((id) => this.disconnect(id))) }

  /** Tools of all connected servers; blocked ones are never shown to the model. */
  tools(): McpTool[] {
    const out: McpTool[] = [], used = new Set<string>()
    for (const { state, schemas } of this.conns.values()) {
      if (state.status !== 'connected') continue
      for (const t of state.tools) {
        const policy = state.config.policies[t.name] ?? 'ask'
        if (policy === 'deny') continue
        const base = `mcp_${slug(state.config.name)}_${t.name.replace(/[^a-zA-Z0-9_-]+/g, '_')}`.slice(0, 60)
        let fullName = base
        for (let i = 2; used.has(fullName); i++) fullName = `${base}_${i}`
        used.add(fullName)
        out.push({ fullName, server: state.config.name, serverId: state.config.id, tool: t.name, description: t.description, schema: schemas.get(t.name) ?? { type: 'object', properties: {} }, policy, config: state.config, external: state.config.transport === 'http' && !isLoopback(state.config.url), destructive: t.destructive })
      }
    }
    return out
  }

  async call(serverId: string, tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<{ text: string; isError: boolean; images: { data: string; mime: string }[] }> {
    const cl = this.conns.get(serverId)?.client
    if (!cl) throw new Error(tr('The MCP server is not connected.'))
    const r = await cl.callTool({ name: tool, arguments: args }, undefined, { signal, timeout: 600_000, resetTimeoutOnProgress: true })
    const content = r.content as { type: string; data?: string; mimeType?: string }[] | undefined
    const images = (content ?? []).flatMap((p) => (p.type === 'image' && p.data ? [{ data: p.data, mime: p.mimeType ?? 'image/png' }] : []))
    const parts = (r.content as { type: string; text?: string; resource?: { uri: string; text?: string } }[] | undefined ?? []).map((p) => p.type === 'text' ? p.text ?? '' : p.type === 'resource' ? p.resource?.text ?? `[Resource ${p.resource?.uri}]` : p.type === 'image' ? '[picture]' : `[${p.type}]`)
    if (!parts.length && r.structuredContent) parts.push(JSON.stringify(r.structuredContent))
    return { text: parts.join('\n') || '(no result)', isError: r.isError === true, images }
  }
  async readResource(serverId: string, uri: string): Promise<string> {
    const cl = this.conns.get(serverId)?.client
    if (!cl) throw new Error(tr('The MCP server is not connected.'))
    return (await cl.readResource({ uri })).contents.map((c) => ('text' in c ? String(c.text) : `[Binary data ${c.mimeType ?? ''}]`)).join('\n')
  }
}
