import { generationOf } from '../contracts/state.js'

// Only these fields can leave RAG as retrieval configuration. In particular
// never spread provider or store settings into monitoring events.
export function retrievalConfig({ revision, retrieval, model, rerank }) {
  const { mode, fusion, textCandidates, vectorCandidates, vectorWeight, limit } = retrieval
  return {
    revision, mode, fusion, textCandidates, vectorCandidates, vectorWeight, limit,
    embeddingModel: model.model,
    dimension: model.dimension,
    rerankModel: rerank?.model || '',
  }
}

function reference(chunkId, doc, parents) {
  const parentChunkId = parents.get(chunkId)
  return {
    libraryId: doc.libraryId,
    generation: generationOf(doc),
    chunkId,
    ...(parentChunkId ? { parentChunkId } : {}),
  }
}

export class SearchTrace {
  constructor(output) {
    this.output = output
    this.metrics = output.metrics
    Object.assign(this.metrics, {
      stage: 'scope',
      timingsMs: { scope: 0, text: 0, embedding: 0, vector: 0, fusion: 0, hydrate: 0, rerank: 0, finalize: 0 },
      counts: { text: 0, vector: 0, fusion: 0, rerank: 0, returned: 0 },
      degraded: [],
    })
    this.started = performance.now()
    output.hits = []
    if (output.detailed === true) {
      this.rankings = { text: [], vector: [], fusion: [], rerank: [] }
      output.details = { ...this.rankings, final: [] }
    }
  }

  // Vector scope selection and nearest-neighbour search straddle embedding.
  // Accumulate both intervals and retain the failing stage on exceptions.
  step(next) {
    const now = performance.now()
    this.metrics.timingsMs[this.metrics.stage] += now - this.started
    if (next) this.metrics.stage = next
    this.started = now
  }

  record(stage, rows) {
    this.metrics.counts[stage] = rows.length
    if (this.rankings) this.rankings[stage] = rows
  }

  // Raw rankings stay local until the final authorization pass, including
  // candidates dropped by limits, reranking or parent deduplication.
  publish(selected, documents, parents) {
    this.metrics.counts.returned = selected.length
    this.output.hits = selected.map(({ key }) => reference(key, documents.get(key), parents))
    if (!this.rankings) return
    for (const [stage, rows] of Object.entries({ ...this.rankings, final: selected })) {
      const entries = []
      rows.forEach(({ key, score }, index) => {
        const doc = documents.get(key)
        if (!doc || !Number.isFinite(score)) return
        entries.push({ ...reference(key, doc, parents), documentId: doc.id, rank: index + 1, score })
      })
      this.output.details[stage] = entries
    }
  }
}
