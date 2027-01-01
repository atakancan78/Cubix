import { tr } from '../../shared/i18n.ts'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { BrowserLog, SitePolicy } from '../../shared/browser.ts'
import { DEFAULT_SETTINGS, type Chat, type ChatMode, type DocumentInfo, type McpServerConfig, type MediaItem, type MediaKind, type Memory, type Message, type Project, type Settings } from '../../shared/types.ts'

const MIGRATIONS = [`
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT '', folder TEXT, created_at INTEGER NOT NULL);
CREATE TABLE chats(id TEXT PRIMARY KEY, title TEXT NOT NULL, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL, mode TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '', summary_seq INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE messages(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  role TEXT NOT NULL, content TEXT NOT NULL, extra TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE INDEX messages_chat ON messages(chat_id, seq);
CREATE VIRTUAL TABLE messages_fts USING fts5(content, content='messages', content_rowid='seq', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER messages_ai AFTER INSERT ON messages BEGIN INSERT INTO messages_fts(rowid, content) VALUES(new.seq, new.content); END;
CREATE TRIGGER messages_ad AFTER DELETE ON messages BEGIN INSERT INTO messages_fts(messages_fts, rowid, content) VALUES('delete', old.seq, old.content); END;
CREATE TRIGGER messages_au AFTER UPDATE OF content ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES('delete', old.seq, old.content);
  INSERT INTO messages_fts(rowid, content) VALUES(new.seq, new.content); END;
CREATE TABLE documents(id TEXT PRIMARY KEY, name TEXT NOT NULL, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  chat_id TEXT REFERENCES chats(id) ON DELETE CASCADE, chars INTEGER NOT NULL, parts INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE chunks(rowid INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, part INTEGER NOT NULL, text TEXT NOT NULL);
CREATE INDEX chunks_doc ON chunks(document_id, part);
CREATE VIRTUAL TABLE chunks_fts USING fts5(text, content='chunks', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN INSERT INTO chunks_fts(rowid, text) VALUES(new.rowid, new.text); END;
CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES('delete', old.rowid, old.text); END;
CREATE TABLE memories(id TEXT PRIMARY KEY, text TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE media(id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, prompt TEXT NOT NULL, params TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE mcp_servers(id TEXT PRIMARY KEY, config TEXT NOT NULL, secrets TEXT);
`, 'ALTER TABLE chats ADD COLUMN agent TEXT', `
CREATE TABLE browser_sites(origin TEXT PRIMARY KEY, policy TEXT NOT NULL);
CREATE TABLE browser_log(id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, at INTEGER NOT NULL, site TEXT NOT NULL, action TEXT NOT NULL, ok INTEGER NOT NULL);
CREATE TABLE secrets(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`]

type Row = Record<string, string | number | null>
/** Turns free input into a safe FTS5 query. */
export function ftsQuery(input: string, join: 'AND' | 'OR' = 'AND'): string {
  const words = input.match(/[\p{L}\p{N}_]+/gu) ?? []
  return words.slice(0, 24).map((w) => `"${w}"*`).join(` ${join} `)
}

const chatOf = (r: Row): Chat => ({
  id: r['id'] as string, title: r['title'] as string, projectId: r['project_id'] as string | null, mode: r['mode'] as ChatMode, agent: r['agent'] as string | null,
  createdAt: r['created_at'] as number, updatedAt: r['updated_at'] as number, ...(r['snippet'] ? { snippet: r['snippet'] as string } : {})
})
const docOf = (r: Row): DocumentInfo => ({ id: r['id'] as string, name: r['name'] as string, chars: r['chars'] as number, parts: r['parts'] as number, projectId: r['project_id'] as string | null, createdAt: r['created_at'] as number })

export interface StoredMessage extends Message { seq: number }

export class Database {
  private readonly db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL; PRAGMA secure_delete=ON;')
    const v = (this.db.prepare('PRAGMA user_version').get() as Row)['user_version'] as number
    if (v > MIGRATIONS.length) throw new Error(tr('The database was created by a newer version of Cubix.'))
    for (let i = v; i < MIGRATIONS.length; i++) this.tx(() => { this.db.exec(MIGRATIONS[i]!); this.db.exec(`PRAGMA user_version=${i + 1}`) })
  }
  close(): void { this.db.close() }
  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN')
    try { const r = fn(); this.db.exec('COMMIT'); return r } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }
  private all(sql: string, ...p: (string | number | null)[]): Row[] { return this.db.prepare(sql).all(...p) as Row[] }
  private get(sql: string, ...p: (string | number | null)[]): Row | undefined { return this.db.prepare(sql).get(...p) as Row | undefined }
  private run(sql: string, ...p: (string | number | null)[]): void { this.db.prepare(sql).run(...p) }

  settings(): Settings {
    const s: Record<string, unknown> = { ...DEFAULT_SETTINGS }
    for (const r of this.all('SELECT key, value FROM settings')) if ((r['key'] as string) in s) s[r['key'] as string] = JSON.parse(r['value'] as string)
    return s as unknown as Settings
  }
  saveSettings(patch: Partial<Settings>): Settings {
    for (const [k, v] of Object.entries(patch)) {
      if (!(k in DEFAULT_SETTINGS) || typeof v !== typeof DEFAULT_SETTINGS[k as keyof Settings]) throw new Error(`Invalid setting: ${k}`)
      this.run('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v))
    }
    return this.settings()
  }

  projects(): Project[] {
    return this.all('SELECT * FROM projects ORDER BY name COLLATE NOCASE').map((r) => ({ id: r['id'] as string, name: r['name'] as string, instructions: r['instructions'] as string, folder: r['folder'] as string | null, createdAt: r['created_at'] as number }))
  }
  project(id: string | null): Project | undefined { return id ? this.projects().find((p) => p.id === id) : undefined }
  saveProject(p: { id?: string; name: string; instructions: string; folder: string | null }): Project {
    const id = p.id ?? randomUUID()
    this.run(`INSERT INTO projects VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, instructions=excluded.instructions, folder=excluded.folder`, id, p.name, p.instructions, p.folder, Date.now())
    return this.project(id)!
  }
  deleteProject(id: string): void { this.run('DELETE FROM projects WHERE id=?', id) }

  chats(query = '', projectId?: string): Chat[] {
    const q = ftsQuery(query)
    const scope = projectId ? 'AND c.project_id = ?' : ''
    const extra = projectId ? [projectId] : []
    if (!q) return this.all(`SELECT c.* FROM chats c WHERE 1 ${scope} ORDER BY updated_at DESC LIMIT 500`, ...extra).map(chatOf)
    return this.all(`SELECT c.*, (SELECT snippet(messages_fts, 0, '', '', '…', 14) FROM messages_fts JOIN messages m ON m.seq = messages_fts.rowid
        WHERE messages_fts MATCH ? AND m.chat_id = c.id LIMIT 1) AS snippet
      FROM chats c WHERE (c.title LIKE ? OR c.id IN (SELECT m.chat_id FROM messages_fts JOIN messages m ON m.seq = messages_fts.rowid WHERE messages_fts MATCH ?)) ${scope}
      ORDER BY updated_at DESC LIMIT 100`, q, `%${query.trim()}%`, q, ...extra).map(chatOf)
  }
  chat(id: string): Chat | undefined { const r = this.get('SELECT * FROM chats WHERE id=?', id); return r && chatOf(r) }
  createChat(mode: ChatMode, projectId: string | null, agent: string | null = null): Chat {
    const id = randomUUID(), now = Date.now()
    this.run('INSERT INTO chats(id,title,project_id,mode,created_at,updated_at,agent) VALUES(?,?,?,?,?,?,?)', id, tr('New chat'), projectId, mode, now, now, agent)
    return this.chat(id)!
  }
  updateChat(id: string, p: { title?: string; projectId?: string | null; mode?: ChatMode }): void {
    if (p.title !== undefined) this.run('UPDATE chats SET title=? WHERE id=?', p.title, id)
    if (p.projectId !== undefined) this.run('UPDATE chats SET project_id=? WHERE id=?', p.projectId, id)
    if (p.mode !== undefined) this.run('UPDATE chats SET mode=? WHERE id=?', p.mode, id)
  }
  deleteChat(id: string): void { this.run('DELETE FROM chats WHERE id=?', id) }
  summary(chatId: string): { text: string; seq: number } {
    const r = this.get('SELECT summary, summary_seq FROM chats WHERE id=?', chatId)
    return { text: (r?.['summary'] as string) ?? '', seq: (r?.['summary_seq'] as number) ?? 0 }
  }
  setSummary(chatId: string, text: string, seq: number): void { this.run('UPDATE chats SET summary=?, summary_seq=? WHERE id=?', text, seq, chatId) }

  messages(chatId: string): StoredMessage[] {
    return this.all('SELECT * FROM messages WHERE chat_id=? ORDER BY seq', chatId).map((r) => ({
      ...(JSON.parse(r['extra'] as string) as Partial<Message>), seq: r['seq'] as number, id: r['id'] as string, chatId, role: r['role'] as Message['role'], content: r['content'] as string, createdAt: r['created_at'] as number
    }))
  }
  saveMessage(m: Message): void {
    const { id, chatId, role, content, createdAt, ...extra } = m
    delete (extra as { seq?: number }).seq
    this.run('INSERT INTO messages(id,chat_id,role,content,extra,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET content=excluded.content, extra=excluded.extra', id, chatId, role, content, JSON.stringify(extra), createdAt)
    this.run('UPDATE chats SET updated_at=? WHERE id=?', Date.now(), chatId)
  }
  /** Removes a message and everything after it (edit, regenerate). */
  truncateFrom(chatId: string, messageId: string): void {
    const r = this.get('SELECT seq FROM messages WHERE id=? AND chat_id=?', messageId, chatId)
    if (!r) return
    this.run('DELETE FROM messages WHERE chat_id=? AND seq>=?', chatId, r['seq']!)
    if (this.summary(chatId).seq >= (r['seq'] as number)) this.setSummary(chatId, '', 0)
  }

  addDocument(name: string, parts: string[], scope: { projectId?: string; chatId?: string }): DocumentInfo {
    const id = randomUUID()
    this.tx(() => {
      this.run('INSERT INTO documents VALUES(?,?,?,?,?,?,?)', id, name, scope.projectId ?? null, scope.chatId ?? null, parts.reduce((n, p) => n + p.length, 0), parts.length, Date.now())
      const ins = this.db.prepare('INSERT INTO chunks(document_id, part, text) VALUES(?,?,?)')
      parts.forEach((t, i) => ins.run(id, i + 1, t))
    })
    return docOf(this.get('SELECT * FROM documents WHERE id=?', id)!)
  }
  projectDocuments(projectId: string): DocumentInfo[] { return this.all('SELECT * FROM documents WHERE project_id=? ORDER BY name', projectId).map(docOf) }
  /** All documents visible in a chat (its attachments and project knowledge). */
  visibleDocuments(chatId: string): DocumentInfo[] {
    return this.all('SELECT d.* FROM documents d WHERE d.chat_id=?1 OR d.project_id=(SELECT project_id FROM chats WHERE id=?1) ORDER BY created_at', chatId).map(docOf)
  }
  deleteDocument(id: string): void { this.run('DELETE FROM documents WHERE id=?', id) }
  documentPart(id: string, part: number): string | undefined { return this.get('SELECT text FROM chunks WHERE document_id=? AND part=?', id, part)?.['text'] as string | undefined }
  documentText(id: string): string { return this.all('SELECT text FROM chunks WHERE document_id=? ORDER BY part', id).map((r) => r['text']).join('\n') }
  searchDocuments(ids: string[], query: string, limit = 8): { documentId: string; name: string; part: number; text: string }[] {
    const q = ftsQuery(query, 'OR')
    if (!q || !ids.length) return []
    return this.all(`SELECT c.document_id, d.name, c.part, c.text FROM chunks_fts JOIN chunks c ON c.rowid=chunks_fts.rowid JOIN documents d ON d.id=c.document_id
      WHERE chunks_fts MATCH ? AND c.document_id IN (${ids.map(() => '?').join(',')}) ORDER BY bm25(chunks_fts) LIMIT ?`, q, ...ids, limit)
      .map((r) => ({ documentId: r['document_id'] as string, name: r['name'] as string, part: r['part'] as number, text: r['text'] as string }))
  }

  memories(): Memory[] { return this.all('SELECT * FROM memories ORDER BY created_at').map((r) => ({ id: r['id'] as string, text: r['text'] as string, createdAt: r['created_at'] as number })) }
  addMemory(text: string): Memory { const m = { id: randomUUID(), text, createdAt: Date.now() }; this.run('INSERT INTO memories VALUES(?,?,?)', m.id, m.text, m.createdAt); return m }
  deleteMemory(id: string): void { this.run('DELETE FROM memories WHERE id=?', id) }

  media(kind?: MediaKind): MediaItem[] {
    return this.all(`SELECT * FROM media ${kind ? 'WHERE kind=?' : ''} ORDER BY created_at DESC`, ...(kind ? [kind] : [])).map((r) => ({ id: r['id'] as string, kind: r['kind'] as MediaKind, name: r['name'] as string, prompt: r['prompt'] as string, params: JSON.parse(r['params'] as string) as Record<string, unknown>, createdAt: r['created_at'] as number }))
  }
  mediaItem(id: string): MediaItem | undefined { return this.media().find((m) => m.id === id) }
  addMedia(m: MediaItem): void { this.run('INSERT INTO media VALUES(?,?,?,?,?,?)', m.id, m.kind, m.name, m.prompt, JSON.stringify(m.params), m.createdAt) }
  deleteMedia(id: string): void { this.run('DELETE FROM media WHERE id=?', id) }

  mcpServers(): { config: McpServerConfig; secrets: string | null }[] { return this.all('SELECT * FROM mcp_servers').map((r) => ({ config: JSON.parse(r['config'] as string) as McpServerConfig, secrets: r['secrets'] as string | null })) }
  saveMcpServer(config: McpServerConfig, secrets: string | null): void { this.run('INSERT INTO mcp_servers VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config, secrets=excluded.secrets', config.id, JSON.stringify(config), secrets) }
  deleteMcpServer(id: string): void { this.run('DELETE FROM mcp_servers WHERE id=?', id) }

  browserSites(): { origin: string; policy: SitePolicy }[] { return this.all('SELECT * FROM browser_sites ORDER BY origin').map((r) => ({ origin: r['origin'] as string, policy: r['policy'] as SitePolicy })) }
  setBrowserSite(origin: string, policy: SitePolicy | null): void { if (policy) this.run('INSERT INTO browser_sites VALUES(?,?) ON CONFLICT(origin) DO UPDATE SET policy=excluded.policy', origin, policy); else this.run('DELETE FROM browser_sites WHERE origin=?', origin) }
  browserLog(): BrowserLog[] { return this.all('SELECT l.*, c.title FROM browser_log l LEFT JOIN chats c ON c.id=l.chat_id ORDER BY l.id DESC LIMIT 300').map((r) => ({ id: r['id'] as number, chatId: r['chat_id'] as string, chat: (r['title'] as string | null) ?? '', at: r['at'] as number, site: r['site'] as string, action: r['action'] as string, ok: r['ok'] === 1 })) }
  addBrowserLog(chatId: string, site: string, action: string, ok: boolean): void { this.run('INSERT INTO browser_log(chat_id, at, site, action, ok) VALUES(?,?,?,?,?)', chatId, Date.now(), site, action, ok ? 1 : 0); this.run('DELETE FROM browser_log WHERE id <= (SELECT MAX(id) FROM browser_log) - 2000') }
  clearBrowserLog(): void { this.run('DELETE FROM browser_log') }
  /** Values are already encrypted by Windows when they arrive here. */
  secret(key: string): string | null { return (this.get('SELECT value FROM secrets WHERE key=?', key)?.['value'] as string | undefined) ?? null }
  setSecret(key: string, value: string): void { this.run('INSERT INTO secrets VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value) }

  /** Deletes chats, projects, documents and memory; settings stay. */
  wipeContent(): void {
    this.tx(() => { for (const t of ['chats', 'projects', 'documents', 'memories', 'media', 'browser_log', 'secrets']) this.db.exec(`DELETE FROM ${t}`) })
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM')
  }
}
