// The JSON backend keeps its per-document representation. Both stores expose
// the same generation/ordinal keys to lexical and vector retrieval.
import { lexicalSearch } from './retrieval.js'

export class DomainChunks {
  constructor(table) {
    this.table = table
    this.terms = new WeakMap()
  }
  get(generation) { return this.table.get(generation) }
  count(generation) { return this.table.get(generation)?.length || 0 }
  put(generation, chunks) { return this.table.put(generation, chunks) }
  delete(generation) { return this.table.delete(generation) }

  hasAny(generations) { return generations.some((generation) => this.count(generation)) }

  async prune(live) {
    for (const [generation] of this.table.entries())
      if (!live.has(generation)) await this.table.delete(generation)
  }
  async search(generations, query, limit) {
    const rows = []
    for (const generation of generations)
      for (const [ordinal, chunk] of (this.table.get(generation) || []).entries())
        rows.push({ key: generation + '/' + ordinal, chunk })
    return lexicalSearch(rows, query, limit, this.terms)
  }
  async hydrate(keys) {
    const hits = new Map()
    for (const key of keys) {
      const [generation, ordinal] = key.split('/')
      const chunk = this.table.get(generation)?.[ordinal]
      if (chunk) hits.set(key, chunk)
    }
    return hits
  }
}
