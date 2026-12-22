import { batchSize, project, retention } from './metrics.js'

// Bounded batches avoid both a file per event on the JSON backend and
// rewriting the entire history for each event on a database backend.
const maxBatches = 100

export class Journal {
  constructor(domain, warn) {
    this.domain = domain
    this.warn = warn
    this.table = domain.table('events')
    this.batches = new Map([...this.table.entries()].sort(([a], [b]) => Number(a) - Number(b)))
    this.tail = Number([...this.batches.keys()].at(-1) || 0)
    this.dirty = new Set()
    this.prune()
    this.cleanup = setInterval(() => this.prune(), 3600000).unref()
  }

  append(kind, event) {
    if (this.closed) return
    const item = project(kind, event)
    if (!item) return
    const last = this.batches.get(String(this.tail))
    const extend = last && last.length < batchSize
    const key = String(extend ? this.tail : ++this.tail)
    this.batches.set(key, extend ? [...last, item] : [item])
    this.dirty.add(key)
    if (this.batches.size > maxBatches) this.dropOldest()
    this.schedule()
  }

  dropOldest() {
    const key = this.batches.keys().next().value
    this.batches.delete(key)
    this.dirty.delete(key)
  }

  prune() {
    const cutoff = new Date(Date.now() - retention).toISOString()
    const size = this.batches.size
    for (const [key, items] of this.batches) {
      const kept = items.filter(item => item.timestamp >= cutoff)
      if (!kept.length) {
        this.batches.delete(key)
        this.dirty.delete(key)
      } else if (kept.length !== items.length) {
        this.batches.set(key, kept)
        this.dirty.add(key)
      }
    }
    while (this.batches.size > maxBatches) this.dropOldest()
    if (this.dirty.size || size !== this.batches.size) this.schedule()
  }

  *records() {
    for (const batch of this.batches.values()) yield* batch
  }

  schedule(delay = 1000) {
    if (this.closed || this.timer || this.writing) return
    this.timer = setTimeout(async () => {
      this.timer = undefined
      this.writing = this.flush()
      const ok = await this.writing
      this.writing = undefined
      if (!ok || this.dirty.size) this.schedule(ok ? 1000 : 30000)
    }, delay).unref()
  }

  async flush() {
    try {
      for (const key of [...this.dirty]) {
        const batch = this.batches.get(key)
        if (!batch) continue
        await this.table.put(key, batch)
        // A newer immutable version might have arrived while put was pending.
        if (batch === this.batches.get(key)) this.dirty.delete(key)
      }
      const expired = [...this.table.keys()].filter(key => !this.batches.has(key))
      if (expired.length) await this.table.deleteMany(expired)
      return true
    } catch {
      this.warn('RAG 监测记录暂未写入存储')
      return false
    }
  }

  async close() {
    this.closed = true
    clearInterval(this.cleanup)
    clearTimeout(this.timer)
    await this.writing
    await this.flush()
    await this.domain.close()
  }
}
