import { EmbersCoordinator, type Entry, type Snapshot } from './retention-coordinator.ts'
import type { WorkerEnv } from './types.ts'

type SQL = { exec<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, ...args: unknown[]): { toArray(): T[] } }
type State = { storage: { sql: SQL; transactionSync<T>(cb: () => T): T } }
const ID = /^\d{13}-\d{17,20}$/
const PUBLISHED = 'published/'
const upper = 9_999_999_999_999
const swap = (id: string) => String(upper - Number(id.slice(0, 13))).padStart(13, '0') + id.slice(13)
const key = (id: string) => PUBLISHED + swap(id)
const json = (body: unknown, status = 200) => Response.json(body, { status })

export class EmbersRetention {
  private env: WorkerEnv
  private state: State
  private operations
  constructor(state: State, env: WorkerEnv) {
    this.state = state
    this.env = env
    const sql = state.storage.sql
    sql.exec('CREATE TABLE IF NOT EXISTS image (id TEXT PRIMARY KEY, size INTEGER, caption TEXT, state TEXT)')
    sql.exec('CREATE INDEX IF NOT EXISTS image_state ON image(state)')
    sql.exec('CREATE TABLE IF NOT EXISTS pin (id TEXT PRIMARY KEY, position INTEGER)')
    sql.exec('CREATE TABLE IF NOT EXISTS evicted (id TEXT PRIMARY KEY)')
    sql.exec('CREATE TABLE IF NOT EXISTS initialized (flag INTEGER PRIMARY KEY)')
    this.operations = new EmbersCoordinator({
      read: async () => this.snapshot(),
      commit: async s => this.commit(s),
      put: async (id, bytes, mime, caption) => {
        if (!this.env.EMBERS_KV || !['image/png', 'image/jpeg', 'image/webp'].includes(mime)) throw new Error('Invalid image storage.')
        await this.env.EMBERS_KV.put(key(id), new Uint8Array(bytes), {
          metadata: { mime: mime as 'image/png' | 'image/jpeg' | 'image/webp', caption, size: bytes.byteLength },
        })
      },
      remove: async id => { if (!this.env.EMBERS_KV) throw new Error('Missing image storage.'); await this.env.EMBERS_KV.delete(key(id)) },
    })
  }
  private snapshot(): Snapshot | null {
    const sql = this.state.storage.sql
    if (!sql.exec('SELECT flag FROM initialized WHERE flag = 1').toArray().length) return null
    return {
      entries: sql.exec<Entry>('SELECT id, size, caption, state FROM image').toArray(),
      pins: sql.exec<{id: string}>('SELECT id FROM pin ORDER BY position').toArray().map(r => r.id),
      evicted: sql.exec<{id: string}>('SELECT id FROM evicted').toArray().map(r => r.id),
    }
  }
  private commit(s: Snapshot) {
    this.state.storage.transactionSync(() => {
      const sql = this.state.storage.sql
      const old = this.snapshot()
      const entries = new Map((old?.entries ?? []).map(e => [e.id, e]))
      const keep = new Set(s.entries.map(e => e.id))
      for (const id of entries.keys()) if (!keep.has(id)) sql.exec('DELETE FROM image WHERE id = ?', id)
      for (const e of s.entries) {
        const previous = entries.get(e.id)
        if (!previous || previous.state !== e.state) sql.exec('INSERT OR REPLACE INTO image VALUES (?, ?, ?, ?)', e.id, e.size ?? null, e.caption, e.state)
      }
      if (JSON.stringify(old?.pins) !== JSON.stringify(s.pins)) {
        sql.exec('DELETE FROM pin')
        s.pins.forEach((id, i) => sql.exec('INSERT INTO pin VALUES (?, ?)', id, i))
      }
      const evicted = new Set(old?.evicted)
      for (const id of s.evicted) if (!evicted.has(id)) sql.exec('INSERT INTO evicted VALUES (?)', id)
      if (!old) sql.exec('INSERT INTO initialized VALUES (1)')
    })
  }
  private async bootstrap(mode: string | undefined) {
    // Requires an operator to pause legacy writes, let KV converge, and set
    // mode=seed. Requests are not publicly routed to this control.
    if (mode !== 'seed') return json(false, 409)
    const kv = this.env.EMBERS_KV
    if (!kv) return json(false, 503)
    if (this.snapshot()) return json(true)
    const entries: Entry[] = []
    let cursor: string | undefined
    do {
      const page = await kv.list({ prefix: PUBLISHED, limit: 500, ...(cursor ? { cursor } : {}) })
      for (const row of page.keys) {
        const inverted = row.name.slice(PUBLISHED.length)
        if (!ID.test(inverted)) return json(false, 409)
        let size = row.metadata?.size
        if (size === undefined) {
          // Existing KV values predating size metadata are backfilled once.
          const legacy = await kv.getWithMetadata(row.name, 'arrayBuffer')
          size = legacy.value?.byteLength
        }
        if (size === undefined || !Number.isSafeInteger(size) || size < 1 || size > 2_000_000) return json(false, 409)
        entries.push({ id: swap(inverted), size, caption: row.metadata?.caption ?? '', state: 'ready' })
      }
      if (page.list_complete) break
      if (!page.cursor || page.cursor === cursor) return json(false, 409)
      cursor = page.cursor
    } while (true)
    const ids = new Set(entries.map(e => e.id))
    const pins: unknown = JSON.parse((await kv.get('settings/pinned-embers')) ?? '[]')
    if (!Array.isArray(pins) || pins.length > 6 || new Set(pins).size !== pins.length ||
        pins.some(p => typeof p !== 'string' || !ids.has(p)) || ids.size !== entries.length) return json(false, 409)
    if (!this.snapshot()) this.commit({ entries, pins, evicted: [] })
    return json(true)
  }
  async fetch(request: Request) {
    const url = new URL(request.url)
    // Only the Worker can reach the binding. Carry its current rollout mode
    // because this instance can briefly retain environment from an older version.
    const mode = request.headers.get('x-firelink-retention-mode') ?? this.env.EMBERS_RETENTION_MODE
    try {
      if (request.method === 'POST' && url.pathname === '/seed') return this.bootstrap(mode)
      const sql = this.state.storage.sql
      const initialized = () => sql.exec('SELECT flag FROM initialized WHERE flag = 1').toArray().length > 0
      if (request.method === 'GET' && url.pathname === '/catalog') {
        if (!initialized()) return json(null)
        const before = url.searchParams.get('before')
        if (before && !ID.test(before)) return json(false, 400)
        const fields = "SELECT id, size, caption, state FROM image WHERE state = 'ready' AND NOT EXISTS (SELECT 1 FROM pin WHERE pin.id = image.id)"
        const recent = before
          ? sql.exec<Entry>(fields + ' AND id < ? ORDER BY id DESC LIMIT 25', before).toArray()
          : sql.exec<Entry>(fields + ' ORDER BY id DESC LIMIT 25').toArray()
        const pins = before ? [] : sql.exec<Entry>(
          "SELECT image.id, image.size, image.caption, image.state FROM pin JOIN image ON image.id = pin.id WHERE image.state = 'ready' ORDER BY pin.position",
        ).toArray().map(e => ({ ...e, pinned: true }))
        return json({ rows: [...pins, ...recent.slice(0, 24)], nextCursor: recent.length > 24 ? recent[23]?.id : null })
      }
      if (request.method === 'GET' && url.pathname === '/pins') {
        return json(initialized() ? sql.exec<{id: string}>('SELECT id FROM pin ORDER BY position').toArray().map(r => r.id) : null)
      }
      const id = url.searchParams.get('id') ?? ''
      if (request.method === 'GET' && url.pathname === '/status' && ID.test(id)) {
        if (!initialized()) return json(null)
        return json({
          ready: sql.exec<{state: string}>('SELECT state FROM image WHERE id = ?', id).toArray()[0]?.state === 'ready',
          evicted: sql.exec('SELECT id FROM evicted WHERE id = ?', id).toArray().length > 0,
          paused: sql.exec("SELECT id FROM image WHERE state = 'pending' LIMIT 1").toArray().length > 0,
        })
      }
      if (mode !== 'active') return json(false, 409)
      if (request.method === 'POST' && url.pathname === '/pins') {
        const ids: unknown = await request.json()
        if (!Array.isArray(ids) || !ids.every(i => typeof i === 'string' && ID.test(i))) return json(false, 400)
        await this.operations.setPins(ids)
        return json(true)
      }
      if (!ID.test(id)) return json(false, 400)
      if (request.method === 'POST' && url.pathname === '/publish') {
        const bytes = new Uint8Array(await request.arrayBuffer())
        const mime = request.headers.get('content-type') ?? ''
        const caption = url.searchParams.get('caption')?.slice(0, 140) ?? ''
        const result = await this.operations.put(id, bytes, mime, caption)
        return json(result)
      }
      if (request.method === 'DELETE' && url.pathname === '/remove') {
        await this.operations.remove(id)
        return json(true)
      }
      return json(false, 404)
    } catch { return json(false, 503) }
  }
}
