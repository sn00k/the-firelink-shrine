import { planRetention } from './retention-plan.ts'

export type Entry = { id: string; size?: number | null; caption: string; state: 'ready' | 'pending' }
export type Snapshot = { entries: Entry[]; pins: string[]; evicted: string[] }
type IO = {
  read(): Promise<Snapshot | null>
  commit(snapshot: Snapshot): Promise<void>
  put(id: string, bytes: Uint8Array, mime: string, caption: string): Promise<void>
  remove(id: string): Promise<void>
}

// Bind one coordinator instance to the guild for all catalog mutations.
// The persistent snapshot is authoritative for ordering, pins and tombstones;
// blobs may lag during outages. An incomplete/ambiguous blob operation keeps
// its reservation and blocks additional mutations until reconciliation.
export class EmbersCoordinator {
  private queue = Promise.resolve<unknown>(undefined)
  private readonly io: IO
  constructor(io: IO) { this.io = io }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work)
    this.queue = next.catch(() => {})
    return next
  }

  private async writable() {
    const s = await this.io.read()
    if (!s || s.entries.some(e => e.state !== 'ready')) throw new Error('Embers catalog needs reconciliation.')
    return s
  }

  setPins(ids: string[]) {
    return this.serial(async () => {
      const current = await this.writable()
      const valid = new Set(current.entries.map(e => e.id))
      await this.io.commit({ ...current, pins: [...new Set(ids.filter(id => valid.has(id)))].slice(0, 6) })
    })
  }

  put(id: string, bytes: Uint8Array, mime: string, caption: string, max?: number) {
    return this.serial(async () => {
      const s = await this.writable()
      if (s.entries.some(e => e.id === id) || s.evicted.includes(id)) return false
      const plan = planRetention(s.entries, new Set(s.pins), bytes.byteLength, max)
      if (!plan.fits) throw new Error('Embers does not have enough room without removing pinned images.')
      const victims = new Set(plan.evict)
      // Persist tombstones and a pending write before touching blobs. Keep the
      // logical catalog intact until the validated image has been saved.
      const pending: Entry = { id, size: bytes.byteLength, caption, state: 'pending' }
      const reserved: Snapshot = { ...s, entries: [...s.entries, pending], evicted: [...s.evicted, ...victims] }
      await this.io.commit(reserved)
      await this.io.put(id, bytes, mime, caption)
      for (const victim of victims) await this.io.remove(victim)
      await this.io.commit({ ...reserved, entries: [...s.entries.filter(e => !victims.has(e.id)), { ...pending, state: 'ready' }] })
      return true
    })
  }

  remove(id: string) {
    return this.serial(async () => {
      const s = await this.writable()
      const current = s.entries.find(e => e.id === id)
      if (!current) return
      // An uncertain delete pauses writes but does not permit automatic retry.
      await this.io.commit({ ...s, entries: s.entries.map(e => e.id === id ? { ...e, state: 'pending' } : e) })
      await this.io.remove(id)
      await this.io.commit({ ...s, entries: s.entries.filter(e => e.id !== id), pins: s.pins.filter(i => i !== id) })
    })
  }

  list(before?: string) {
    return this.serial(async () => {
      const s = await this.io.read()
      if (!s) return null
      const pins = new Set(s.pins)
      const rows = s.entries.filter(e => e.state === 'ready')
      const recent = rows.filter(e => !pins.has(e.id) && (!before || e.id < before))
        .sort((a,b) => b.id.localeCompare(a.id))
      const page = recent.slice(0, 24)
      const pinned = before ? [] : s.pins.flatMap(id => {
        const match = rows.find(e => e.id === id)
        return match ? [{ ...match, pinned: true }] : []
      })
      return { rows: [...pinned, ...page], nextCursor: recent.length > page.length ? page.at(-1)?.id : null }
    })
  }
}
